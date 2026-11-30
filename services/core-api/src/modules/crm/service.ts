// CRM (docs/design/crm.md): leads (leads.ts), the inbox and pipeline views, the first-response
// sweep (L4), agents, and the Comms events that bring WhatsApp and SMS in.
import { LeadSlaBreachedV1, type KnownEvent } from '@platform/contracts';
import type { Sealer } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import { staticProviderSet, type ProviderSet } from '@platform/kernel/providers';
import { enqueueEvent, type Db } from '@platform/outbox';
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  lte,
  sql,
} from 'drizzle-orm';
import { NO_AI, type AiDrafts } from '../ai';
import { LEAD_SUMMARY_PROMPT, type LeadForAi } from './ai-prompts';
import { createLeads, type Actor, type Lead, type Tx } from './leads';
import { createProjectLinks } from './project-links';
import type { AdLead, CallRecord, CallTrackingProvider, LeadAdsProvider } from './providers';
import { idempotent as runIdempotent } from '@platform/db-kit';
import {
  maskPhone,
  OPEN_STATUSES,
  QUALIFIED_STATUSES,
  type LeadStatus,
  type SnippetKind,
} from './rules';
import { crmActivities, crmAgents, crmLeads, crmSnippets } from './schema';
import type { SettingsReader } from '../settings';

export type { Activity, Actor, Contact, Lead } from './leads';

type Thread = Awaited<ReturnType<ConversationLookup['get']>>;

/** Comms' thread lookup (docs/design/crm.md §4), injected so tests need no Comms. */
export interface ConversationLookup {
  get(conversationId: string): Promise<{
    channel: 'sms' | 'whatsapp';
    phone: string;
    latestInbound: { id: string; body: string } | null;
  }>;
}

/** Scheduling, as the CRM books through it (§11). */
export interface BookPort {
  /**
   * Scheduling's `withMeeting`: the video link before any transaction, cancelled unless `kept`
   * says the booking made with it stands (ADR-0023).
   */
  withMeeting<T>(
    spec: { type: 'consult' | 'site_visit'; startsAt: Date },
    run: (meeting: BookingMeeting) => Promise<T>,
    kept: (value: T) => boolean,
  ): Promise<T>;
  /** Confirmed bookings of this type made for the lead that have not ended. */
  upcoming(tx: Tx, leadId: string, type: 'consult' | 'site_visit'): Promise<number>;
  /** Books inside the caller's transaction, so it commits or rolls back with the lead. */
  book(
    tx: Tx,
    input: {
      type: 'consult' | 'site_visit';
      startsAt: Date;
      userId: string;
      leadId: string;
      resourceId?: string | undefined;
      locationRef?: string | undefined;
      meeting: BookingMeeting;
      actor: Actor;
    },
  ): Promise<{ id: string; startsAt: Date }>;
}

/** Scheduling's prepared meeting: the booking id and its video link. */
export interface BookingMeeting {
  bookingId: string;
  joinUrl: string | null;
}

export type Snippet = typeof crmSnippets.$inferSelect;

const PAGE = 50;
const SWEEP_BATCH = 100;
/** The newest activities a lead's AI summary reads. */
const AI_TIMELINE_ACTIVITIES = 40;

