// Leads (docs/design/crm.md L1–L5, §3, §4): every contact joins the number's open lead or opens
// one, gets an agent and a first-response deadline, and moves through the pipeline.
import { PRIVACY_NOTICE_VERSION } from '@platform/contracts/policies';
import { LeadCreatedV1 } from '@platform/contracts';
import { keyedHash, writeAudit, type Sealer } from '@platform/db-kit';
import { AppError, newId, normaliseContact, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db } from '@platform/outbox';
import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import {
  addBusinessMinutes,
  chooseAgent,
  FIRST_RESPONSE_MINUTES,
  FOLLOW_UP_MAX_DAYS,
  isOpen,
  LEAD,
  OPEN_STATUSES,
  QUALIFIED_STATUSES,
  stageAfterBooking,
  type BudgetBand,
  type LeadSource,
  type LeadStatus,
  type PropertyType,
  type Qualification,
} from './rules';
import { crmActivities, crmAgents, crmLeads, type ActivityKind } from './schema';
import type { SettingsReader } from '../settings';
import { businessHoursOf, FIRST_RESPONSE, FOLLOW_UP_DAYS } from './settings';

export type Lead = typeof crmLeads.$inferSelect;
export type Activity = typeof crmActivities.$inferSelect;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface Actor {
  type: 'user' | 'staff' | 'system';
  id?: string | undefined;
  requestId?: string | undefined;
}

/** One way a person reached us (§4). */
export interface Contact {
  channel: LeadSource;
  phone: string;
  name?: string | undefined;
  email?: string | undefined;
  serviceCode?: string | undefined;
  city?: string | undefined;
  pincode?: string | undefined;
  /** A WhatsApp enquiry's answers (whatsapp-onboarding.md §5). */
  propertyType?: PropertyType | undefined;
  budgetBand?: BudgetBand | undefined;
  message?: string | undefined;
  attribution?: Record<string, unknown> | undefined;
  /** The Comms thread, for WhatsApp and SMS. */
  conversationId?: string | undefined;
  /** A provider or message id; the same contact twice adds nothing. */
  ref?: string | undefined;
  /**
   * The visitor ticked "you may call me about this" on the web form (compliance.md K5): recorded
   * with the time and the privacy notice's version.
   */
  contactConsent?: boolean | undefined;
}

/**
 * The consent columns a contact sets, or nothing (a call, WhatsApp, a Meta form). They hold the
 * lead's first consent: a later one is recorded in the audit log and erases nothing (SVC-27).
 */
const consentOf = (contact: Contact, lead: Lead | undefined, now: Date) =>
  contact.contactConsent && !lead?.contactConsentAt
    ? { contactConsentAt: now, contactNoticeVersion: PRIVACY_NOTICE_VERSION }
    : {};

const OPEN = [...OPEN_STATUSES];
const isUnique = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code === '23505';

