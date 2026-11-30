// The conversation inbox (docs/design/messaging.md §2, §4, M3–M5): inbound SMS and WhatsApp
// messages land in the thread for their number, the CRM hears about each one, and staff reply on
// WhatsApp inside the customer-service window. TC-05 (messaging-consent.md MC4): a STOP or START a
// number sends outside a flow is recorded for marketing on both phone channels to that number.
import { ConversationMessageReceivedV1, ConversationRepliedV1 } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db } from '@platform/outbox';
import { and, asc, desc, eq, lt } from 'drizzle-orm';
import { addressHash, normaliseAddress } from './address';
import { CONSENT_CHANNELS, consentSettings, keywordOf, recordConsent } from './consent';
import { conversationMessages, conversations } from './db/schema';
import type { MessagingProvider, PhoneChannel, WebhookItem } from './providers';
import type { Sealer } from './seal';
import type { CommsSettings } from './settings';
import type { Threads } from './threads';
import type { Taken, WhatsappBot } from './whatsapp-bot';
import { REPLIES } from './whatsapp-flows';

export type Conversation = typeof conversations.$inferSelect;
export type ConversationMessage = typeof conversationMessages.$inferSelect;

/** Meta's customer-service window: free-form replies only this long after the customer wrote (M5). */
export const REPLY_WINDOW_MS = 24 * 60 * 60_000;
const PAGE = 50;

/** M3: this provider message was taken in before (its dedupe index), and nothing else. */
const isDuplicateMessage = (error: unknown) => {
  const cause = ((error as { cause?: unknown }).cause ?? error) as {
    code?: string;
    constraint?: string;
  };
  return cause.code === '23505' && cause.constraint === 'conversation_messages_provider_uq';
};

/** +919900000001 → +91 ••••• •0001: enough for staff to recognise, not to copy. */
export const maskPhone = (phone: string) => `${phone.slice(0, 3)} ••••• •${phone.slice(-4)}`;

export const windowOpen = (conversation: Conversation, now: Date) =>
  conversation.channel === 'whatsapp' &&
  conversation.lastInboundAt !== null &&
  now.getTime() - conversation.lastInboundAt.getTime() < REPLY_WINDOW_MS;

