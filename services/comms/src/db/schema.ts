// Communications schema (docs/design/communications.md §2). Message bodies are never stored;
// OTP payloads are not stored at all; addresses appear only as keyed hashes.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export { auditLog } from '@platform/db-kit';
export { consumedEvents, outboxEvents } from '@platform/outbox';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export type ChannelKind = 'email' | 'sms' | 'whatsapp' | 'push';
/** The app a notification's link opens (the in-app centre, communications.md §7.1). */
export type NotificationApp = 'web' | 'pro' | 'seller' | 'ops';
export type Category = 'security' | 'transactional' | 'lifecycle' | 'marketing';

/** Phone threads by number (messaging.md §2), and in-app threads about a project (R1-23). */
export type ConversationChannel = 'sms' | 'whatsapp' | 'in_app';

/** An in-app thread's people besides staff: ids only. */
export interface ThreadParticipants {
  customerId: string;
  vendorOrgId: string | null;
}

/** Read model of published platform message templates, fed by Templates events. */
export const templateVersions = pgTable(
  'template_versions_rm',
  {
    templateKey: text('template_key').notNull(),
    version: integer('version').notNull(),
    templateId: text('template_id').notNull(),
    content: jsonb('content').$type<Record<string, unknown>>().notNull(),
    variablesSchema: jsonb('variables_schema').$type<Record<string, unknown>>().notNull(),
    status: text('status').$type<'published' | 'retired'>().notNull(),
    publishedAt: ts('published_at').notNull(),
  },
  (t) => [primaryKey({ name: 'template_versions_rm_pk', columns: [t.templateKey, t.version] })],
);

export const notifications = pgTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    recipientUserId: text('recipient_user_id'),
    /**
     * Who an event-driven notification is for: a user id, or `list:<name>` for a configured staff
     * list. Addresses are looked up when sending, never stored.
     */
    recipientRef: text('recipient_ref'),
    /** HMAC of the address for direct sends to an address. */
    recipientHash: text('recipient_hash'),
    category: text('category').$type<Category>().notNull(),
    templateKey: text('template_key').notNull(),
    templateVersion: integer('template_version').notNull(),
    /** Template variables, purged after 90 days; null for OTP messages, which are never stored. */
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    dedupeKey: text('dedupe_key').notNull(),
    sourceEventId: text('source_event_id'),
    status: text('status')
      .$type<'created' | 'dispatched' | 'delivered' | 'failed' | 'suppressed'>()
      .notNull(),
    /** When the recipient opened it in the in-app list. */
    readAt: ts('read_at'),
    /**
     * The app whose domain its link is on, kept when the variables are purged: each app's inbox
     * lists its own and those with no link (TP-17). Null without a link, and for rows from before
     * migration 0012.
     */
    app: text('app').$type<NotificationApp>(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('notifications_dedupe_uq').on(t.dedupeKey),
    index('notifications_user_idx').on(t.recipientUserId),
    // Each app's unread count, read on every page of its frame (TP-17).
    index('notifications_user_unread_idx')
      .on(t.recipientUserId)
      .where(sql`${t.readAt} is null`),
  ],
);