export function createLeads(deps: {
  db: Db;
  clock: Clock;
  sealer: Sealer;
  hmacKey: string;
  /** The SLA clock and follow-up horizon (S3); the shipped ones when unset. */
  settings?: SettingsReader | undefined;
}) {
  const { db, clock, sealer, settings } = deps;
  const actorId = (actor: Actor) => actor.id ?? actor.type;

  async function audit(tx: Tx, actor: Actor, action: string, leadId: string, after: unknown) {
    await writeAudit(
      tx,
      {
        actor: actor.id ? { type: actor.type, id: actor.id } : { type: actor.type },
        action,
        aggregate: { type: 'lead', id: leadId },
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );
  }

  async function record(
    tx: Tx,
    leadId: string,
    kind: ActivityKind,
    actor: string,
    extra: Partial<typeof crmActivities.$inferInsert> = {},
  ) {
    const [row] = await tx
      .insert(crmActivities)
      .values({ id: newId('act'), leadId, kind, actor, at: clock.now(), ...extra })
      .onConflictDoNothing()
      .returning();
    return row;
  }

  async function lockOpen(tx: Tx, hash: string): Promise<Lead | undefined> {
    const [row] = await tx
      .select()
      .from(crmLeads)
      .where(and(eq(crmLeads.phoneHash, hash), inArray(crmLeads.status, OPEN)))
      .for('update');
    return row;
  }

  async function agentFor(tx: Tx, city: string | null) {
    const [agents, loads] = await Promise.all([
      tx.select().from(crmAgents),
      tx
        .select({ agent: crmLeads.assignedTo, n: count() })
        .from(crmLeads)
        .where(inArray(crmLeads.status, OPEN))
        .groupBy(crmLeads.assignedTo),
    ]);
    const open = new Map(loads.flatMap((l) => (l.agent ? [[l.agent, l.n] as const] : [])));
    return chooseAgent(agents, open, city);
  }

  async function open(tx: Tx, hash: string, contact: Contact, phone: string): Promise<Lead> {
    const now = clock.now();
    const city = contact.city ?? null;
    const [row] = await tx
      .insert(crmLeads)
      .values({
        id: newId('led'),
        status: 'new',
        phoneHash: hash,
        phoneEnc: sealer.seal(phone),
        name: contact.name ?? null,
        emailEnc: contact.email ? sealer.seal(contact.email) : null,
        source: contact.channel,
        channels: [contact.channel],
        serviceCode: contact.serviceCode ?? null,
        city,
        pincode: contact.pincode ?? null,
        propertyType: contact.propertyType ?? null,
        budgetBand: contact.budgetBand ?? null,
        attribution: contact.attribution ?? null,
        ...consentOf(contact, undefined, now),
        assignedTo: await agentFor(tx, city),
        firstResponseDueAt: settings
          ? addBusinessMinutes(now, settings.at(FIRST_RESPONSE), businessHoursOf(settings))
          : addBusinessMinutes(now, FIRST_RESPONSE_MINUTES),
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const lead = row as Lead;
    await enqueueEvent(
      tx,
      LeadCreatedV1,
      { data: { leadId: lead.id, source: lead.source }, producer: 'core-api' },
      clock,
    );
    return lead;
  }

  /** Fills what the lead does not know yet; the latest campaign wins, the first stays (§2). */
  async function merge(tx: Tx, lead: Lead, contact: Contact): Promise<Lead> {
    const attribution = contact.attribution
      ? {
          ...contact.attribution,
          ...(lead.attribution?.['first'] ? { first: lead.attribution['first'] } : {}),
        }
      : lead.attribution;
    const [row] = await tx
      .update(crmLeads)
      .set({
        channels: [...new Set([...lead.channels, contact.channel])],
        name: lead.name ?? contact.name ?? null,
        emailEnc: lead.emailEnc ?? (contact.email ? sealer.seal(contact.email) : null),
        serviceCode: lead.serviceCode ?? contact.serviceCode ?? null,
        city: lead.city ?? contact.city ?? null,
        pincode: lead.pincode ?? contact.pincode ?? null,
        propertyType: lead.propertyType ?? contact.propertyType ?? null,
        budgetBand: lead.budgetBand ?? contact.budgetBand ?? null,
        attribution,
        ...consentOf(contact, lead, clock.now()),
        version: lead.version + 1,
        updatedAt: clock.now(),
      })
      .where(eq(crmLeads.id, lead.id))
      .returning();
    return row as Lead;
  }

  /**
   * L1: joins the number's open lead or opens one; returns it and whether it is new. Inside an
   * event consumer's transaction (`tx`) it runs as a savepoint, so it commits with the event.
   */
  async function ingest(
    contact: Contact,
    actor: Actor,
    tx?: Tx,
  ): Promise<{ lead: Lead; created: boolean }> {
    const exec = tx ?? db;
    const phone = normaliseContact('phone', contact.phone);
    if (!phone) throw new AppError('PHONE_INVALID', 422, 'Enter a valid phone number.');
    const hash = keyedHash(deps.hmacKey, phone);
    // A contact seen before (a redelivered event or webhook) changes nothing, even once its lead
    // has closed.
    if (contact.ref) {
      const [seen] = await exec
        .select({ lead: crmLeads })
        .from(crmActivities)
        .innerJoin(crmLeads, eq(crmLeads.id, crmActivities.leadId))
        .where(eq(crmActivities.ref, contact.ref));
      if (seen) return { lead: seen.lead, created: false };
    }
    const attempt = () =>
      exec.transaction(async (tx) => {
        const existing = await lockOpen(tx, hash);
        const lead = existing
          ? await merge(tx, existing, contact)
          : await open(tx, hash, contact, phone);
        const kind: ActivityKind =
          contact.channel === 'web_form' || contact.channel === 'ad_form'
            ? 'form'
            : contact.channel === 'whatsapp' || contact.channel === 'sms'
              ? 'inbound_message'
              : contact.channel === 'call'
                ? 'call'
                : 'note';
        await record(tx, lead.id, kind, 'customer', {
          channel: contact.channel,
          summary: contact.message?.slice(0, 4000) ?? null,
          conversationId: contact.conversationId ?? null,
          ref: contact.ref ?? null,
        });
        if (!existing) await audit(tx, actor, 'crm.lead.created', lead.id, { source: lead.source });
        // K5: each consent is its own record, with its time and the notice shown.
        if (contact.contactConsent) {
          const consent = { noticeVersion: PRIVACY_NOTICE_VERSION, channel: contact.channel };
          await audit(tx, actor, 'crm.lead.contact_consented', lead.id, consent);
        }
        return { lead, created: !existing };
      });
    try {
      return await attempt();
    } catch (error) {
      // Another channel opened the lead a moment ago (L1): join it instead.
      if (isUnique(error)) return attempt();
      throw error;
    }
  }

  async function lock(tx: Tx, id: string): Promise<Lead> {
    const [row] = await tx.select().from(crmLeads).where(eq(crmLeads.id, id)).for('update');
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such lead.');
    return row;
  }

  /** L4: the first agent action that reaches the customer stops the clock. */
  async function markResponded(tx: Tx, lead: Lead) {
    if (lead.firstRespondedAt) return lead;
    const [row] = await tx
      .update(crmLeads)
      .set({ firstRespondedAt: clock.now(), updatedAt: clock.now() })
      .where(and(eq(crmLeads.id, lead.id), isNull(crmLeads.firstRespondedAt)))
      .returning();
    return row ?? lead;
  }

  /** §3 inside a transaction, with L7; closing a lead clears its follow-up. */
  async function move(
    tx: Tx,
    lead: Lead,
    to: LeadStatus,
    reason: string | null,
    actor: Actor,
  ): Promise<Lead> {
    LEAD.assert(lead.status, to);
    if (QUALIFIED_STATUSES.includes(to) && !lead.qualification) {
      throw new AppError('QUALIFICATION_REQUIRED', 422, 'Record the qualification first.');
    }
    const [row] = await tx
      .update(crmLeads)
      .set({
        status: to,
        lostReason: to === 'lost' || to === 'junk' ? reason : null,
        ...(isOpen(to) ? {} : { nextFollowUpAt: null }),
        version: lead.version + 1,
        updatedAt: clock.now(),
      })
      .where(eq(crmLeads.id, lead.id))
      .returning();
    let updated = row as Lead;
    if (lead.status === 'new' && to !== 'new') updated = await markResponded(tx, updated);
    await record(tx, lead.id, 'status', actorId(actor), {
      summary: `${lead.status} → ${to}${reason ? `: ${reason}` : ''}`,
    });
    // The reason is an agent's words about a person, so audit keeps its length (SVC-25).
    await audit(tx, actor, 'crm.lead.status_changed', lead.id, {
      from: lead.status,
      to,
      reasonLength: reason?.length ?? null,
    });
    return updated;
  }

  const openLead = async (tx: Tx, id: string) => {
    const lead = await lock(tx, id);
    if (!isOpen(lead.status)) throw new AppError('LEAD_CLOSED', 409, 'This lead is closed.');
    return lead;
  };

  /** The open lead for a number, if any. */
  async function openFor(phone: string) {
    const normalised = normaliseContact('phone', phone);
    if (!normalised) return undefined;
    const [lead] = await db
      .select()
      .from(crmLeads)
      .where(
        and(
          eq(crmLeads.phoneHash, keyedHash(deps.hmacKey, normalised)),
          inArray(crmLeads.status, OPEN),
        ),
      );
    return lead;
  }

  return {
    ingest,
    lock,
    openLead,
    openFor,
    record,
    audit,
    markResponded,

    /** An agent's reply in the Comms inbox (L4), found by its thread. */
    async replied(conversationId: string, messageId: string, staffId: string, outer?: Tx) {
      return (outer ?? db).transaction(async (tx) => {
        const [link] = await tx
          .select({ leadId: crmActivities.leadId })
          .from(crmActivities)
          .innerJoin(crmLeads, eq(crmLeads.id, crmActivities.leadId))
          .where(
            and(eq(crmActivities.conversationId, conversationId), inArray(crmLeads.status, OPEN)),
          )
          .limit(1);
        if (!link) return false;
        const lead = await lock(tx, link.leadId);
        const added = await record(tx, lead.id, 'reply', staffId, {
          conversationId,
          ref: messageId,
        });
        if (added) await markResponded(tx, lead);
        return Boolean(added);
      });
    },

    /** §3; reopening refuses a number that already has an open lead (L1). */
    async transition(id: string, to: LeadStatus, reason: string | null, actor: Actor) {
      if ((to === 'lost' || to === 'junk') && !reason) {
        throw new AppError('REASON_REQUIRED', 422, 'Say why the lead is closed.');
      }
      try {
        return await db.transaction(async (tx) => move(tx, await lock(tx, id), to, reason, actor));
      } catch (error) {
        if (isUnique(error)) {
          throw new AppError('LEAD_OPEN_ELSEWHERE', 409, 'This number already has an open lead.');
        }
        throw error;
      }
    },

    /** Within `outer` when given (an automation's run, adaptability.md §6.3): a savepoint. */
    async assign(id: string, agent: string | null, actor: Actor, outer?: Tx) {
      return (outer ?? db).transaction(async (tx) => {
        const lead = await lock(tx, id);
        const [row] = await tx
          .update(crmLeads)
          .set({ assignedTo: agent, version: lead.version + 1, updatedAt: clock.now() })
          .where(eq(crmLeads.id, id))
          .returning();
        await record(tx, id, 'assignment', actorId(actor), { summary: agent ?? 'unassigned' });
        await audit(tx, actor, 'crm.lead.assigned', id, { from: lead.assignedTo, to: agent });
        return row as Lead;
      });
    },

    /** A call or a note from an agent; a call reaches the customer (L4) and is the follow-up. */
    async log(id: string, kind: 'call' | 'note', summary: string, actor: Actor) {
      return db.transaction(async (tx) => {
        const lead = await lock(tx, id);
        await record(tx, id, kind, actorId(actor), { summary });
        let updated = lead;
        if (kind === 'call') {
          updated = await markResponded(tx, lead);
          if (lead.nextFollowUpAt) {
            const [row] = await tx
              .update(crmLeads)
              .set({ nextFollowUpAt: null, updatedAt: clock.now() })
              .where(eq(crmLeads.id, id))
              .returning();
            updated = row ?? updated;
          }
        }
        await audit(tx, actor, `crm.lead.${kind}_logged`, id, {});
        return updated;
      });
    },

    /** L7: what presales learnt. The brief is personal data and stays out of the audit log. */
    async qualify(id: string, qualification: Qualification, actor: Actor) {
      return db.transaction(async (tx) => {
        const lead = await openLead(tx, id);
        const [row] = await tx
          .update(crmLeads)
          .set({ qualification, version: lead.version + 1, updatedAt: clock.now() })
          .where(eq(crmLeads.id, id))
          .returning();
        const { brief: _brief, ...facts } = qualification;
        await record(tx, id, 'qualification', actorId(actor), {
          summary: `${facts.budgetBand}, ${facts.timeline}, ${facts.propertyType}`,
        });
        await audit(tx, actor, 'crm.lead.qualified', id, facts);
        return row as Lead;
      });
    },

    /** §11: when to come back to the lead, or null to clear. */
    async followUp(id: string, at: Date | null, note: string | null, actor: Actor, outer?: Tx) {
      const now = clock.now().getTime();
      const days = settings ? settings.at(FOLLOW_UP_DAYS) : FOLLOW_UP_MAX_DAYS;
      if (at && (at.getTime() <= now || at.getTime() > now + days * 86_400_000)) {
        throw new AppError(
          'FOLLOW_UP_OUT_OF_RANGE',
          422,
          `Choose a time in the next ${days} days.`,
        );
      }
      return (outer ?? db).transaction(async (tx) => {
        const lead = await openLead(tx, id);
        const [row] = await tx
          .update(crmLeads)
          .set({ nextFollowUpAt: at, version: lead.version + 1, updatedAt: clock.now() })
          .where(eq(crmLeads.id, id))
          .returning();
        await record(tx, id, 'follow_up', actorId(actor), {
          summary: at ? `${at.toISOString()}${note ? `: ${note}` : ''}` : 'cleared',
        });
        return row as Lead;
      });
    },

    /** §11: a booking made for the lead; moves it on when it is earlier in the pipeline. */
    async booked(
      id: string,
      booking: { id: string; type: 'consult' | 'site_visit'; startsAt: Date },
      userId: string,
      actor: Actor,
      outer?: Tx,
    ) {
      return (outer ?? db).transaction(async (tx) => {
        const lead = await openLead(tx, id);
        const [row] = await tx
          .update(crmLeads)
          .set({ userId, version: lead.version + 1, updatedAt: clock.now() })
          .where(eq(crmLeads.id, id))
          .returning();
        await record(tx, id, 'booking', actorId(actor), {
          summary: `${booking.type} at ${booking.startsAt.toISOString()}`,
          ref: booking.id,
        });
        const next = stageAfterBooking(lead.status, booking.type);
        return next ? move(tx, row as Lead, next, null, actor) : (row as Lead);
      });
    },

    /** A tracked call (§11): inbound joins or opens the lead; answered calls reach the customer. */
    async call(call: {
      ref: string;
      direction: 'inbound' | 'outbound';
      customer: string;
      answered: boolean;
      durationSeconds: number;
      agent: string | null;
    }): Promise<boolean> {
      const summary = `${call.direction === 'inbound' ? 'Inbound' : 'Outbound'} call, ${
        call.answered ? `answered (${Math.ceil(call.durationSeconds / 60)} min)` : 'missed'
      }`;
      let leadId: string;
      if (call.direction === 'inbound') {
        const { lead } = await ingest(
          { channel: 'call', phone: call.customer, message: summary, ref: call.ref },
          { type: 'system' },
        );
        leadId = lead.id;
      } else {
        const lead = await openFor(call.customer);
        if (!lead) return false;
        leadId = lead.id;
        await db.transaction((tx) =>
          record(tx, leadId, 'call', call.agent ?? 'system', {
            channel: 'call',
            summary,
            ref: call.ref,
          }),
        );
      }
      if (call.answered) {
        await db.transaction(async (tx) => markResponded(tx, await lock(tx, leadId)));
      }
      return true;
    },
  };
}

export type Leads = ReturnType<typeof createLeads>;
