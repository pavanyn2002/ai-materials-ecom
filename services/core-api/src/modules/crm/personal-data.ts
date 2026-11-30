// CRM's part in a person's data rights (docs/design/data-rights.md §6; crm.md §2, L2, §11).
// Export: the leads tied to their account (`user_id`, set when an agent books for them), with the
// phone and email opened with CRM's own sealer (never the phone's hash) and the leads' timelines;
// never the agent a lead is assigned to, nor who logged an activity.
// Erasure: detach. Leads stay (presales' pipeline, its counts and the bookings made from them):
// - a lead's name, email, city, pincode and the form's attribution are cleared; the phone, which
//   cannot be null, is sealed as "[erased]" and its hash becomes `erased:<lead id>`, which no keyed
//   hash (64 hex characters) can equal, so no call or message finds the lead again and L1's one
//   open lead per number no longer holds their number; the qualification's brief and a lost
//   reason become "[erased]". Status, dates, the consent time and the notice version stay;
// - activities on those leads: summaries that may hold what the person or an agent wrote (the
//   form, messages, replies, calls, notes, status reasons, follow-up notes) become "[erased]";
//   the system's own (assignment, qualification bands, booking, breach) stay.
// Leads from a number never tied to an account are not theirs by id and are not found here (I2).
// Blocks nothing: an open lead with its contact erased is closed by an agent like any other.
import { ERASED_TEXT, safeRows, type PersonalRecords } from '@platform/contracts/data-rights';
import type { Sealer } from '@platform/db-kit';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import type { PersonalDataPart } from '../privacy';
import { crmActivities, crmLeads, type ActivityKind } from './schema';

/** Activity kinds whose summary is someone's own words. */
const WRITTEN: ActivityKind[] = [
  'form',
  'inbound_message',
  'reply',
  'call',
  'note',
  'status',
  'follow_up',
];

/** The phone hash an erased lead takes: never a keyed hash, so never a phone's. */
const erasedHash = (leadId: string) => `erased:${leadId}`;

type LeadRow = typeof crmLeads.$inferSelect;

/** A lead with its contact opened, without the hash, the sealed values or the agent. */
function leadOut(sealer: Sealer, lead: LeadRow) {
  const {
    phoneHash: _hash,
    phoneEnc,
    emailEnc,
    assignedTo: _agent,
    userId: _id,
    // Exported by the custom fields' own part, field by field (adaptability.md §6.1).
    custom: _custom,
    ...rest
  } = lead;
  return {
    ...rest,
    phone: sealer.open(phoneEnc),
    email: emailEnc ? sealer.open(emailEnc) : null,
  };
}

/** Clears a lead's contact and what was written about it; one already erased is skipped. */
async function detachLeads(tx: Tx, sealer: Sealer, leads: LeadRow[], at: Date) {
  let detached = 0;
  for (const lead of leads) {
    if (lead.phoneHash === erasedHash(lead.id)) continue;
    await tx
      .update(crmLeads)
      .set({
        phoneHash: erasedHash(lead.id),
        phoneEnc: sealer.seal(ERASED_TEXT),
        name: null,
        emailEnc: null,
        city: null,
        pincode: null,
        attribution: null,
        lostReason: lead.lostReason === null ? null : ERASED_TEXT,
        qualification: lead.qualification ? { ...lead.qualification, brief: ERASED_TEXT } : null,
        version: lead.version + 1,
        updatedAt: at,
      })
      .where(eq(crmLeads.id, lead.id));
    detached += 1;
  }
  return detached;
}

/** Replaces the written summaries on the leads' timelines; returns how many changed. */
async function eraseSummaries(tx: Tx, leadIds: string[]) {
  if (leadIds.length === 0) return 0;
  const erased = await tx
    .update(crmActivities)
    .set({ summary: ERASED_TEXT })
    .where(
      and(
        inArray(crmActivities.leadId, leadIds),
        inArray(crmActivities.kind, WRITTEN),
        isNotNull(crmActivities.summary),
        ne(crmActivities.summary, ERASED_TEXT),
      ),
    )
    .returning({ id: crmActivities.id });
  return erased.length;
}

export function crmPersonalData(deps: { db: Db; clock: Clock; sealer: Sealer }): PersonalDataPart {
  const { db, sealer } = deps;

  return {
    name: 'core-api.crm',

    async export(userId): Promise<PersonalRecords> {
      const leads = await db
        .select()
        .from(crmLeads)
        .where(eq(crmLeads.userId, userId))
        .orderBy(asc(crmLeads.createdAt));
      const activities =
        leads.length === 0
          ? []
          : await db
              .select({
                id: crmActivities.id,
                leadId: crmActivities.leadId,
                kind: crmActivities.kind,
                channel: crmActivities.channel,
                summary: crmActivities.summary,
                at: crmActivities.at,
              })
              .from(crmActivities)
              .where(
                inArray(
                  crmActivities.leadId,
                  leads.map((l) => l.id),
                ),
              )
              .orderBy(asc(crmActivities.at));
      return {
        leads: safeRows(leads.map((lead) => leadOut(sealer, lead))),
        lead_activities: safeRows(activities),
      };
    },

    blockers: async () => [],

    erase(userId, { at }) {
      return db.transaction(async (tx) => {
        const leads = await tx
          .select()
          .from(crmLeads)
          .where(eq(crmLeads.userId, userId))
          .for('update');
        const detached = await detachLeads(tx, sealer, leads, at);
        const activities = await eraseSummaries(
          tx,
          leads.map((l) => l.id),
        );
        return {
          deleted: {},
          detached: { leads: detached, 'lead activities': activities },
          held: [],
        };
      });
    },
  };
}