export const channelDeliveries = pgTable(
  'channel_deliveries',
  {
    id: text('id').primaryKey(),
    notificationId: text('notification_id')
      .notNull()
      .references(() => notifications.id),
    channel: text('channel').$type<ChannelKind>().notNull(),
    provider: text('provider').notNull(),
    /**
     * The provider instance that sent it (adaptability.md §8, R3-33): its receipts are taken from
     * that instance's webhooks only; null for the environment's provider.
     */
    providerInstance: text('provider_instance'),
    addressHash: text('address_hash').notNull(),
    providerMessageId: text('provider_message_id'),
    status: text('status')
      .$type<'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'bounced' | 'suppressed'>()
      .notNull(),
    attempts: integer('attempts').notNull().default(0),
    /** When a queued delivery is next tried (event-driven sends retry with backoff). */
    nextAttemptAt: ts('next_attempt_at'),
    lastErrorCode: text('last_error_code'),
    sentAt: ts('sent_at'),
    deliveredAt: ts('delivered_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('channel_deliveries_notification_idx').on(t.notificationId),
    index('channel_deliveries_provider_msg_idx').on(t.provider, t.providerMessageId),
    index('channel_deliveries_due_idx').on(t.status, t.nextAttemptAt),
  ],
);

export const preferences = pgTable(
  'preferences',
  {
    userId: text('user_id').notNull(),
    category: text('category').$type<Category>().notNull(),
    channel: text('channel').$type<ChannelKind>().notNull(),
    enabled: boolean('enabled').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [primaryKey({ name: 'preferences_pk', columns: [t.userId, t.category, t.channel] })],
);

/**
 * Comms' copy of Identity's marketing consent (notification-preferences.md N3), kept by
 * `identity.consent.recorded.v1`: marketing goes to nobody without it.
 */
export const marketingConsents = pgTable('marketing_consents', {
  userId: text('user_id').primaryKey(),
  granted: boolean('granted').notNull(),
  /** The consent event's `occurredAt`: an older event never overwrites a newer one. */
  consentAt: ts('consent_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

/** The phone channels consent is recorded for (TC-05, messaging-consent.md MC1). */
export type ConsentChannel = 'sms' | 'whatsapp';
export type ConsentAction = 'opt_in' | 'opt_out';
/**
 * Where a consent came from: the person's own preferences, Identity's marketing consent (which
 * keeps the notice they read), or a keyword the number sent (STOP, START).
 */
export type ConsentSource = 'preferences' | 'identity_consent' | 'keyword';

/**
 * TC-05 (messaging-consent.md MC1, MC2): the proof of each opt-in and opt-out on SMS and
 * WhatsApp, per category; never changed (0013's trigger). A person's own choice is keyed by their
 * id; a keyword by the number's keyed hash, which reaches every channel to that number (MC4).
 * The latest row decides.
 */
export const consentRecords = pgTable(
  'consent_records',
  {
    id: text('id').primaryKey(),
    userId: text('user_id'),
    phoneHash: text('phone_hash'),
    channel: text('channel').$type<ConsentChannel>().notNull(),
    category: text('category').$type<Category>().notNull(),
    action: text('action').$type<ConsentAction>().notNull(),
    source: text('source').$type<ConsentSource>().notNull(),
    /** The version of the words the person read (`comms.consent.notice_version`), when shown. */
    noticeVersion: text('notice_version'),
    /** Ids only: the request, Identity's consent event, or the message the keyword came in. */
    evidence: jsonb('evidence').$type<Record<string, string>>().notNull(),
    occurredAt: ts('occurred_at').notNull(),
  },
  (t) => [
    index('consent_records_user_idx').on(t.userId, t.channel, t.category, t.occurredAt),
    index('consent_records_phone_idx').on(t.phoneHash, t.channel, t.category, t.occurredAt),
    check(
      'consent_records_ck',
      sql`(${t.userId} is not null or ${t.phoneHash} is not null) and ${t.channel} in ('sms', 'whatsapp') and ${t.action} in ('opt_in', 'opt_out') and ${t.source} in ('preferences', 'identity_consent', 'keyword')`,
    ),
  ],
);

export const suppressions = pgTable(
  'suppressions',
  {
    id: text('id').primaryKey(),
    channel: text('channel').$type<ChannelKind>().notNull(),
    addressHash: text('address_hash').notNull(),
    reason: text('reason')
      .$type<'hard_bounce' | 'complaint' | 'unsubscribe' | 'invalid'>()
      .notNull(),
    source: text('source').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [uniqueIndex('suppressions_channel_address_uq').on(t.channel, t.addressHash)],
);

export type RegistrationStatus = 'submitted' | 'approved' | 'rejected';

/**
 * Templates registered at an SMS or WhatsApp provider (docs/design/messaging.md §2, M1, M2): one
 * per template version, channel and provider; phone messages go out only on an approved one.
 */
export const providerTemplates = pgTable(
  'provider_templates',
  {
    id: text('id').primaryKey(),
    templateKey: text('template_key').notNull(),
    channel: text('channel').$type<'sms' | 'whatsapp'>().notNull(),
    templateVersion: integer('template_version').notNull(),
    provider: text('provider').notNull(),
    providerRef: text('provider_ref').notNull(),
    /** The submitted text, with numbered placeholders. */
    body: text('body').notNull(),
    /** The Handlebars expression behind each placeholder, in order. */
    expressions: jsonb('expressions').$type<string[]>().notNull(),
    status: text('status').$type<RegistrationStatus>().notNull(),
    reason: text('reason'),
    submittedBy: text('submitted_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('provider_templates_version_uq').on(
      t.templateKey,
      t.channel,
      t.templateVersion,
      t.provider,
    ),
    index('provider_templates_ref_idx').on(t.provider, t.providerRef),
  ],
);

/**
 * A thread with one phone number on one channel (docs/design/messaging.md §2, M4): keyed by the
 * number's HMAC; the number itself is sealed so staff can reply.
 */
export const conversations = pgTable(
  'conversations',
  {
    id: text('id').primaryKey(),
    channel: text('channel').$type<ConversationChannel>().notNull(),
    /** Set exactly for phone threads. */
    phoneHash: text('phone_hash'),
    phoneEnc: text('phone_enc'),
    /** In-app threads: what the thread is about, e.g. `project:prj_…` (project-home.md H5). */
    contextRef: text('context_ref'),
    /** In-app threads: who takes part besides staff. Ids only. */
    participants: jsonb('participants').$type<ThreadParticipants>(),
    status: text('status').$type<'open' | 'closed'>().notNull(),
    assignedTo: text('assigned_to'),
    lastInboundAt: ts('last_inbound_at'),
    lastMessageAt: ts('last_message_at').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('conversations_phone_uq').on(t.channel, t.phoneHash),
    uniqueIndex('conversations_context_uq')
      .on(t.contextRef)
      .where(sql`${t.contextRef} is not null`),
    index('conversations_inbox_idx').on(t.status, t.lastMessageAt),
  ],
);

export type MessageStatus = 'received' | 'sent' | 'delivered' | 'read' | 'failed';

/**
 * Who wrote a message: the phone contact (inbound), a project's customer or vendor, staff, or the
 * WhatsApp flows (whatsapp-onboarding.md §2.1).
 */
export type AuthorKind = 'contact' | 'customer' | 'vendor' | 'staff' | 'bot';

/** Messages in a thread; text is kept for the inbox and never logged (M4). */
export const conversationMessages = pgTable(
  'conversation_messages',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id),
    direction: text('direction').$type<'in' | 'out'>().notNull(),
    body: text('body').notNull(),
    provider: text('provider').notNull(),
    providerMessageId: text('provider_message_id'),
    status: text('status').$type<MessageStatus>().notNull(),
    sentBy: text('sent_by'),
    authorKind: text('author_kind').$type<AuthorKind>().notNull(),
    /** The author's user id (in-app and staff messages). */
    authorRef: text('author_ref'),
    /** In-app messages: the client's id, so a retried post lands once. */
    clientId: text('client_id'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    index('conversation_messages_thread_idx').on(t.conversationId, t.createdAt),
    // The retention purge finds year-old messages by age alone (src/retention.ts).
    index('conversation_messages_created_idx').on(t.createdAt),
    uniqueIndex('conversation_messages_client_uq')
      .on(t.conversationId, t.clientId)
      .where(sql`${t.clientId} is not null`),
    // M3: a provider's message is taken in once.
    uniqueIndex('conversation_messages_provider_uq').on(t.provider, t.providerMessageId),
  ],
);

export type FlowKind = 'enquiry' | 'vendor' | 'seller' | 'trade';
export type FlowStatus =
  | 'active'
  | 'completed'
  | 'handing_over'
  | 'handed_over'
  | 'escalated'
  | 'abandoned'
  | 'expired'
  | 'failed';

/**
 * A conversational flow on a WhatsApp thread (docs/design/whatsapp-onboarding.md §2.1, §3.1): an
 * enquiry, or an application handed over to the web. Answers and the sealed secrets (legal name,
 * PAN, GSTIN) are erased when the flow ends (W4).
 */
export const whatsappFlows = pgTable(
  'whatsapp_flows',
  {
    id: text('id').primaryKey(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => conversations.id),
    kind: text('kind').$type<FlowKind>().notNull(),
    status: text('status').$type<FlowStatus>().notNull(),
    step: text('step').notNull(),
    answers: jsonb('answers').$type<object>().notNull(),
    secretsEnc: text('secrets_enc'),
    draftRef: text('draft_ref'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: ts('next_attempt_at'),
    lastError: text('last_error'),
    lastInputAt: ts('last_input_at').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // One open flow per thread.
    uniqueIndex('whatsapp_flows_open_uq')
      .on(t.conversationId)
      .where(sql`${t.status} in ('active', 'handing_over')`),
    index('whatsapp_flows_due_idx').on(t.status, t.nextAttemptAt),
    index('whatsapp_flows_idle_idx').on(t.status, t.lastInputAt),
  ],
);

/** The installable apps whose service workers subscribe (docs/design/pwa.md A1). */
export type PushApp = 'web' | 'pro' | 'seller';

/**
 * A browser a signed-in user allowed to show notifications (docs/design/messaging.md §2, M6):
 * what the browser gave; deleted when the push service says it is gone. Each belongs to one app
 * and to the session that registered it, which ends it (docs/design/pwa.md A1, A4).
 */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: ts('created_at').notNull(),
    lastUsedAt: ts('last_used_at'),
    app: text('app').$type<PushApp>().notNull().default('web'),
    /** What the person sees in their device list ("Chrome on Android"). */
    label: text('label'),
    sessionId: text('session_id'),
  },
  (t) => [
    uniqueIndex('push_subscriptions_endpoint_uq').on(t.endpoint),
    index('push_subscriptions_user_idx').on(t.userId),
    index('push_subscriptions_session_idx').on(t.sessionId),
  ],
);