export function createCrmService(deps: {
  db: Db;
  clock: Clock;
  sealer: Sealer;
  hmacKey: string;
  conversations: ConversationLookup;
  /** Called once per breach, for the alarm metric (L4). */
  onBreach?: (lead: Lead) => void;
  book?: BookPort;
  leadAds?: LeadAdsProvider | undefined;
  calls?: CallTrackingProvider | undefined;
  /**
   * The lead-form and call-tracking instances (adaptability.md §8): webhooks arrive per instance,
   * each checked with its own secret; unset, the providers above alone.
   */
  leadAdsProviders?: ProviderSet<LeadAdsProvider> | undefined;
  callProviders?: ProviderSet<CallTrackingProvider> | undefined;
  /** The AI gateway for lead summaries (ai-assists-ops.md); unset answers `disabled`. */
  ai?: AiDrafts | undefined;
  /** The SLA clock and follow-up horizon (S3); the shipped ones when unset. */
  settings?: SettingsReader | undefined;
}) {
  const { db, clock, sealer } = deps;
  const leads = createLeads(deps);
  // A lead's projects (§12, TP-14): Projects starts and links them through these.
  const projectLinks = createProjectLinks({ db, clock, hmacKey: deps.hmacKey, leads });

  /** A lead as its AI summary reads it: facts, qualification and newest activities. */
  /** `full`: the viewer may read the brief (L2); otherwise the model does not see it either. */
  async function forAi(id: string, full: boolean): Promise<LeadForAi> {
    const { lead, activities } = await get(id);
    const q = lead.qualification;
    return {
      name: lead.name,
      status: lead.status,
      source: lead.source,
      channels: lead.channels,
      serviceCode: lead.serviceCode,
      city: lead.city,
      qualification: q
        ? {
            budgetBand: q.budgetBand,
            timeline: q.timeline,
            propertyType: q.propertyType,
            services: q.services,
            brief: full ? q.brief : '(withheld from this viewer)',
          }
        : null,
      timeline: activities.slice(-AI_TIMELINE_ACTIVITIES).map((a) => ({
        kind: a.kind,
        who: a.actor === 'customer' || a.actor === 'system' ? a.actor : 'staff',
        summary: a.summary,
        at: a.at,
      })),
    };
  }

  async function get(id: string, tx?: Tx) {
    const exec = tx ?? db;
    const [lead] = await exec.select().from(crmLeads).where(eq(crmLeads.id, id));
    if (!lead) throw new AppError('NOT_FOUND', 404, 'No such lead.');
    const activities = await exec
      .select()
      .from(crmActivities)
      .where(eq(crmActivities.leadId, id))
      .orderBy(asc(crmActivities.at), asc(crmActivities.id));
    return { lead, activities };
  }

  /**
   * A Comms thread's number joins or opens its lead. The text is kept only when it is the message
   * the event names; the thread's latest may be a later one.
   */
  async function fromThread(
    thread: Thread,
    conversationId: string,
    messageId: string | null,
    tx: Tx | undefined,
  ) {
    const ref = messageId ?? thread.latestInbound?.id;
    await leads.ingest(
      {
        channel: thread.channel,
        phone: thread.phone,
        message:
          thread.latestInbound && thread.latestInbound.id === ref
            ? thread.latestInbound.body
            : undefined,
        conversationId,
        ref,
      },
      { type: 'system' },
      tx,
    );
  }

  /** The network half of a Comms event (§6): the thread's number and latest message. */
  async function prepareEvent(event: KnownEvent): Promise<Thread | undefined> {
    return event.type === 'comms.conversation.message_received.v1' ||
      event.type === 'comms.conversation.replied.v1' ||
      event.type === 'comms.conversation.enquiry_completed.v1'
      ? deps.conversations.get(event.data.conversationId)
      : undefined;
  }

  return {
    ...leads,
    get,
    projectLinks,

    /** A lead's summary for presales (ai-assists-ops.md §1); a draft or why there is none. */
    async aiSummary(id: string, actor: Actor, full: boolean) {
      const input = await forAi(id, full);
      if (!deps.ai) return NO_AI;
      return deps.ai.draft(LEAD_SUMMARY_PROMPT, input, {
        orgKey: 'staff',
        actorRef: actor.id ?? 'staff',
        subjectRef: id,
      });
    },

    /** L2: the number in full for those who call, masked for everyone else. */
    phoneOf: (lead: Lead, full: boolean) => {
      const phone = sealer.open(lead.phoneEnc);
      return full ? phone : maskPhone(phone);
    },
    emailOf: (lead: Lead) => (lead.emailEnc ? sealer.open(lead.emailEnc) : null),

    /** The inbox: unanswered leads by deadline, then the rest by latest change. */
    /**
     * A page of the inbox (50), with each lead's latest activity; `offset` is where the page
     * starts, and `more` says whether another page follows.
     */
    async list(filter: {
      status?: LeadStatus | undefined;
      assignedTo?: string | undefined;
      overdue?: boolean | undefined;
      followUpDue?: boolean | undefined;
      offset?: number | undefined;
    }): Promise<{ leads: (Lead & { lastActivityAt: Date | null })[]; more: boolean }> {
      const rows = await db
        .select({
          ...getTableColumns(crmLeads),
          // Qualified by alias: unqualified, `id` inside the subquery would be the activity's.
          lastActivityAt: sql<Date | null>`(select max(latest.at) from crm_activities latest
            where latest.lead_id = "crm_leads"."id")`.mapWith((v: string | Date | null) =>
            v === null ? null : new Date(v),
          ),
        })
        .from(crmLeads)
        .where(
          and(
            filter.status
              ? eq(crmLeads.status, filter.status)
              : inArray(crmLeads.status, [...OPEN_STATUSES]),
            filter.assignedTo ? eq(crmLeads.assignedTo, filter.assignedTo) : undefined,
            filter.overdue
              ? and(
                  isNull(crmLeads.firstRespondedAt),
                  lte(crmLeads.firstResponseDueAt, clock.now()),
                )
              : undefined,
            filter.followUpDue
              ? and(isNotNull(crmLeads.nextFollowUpAt), lte(crmLeads.nextFollowUpAt, clock.now()))
              : undefined,
          ),
        )
        .orderBy(
          ...(filter.followUpDue ? [asc(crmLeads.nextFollowUpAt)] : []),
          // Unanswered first, soonest deadline first; then the rest by latest change.
          sql`${crmLeads.firstRespondedAt} is not null`,
          sql`case when ${crmLeads.firstRespondedAt} is null then ${crmLeads.firstResponseDueAt} end asc`,
          desc(crmLeads.updatedAt),
          asc(crmLeads.id),
        )
        .limit(PAGE + 1)
        .offset(filter.offset ?? 0);
      return { leads: rows.slice(0, PAGE), more: rows.length > PAGE };
    },

    async pipeline() {
      const rows = await db
        .select({ status: crmLeads.status, n: count() })
        .from(crmLeads)
        .where(inArray(crmLeads.status, [...OPEN_STATUSES]))
        .groupBy(crmLeads.status);
      return Object.fromEntries(rows.map((r) => [r.status, r.n])) as Partial<
        Record<LeadStatus, number>
      >;
    },

    /**
     * L4: records each breach once (the update that claims it is the check), publishes it, and
     * calls `onBreach` for the alarm. Returns how many breached.
     */
    async sweepSla(): Promise<number> {
      const now = clock.now();
      const breached = await db.transaction(async (tx) => {
        const breached = await tx
          .update(crmLeads)
          .set({ slaBreachedAt: now })
          .where(
            and(
              inArray(crmLeads.status, [...OPEN_STATUSES]),
              isNull(crmLeads.firstRespondedAt),
              isNull(crmLeads.slaBreachedAt),
              lte(crmLeads.firstResponseDueAt, now),
              sql`${crmLeads.id} in (select id from crm_leads where sla_breached_at is null and first_responded_at is null and first_response_due_at <= ${now} limit ${SWEEP_BATCH} for update skip locked)`,
            ),
          )
          .returning();
        for (const lead of breached) {
          await leads.record(tx, lead.id, 'sla_breach', 'system', {
            summary: `No first response by ${lead.firstResponseDueAt.toISOString()}`,
          });
          await enqueueEvent(
            tx,
            LeadSlaBreachedV1,
            {
              data: {
                leadId: lead.id,
                assignedTo: lead.assignedTo,
                dueAt: lead.firstResponseDueAt.toISOString(),
              },
              producer: 'core-api',
            },
            clock,
          );
        }
        return breached;
      });
      for (const lead of breached) deps.onBreach?.(lead);
      return breached.length;
    },

    agents: () => db.select().from(crmAgents).orderBy(asc(crmAgents.name)),

    async setAgent(input: { userId: string; name: string; active: boolean; cities: string[] }) {
      const [row] = await db
        .insert(crmAgents)
        .values({ ...input, updatedAt: clock.now() })
        .onConflictDoUpdate({
          target: crmAgents.userId,
          set: {
            name: input.name,
            active: input.active,
            cities: input.cities,
            updatedAt: clock.now(),
          },
        })
        .returning();
      return row as typeof crmAgents.$inferSelect;
    },

    /** §11: a consultation or site visit for a qualified lead (L7), through Scheduling. */
    async book(
      id: string,
      input: {
        type: 'consult' | 'site_visit';
        startsAt: Date;
        userId: string;
        resourceId?: string | undefined;
        locationRef?: string | undefined;
      },
      actor: Actor,
      options: { tx?: Tx | undefined; meeting: BookingMeeting },
    ) {
      const port = deps.book;
      if (!port) throw new AppError('FEATURE_DISABLED', 404, 'Booking is not available.');
      // The lead's row lock serialises bookings for it: a double click or two agents at once
      // find the first booking and are refused (§11).
      return (options.tx ?? db).transaction(async (tx) => {
        const lead = await leads.openLead(tx, id);
        // L7: the lead is qualified, not merely carrying a qualification.
        if (!lead.qualification || !QUALIFIED_STATUSES.includes(lead.status)) {
          throw new AppError('QUALIFICATION_REQUIRED', 422, 'Qualify the lead first.');
        }
        if ((await port.upcoming(tx, id, input.type)) > 0) {
          const what = input.type === 'consult' ? 'consultation' : 'site visit';
          throw new AppError(
            'LEAD_ALREADY_BOOKED',
            409,
            `This lead already has an upcoming ${what}; reschedule that one instead.`,
          );
        }
        const booking = await port.book(tx, {
          ...input,
          leadId: id,
          actor,
          meeting: options.meeting,
        });
        await leads.booked(id, { ...booking, type: input.type }, input.userId, actor, tx);
        return booking;
      });
    },

    /** Stripe-style idempotent requests for the routes that create (db-kit `idempotent`). */
    idempotent: <T>(
      scope: string,
      key: string | undefined,
      request: unknown,
      work: (tx: Tx) => Promise<{ status: number; body: T }>,
    ) => runIdempotent(db, { scope, key, request, clock }, work),

    /** The video link before any transaction, through Scheduling (ADR-0023). */
    withMeeting<T>(
      spec: { type: 'consult' | 'site_visit'; startsAt: Date },
      run: (meeting: BookingMeeting) => Promise<T>,
      kept: (value: T) => boolean,
    ): Promise<T> {
      if (!deps.book) throw new AppError('FEATURE_DISABLED', 404, 'Booking is not available.');
      return deps.book.withMeeting(spec, run, kept);
    },

    providers: {
      leadAds: deps.leadAdsProviders ?? staticProviderSet('lead_ads', deps.leadAds, (p) => p.name),
      calls: deps.callProviders ?? staticProviderSet('call', deps.calls, (p) => p.name),
    },

    /** §11: an ad platform's form joins or opens the number's lead, with its campaign. */
    async adLead(provider: string, ad: AdLead) {
      const touch = {
        source: ad.platform,
        medium: ad.platform === 'meta' ? 'paid_social' : 'cpc',
        campaign: ad.campaign,
        term: null,
        content: null,
        clickId: null,
        referrerHost: null,
        landingPath: null,
        at: ad.at,
      };
      const { name, email, city, serviceCode } = ad;
      return leads.ingest(
        {
          channel: 'ad_form',
          phone: ad.phone,
          ...{ name, email, city, serviceCode },
          ref: `${provider}:${ad.leadRef}`,
          attribution: { first: touch, last: touch },
        },
        { type: 'system' },
      );
    },

    /** §11: a tracked call. */
    callRecord: (provider: string, call: CallRecord) =>
      leads.call({
        ref: `${provider}:${call.callRef}`,
        direction: call.direction,
        customer: call.customer,
        answered: call.status === 'answered',
        durationSeconds: call.durationSeconds,
        agent: call.agentUserId,
      }),

    snippets: (filter: { kind?: SnippetKind | undefined; serviceCode?: string | undefined }) =>
      db
        .select()
        .from(crmSnippets)
        .where(
          and(
            filter.kind ? eq(crmSnippets.kind, filter.kind) : undefined,
            filter.serviceCode
              ? sql`(${crmSnippets.serviceCode} = ${filter.serviceCode} or ${crmSnippets.serviceCode} is null)`
              : undefined,
          ),
        )
        .orderBy(asc(crmSnippets.kind), asc(crmSnippets.title)),

    async saveSnippet(
      id: string | null,
      input: {
        kind: SnippetKind;
        title: string;
        body: string;
        serviceCode: string | null;
        active: boolean;
      },
    ): Promise<Snippet> {
      if (!id) {
        const [row] = await db
          .insert(crmSnippets)
          .values({ id: newId('snp'), ...input, updatedAt: clock.now() })
          .returning();
        return row as Snippet;
      }
      const [row] = await db
        .update(crmSnippets)
        .set({ ...input, updatedAt: clock.now() })
        .where(eq(crmSnippets.id, id))
        .returning();
      if (!row) throw new AppError('NOT_FOUND', 404, 'No such snippet.');
      return row;
    },

    /** Comms events (§6): an inbound message joins its number's lead; a reply answers it. */
    prepareEvent,

    /**
     * The database half of a Comms event (§6). The consumer looks the thread up with
     * `prepareEvent` before its transaction and passes it and the transaction in, so the lead's
     * changes commit with the consumed-event record and no transaction waits on Comms.
     */
    async handleEvent(
      event: KnownEvent,
      options: { tx?: Tx | undefined; thread?: Thread | undefined } = {},
    ): Promise<void> {
      const { tx } = options;
      const thread = options.thread ?? (await prepareEvent(event));
      if (!thread) return;
      if (event.type === 'comms.conversation.message_received.v1') {
        await fromThread(thread, event.data.conversationId, event.data.messageId, tx);
        return;
      }
      if (event.type === 'comms.conversation.enquiry_completed.v1') {
        // A WhatsApp enquiry's answers (whatsapp-onboarding.md §5): one activity per flow (W5).
        const { conversationId, flowId, serviceCode, propertyType, pincode, budgetBand } =
          event.data;
        await leads.ingest(
          {
            channel: 'whatsapp',
            phone: thread.phone,
            ...(serviceCode ? { serviceCode } : {}),
            pincode,
            propertyType,
            budgetBand,
            message: `WhatsApp enquiry: ${serviceCode ?? 'another service'}, ${propertyType.replace('_', ' ')}, PIN ${pincode}, budget ${budgetBand}`,
            conversationId,
            ref: `whatsapp-enquiry:${flowId}`,
          },
          { type: 'system' },
          tx,
        );
        return;
      }
      if (event.type === 'comms.conversation.replied.v1') {
        const { conversationId, messageId, staffId } = event.data;
        if (await leads.replied(conversationId, messageId, staffId, tx)) return;
        // The reply came before the message's own event (a retry, or out of order), or the
        // number's open lead came from another channel: link the thread first, then answer.
        await fromThread(thread, conversationId, null, tx);
        await leads.replied(conversationId, messageId, staffId, tx);
      }
    },
  };
}

export type CrmService = ReturnType<typeof createCrmService>;