export function createInbox(deps: {
  db: Db;
  clock: Clock;
  hmacKey: string;
  sealer: Sealer;
  providers: Partial<Record<PhoneChannel, MessagingProvider>>;
  threads: Threads;
  /** The WhatsApp flows (whatsapp-onboarding.md); without it every message goes to presales. */
  bot?: WhatsappBot | undefined;
  /** The STOP and START words (MC4); their shipped values without the register. */
  settings?: CommsSettings | undefined;
}) {
  const { db, clock } = deps;

  async function thread(id: string): Promise<Conversation> {
    const [row] = await db.select().from(conversations).where(eq(conversations.id, id));
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such conversation.');
    return row;
  }

  /** The thread for this number on this channel, reopened or created as needed. */
  async function threadFor(
    tx: Parameters<Parameters<Db['transaction']>[0]>[0],
    channel: PhoneChannel,
    phone: string,
  ) {
    const hash = addressHash(deps.hmacKey, 'phone', phone);
    const now = clock.now();
    const [created] = await tx
      .insert(conversations)
      .values({
        id: newId('cnv'),
        channel,
        phoneHash: hash,
        phoneEnc: deps.sealer.seal(phone),
        status: 'open',
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (created) return created;
    const [existing] = await tx
      .select()
      .from(conversations)
      .where(and(eq(conversations.channel, channel), eq(conversations.phoneHash, hash)))
      .for('update');
    return existing as Conversation;
  }

  return {
    /** M3: each provider message is taken in once; returns whether this one was new. */
    async receive(provider: MessagingProvider, item: Extract<WebhookItem, { kind: 'inbound' }>) {
      let phone: string;
      try {
        phone = normaliseAddress('phone', item.from);
      } catch {
        return false;
      }
      // The flows read Catalogue's lists before the transaction, not inside it.
      const bot = item.channel === 'whatsapp' ? deps.bot : undefined;
      const ctx = bot ? await bot.context() : undefined;
      const { words } = await consentSettings(deps.settings);
      let taken: {
        conversation: Conversation;
        flow: Taken | undefined;
        keyword: 'stop' | 'start' | null;
      };
      try {
        taken = await db.transaction(async (tx) => {
          const conversation = await threadFor(tx, item.channel, phone);
          const at = new Date(item.at);
          const receivedAt = Number.isNaN(at.getTime()) ? clock.now() : at;
          const id = newId('cmg');
          const text = item.text ?? '';
          const said = keywordOf(text, words);
          const flow =
            bot && ctx
              ? await bot.take(
                  tx,
                  conversation,
                  { text, replyId: item.replyId, media: item.media, keyword: said },
                  ctx,
                )
              : undefined;
          // MC4: a stop word always stops offers to the number on both phone channels (inside a
          // flow it also ends the flow); a start word only when no flow took it as an answer.
          const keyword = said === 'stop' || (said === 'start' && !flow?.consumed) ? said : null;
          if (keyword) {
            await recordConsent(
              tx,
              clock,
              CONSENT_CHANNELS.map((channel) => ({
                phoneHash: conversation.phoneHash!,
                channel,
                category: 'marketing' as const,
                action: keyword === 'stop' ? ('opt_out' as const) : ('opt_in' as const),
                source: 'keyword' as const,
                evidence: { messageId: id, provider: provider.name, receivedOn: item.channel },
                at: receivedAt,
              })),
            );
          }
          const body =
            flow?.stored ??
            (item.media
              ? `[${item.media.contentType.startsWith('image/') ? 'photo' : 'document'}]${text ? ` ${text}` : ''}`
              : text);
          await tx.insert(conversationMessages).values({
            id,
            conversationId: conversation.id,
            direction: 'in',
            body: body.slice(0, 4096),
            provider: provider.name,
            providerMessageId: item.providerMessageId,
            status: 'received',
            authorKind: 'contact',
            createdAt: receivedAt,
          });
          await tx
            .update(conversations)
            .set({
              status: 'open',
              lastInboundAt: receivedAt,
              lastMessageAt: receivedAt,
              updatedAt: clock.now(),
            })
            .where(eq(conversations.id, conversation.id));
          // A message a flow takes is the bot's to answer, not presales' (W5).
          if (!flow?.consumed) {
            await enqueueEvent(
              tx,
              ConversationMessageReceivedV1,
              {
                data: { conversationId: conversation.id, messageId: id, channel: item.channel },
                producer: 'comms',
              },
              clock,
            );
          }
          return { conversation, flow, keyword };
        });
      } catch (error) {
        if (isDuplicateMessage(error)) return false;
        throw error;
      }
      // The keyword's answer first, so a flow's own (Stopped) is the last word.
      if (taken.keyword && bot) {
        const text = taken.keyword === 'stop' ? REPLIES.optedOut : REPLIES.optedIn;
        await bot.say(taken.conversation, { text });
      }
      for (const reply of taken.flow?.replies ?? []) await bot!.say(taken.conversation, reply);
      return true;
    },

    /** Receipts for staff replies (session messages are not channel deliveries). */
    async applyStatus(item: Extract<WebhookItem, { kind: 'status' }>) {
      const order = ['sent', 'delivered', 'read'];
      const [message] = await db
        .select()
        .from(conversationMessages)
        .where(eq(conversationMessages.providerMessageId, item.providerMessageId));
      if (!message || message.direction !== 'out') return false;
      const forward =
        item.status === 'failed'
          ? message.status === 'sent'
          : order.indexOf(item.status) > order.indexOf(message.status);
      if (!forward) return false;
      await db
        .update(conversationMessages)
        .set({ status: item.status })
        .where(eq(conversationMessages.id, message.id));
      return true;
    },

    /** Open threads first by latest message; `before` pages back by last message time. */
    list(filter: { status?: 'open' | 'closed' | undefined; before?: Date | undefined }) {
      return db
        .select()
        .from(conversations)
        .where(
          and(
            filter.status ? eq(conversations.status, filter.status) : undefined,
            filter.before ? lt(conversations.lastMessageAt, filter.before) : undefined,
          ),
        )
        .orderBy(desc(conversations.lastMessageAt))
        .limit(PAGE);
    },

    async detail(id: string) {
      const conversation = await thread(id);
      const messages = await db
        .select()
        .from(conversationMessages)
        .where(eq(conversationMessages.conversationId, id))
        .orderBy(asc(conversationMessages.createdAt), asc(conversationMessages.id));
      return {
        conversation,
        messages,
        // In-app threads have no number (project-home.md H5).
        maskedPhone: conversation.phoneEnc
          ? maskPhone(deps.sealer.open(conversation.phoneEnc))
          : null,
        // Staff may always write in an in-app thread; the window is WhatsApp's rule (M5).
        replyOpen: conversation.channel === 'in_app' || windowOpen(conversation, clock.now()),
      };
    },

    /**
     * For the CRM (docs/design/crm.md §4): a thread's number in full and its latest customer
     * message, so a lead can be found or opened for that number.
     */
    async forService(id: string) {
      const conversation = await thread(id);
      if (!conversation.phoneEnc) throw new AppError('NOT_FOUND', 404, 'No such conversation.');
      const [latest] = await db
        .select()
        .from(conversationMessages)
        .where(
          and(
            eq(conversationMessages.conversationId, id),
            eq(conversationMessages.direction, 'in'),
          ),
        )
        .orderBy(desc(conversationMessages.createdAt))
        .limit(1);
      return {
        conversation,
        phone: deps.sealer.open(conversation.phoneEnc),
        latestInbound: latest ?? null,
      };
    },

    /**
     * A free-form WhatsApp reply inside the window (M5); refused otherwise. In a project's
     * in-app thread, a staff message to its participants.
     */
    async reply(id: string, text: string, staffId: string) {
      const conversation = await thread(id);
      if (conversation.channel === 'in_app') return deps.threads.reply(conversation, staffId, text);
      if (conversation.channel !== 'whatsapp') {
        throw new AppError(
          'CHANNEL_NOT_REPLYABLE',
          409,
          'SMS replies need a registered template (DLT).',
        );
      }
      if (!windowOpen(conversation, clock.now())) {
        throw new AppError(
          'WINDOW_CLOSED',
          409,
          'More than 24 hours since the customer wrote; send a template message.',
        );
      }
      const provider = deps.providers.whatsapp;
      if (!provider) throw new AppError('CHANNEL_UNAVAILABLE', 503, 'WhatsApp is not configured.');
      const messageId = newId('cmg');
      let providerMessageId: string;
      try {
        ({ providerMessageId } = await provider.sendSession({
          to: deps.sealer.open(conversation.phoneEnc!),
          text,
          idempotencyKey: messageId,
        }));
      } catch {
        throw new AppError(
          'PROVIDER_UNAVAILABLE',
          503,
          'WhatsApp could not take the message; try again.',
        );
      }
      const now = clock.now();
      return db.transaction(async (tx) => {
        const [message] = await tx
          .insert(conversationMessages)
          .values({
            id: messageId,
            conversationId: id,
            direction: 'out',
            body: text,
            provider: provider.name,
            providerMessageId,
            status: 'sent',
            sentBy: staffId,
            authorKind: 'staff',
            authorRef: staffId,
            createdAt: now,
          })
          .returning();
        await tx
          .update(conversations)
          .set({ lastMessageAt: now, updatedAt: now })
          .where(eq(conversations.id, id));
        await enqueueEvent(
          tx,
          ConversationRepliedV1,
          { data: { conversationId: id, messageId, staffId }, producer: 'comms' },
          clock,
        );
        await writeAudit(
          tx,
          {
            actor: { type: 'staff', id: staffId },
            action: 'comms.conversation.replied',
            aggregate: { type: 'conversation', id },
            after: { messageId: messageId },
          },
          clock,
        );
        return message as ConversationMessage;
      });
    },

    async setStatus(id: string, status: 'open' | 'closed', staffId: string) {
      await thread(id);
      await db
        .update(conversations)
        .set({ status, updatedAt: clock.now() })
        .where(eq(conversations.id, id));
      await writeAudit(
        db,
        {
          actor: { type: 'staff', id: staffId },
          action: `comms.conversation.${status}`,
          aggregate: { type: 'conversation', id },
          after: { status },
        },
        clock,
      );
      return thread(id);
    },

    async assign(id: string, assignee: string | null, staffId: string) {
      await thread(id);
      await db
        .update(conversations)
        .set({ assignedTo: assignee, updatedAt: clock.now() })
        .where(eq(conversations.id, id));
      await writeAudit(
        db,
        {
          actor: { type: 'staff', id: staffId },
          action: 'comms.conversation.assigned',
          aggregate: { type: 'conversation', id },
          after: { assignee },
        },
        clock,
      );
      return thread(id);
    },
  };
}

export type Inbox = ReturnType<typeof createInbox>;
