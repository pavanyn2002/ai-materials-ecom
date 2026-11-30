// Network's part in a person's data rights (docs/design/data-rights.md §6; network.md I1, I6,
// pro-team.md T4, T5).
// Export: the background checks they are the subject of (scope, status, consent, outcome and
// dates; never the provider's reference, the sealed findings or Ops' review notes and reviewer,
// which only network:manage staff read, I6), and the sites they supervise or supervised.
// Erasure:
// - their own member checks (T4): withdrawn as their DPDP withdrawal does, findings and notes
//   erased; the business is untouched: detach;
// - their business's checks (they are its owner): findings and notes erased; the outcome and
//   dates stay, since the business's verification rests on them (I6: "the outcome stays"): detach;
// - supervisions that ended: kept, naming them only by id (the business's record of who ran a
//   site).
// Businesses, their profiles, payouts and crew are organisations' data (data-rights.md Q9); crew
// members are not users.
// Blocks erasure: a site they supervise now (the business names another supervisor first), and a
// check of their business still with the provider (its findings would arrive after erasure).
import {
  safeRows,
  type ErasureBlocker,
  type PersonalRecords,
} from '@platform/contracts/data-rights';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull, isNull, ne, or } from 'drizzle-orm';
import type { PersonalDataPart } from '../privacy';
import { backgroundChecks as checks, networkSiteSupervisors as supervisors } from './schema';

async function exportOf(db: Db, userId: string): Promise<PersonalRecords> {
  const [subjectOf, sites] = await Promise.all([
    db
      .select({
        id: checks.id,
        orgId: checks.orgId,
        scope: checks.scope,
        status: checks.status,
        noticeVersion: checks.noticeVersion,
        consentedAt: checks.consentedAt,
        consentWithdrawnAt: checks.consentWithdrawnAt,
        subjectBoundAt: checks.subjectBoundAt,
        reviewOutcome: checks.reviewOutcome,
        completedAt: checks.completedAt,
        validUntil: checks.validUntil,
        createdAt: checks.createdAt,
      })
      .from(checks)
      .where(eq(checks.subjectUserId, userId))
      .orderBy(asc(checks.createdAt)),
    db
      .select({
        id: supervisors.id,
        orgId: supervisors.orgId,
        projectId: supervisors.projectId,
        assignedAt: supervisors.assignedAt,
        endedAt: supervisors.endedAt,
      })
      .from(supervisors)
      .where(eq(supervisors.userId, userId))
      .orderBy(asc(supervisors.assignedAt)),
  ]);
  return { background_checks: safeRows(subjectOf), site_supervisions: safeRows(sites) };
}

async function blockersOf(db: Db, userId: string): Promise<ErasureBlocker[]> {
  const [sites, open] = await Promise.all([
    db
      .select({ projectId: supervisors.projectId })
      .from(supervisors)
      .where(and(eq(supervisors.userId, userId), isNull(supervisors.endedAt))),
    db
      .select({ id: checks.id })
      .from(checks)
      .where(
        and(
          eq(checks.subjectUserId, userId),
          eq(checks.scope, 'party'),
          inArray(checks.status, ['requested', 'pending']),
        ),
      ),
  ]);
  return [
    ...sites.map((s) => ({
      kind: 'site_supervision',
      ref: s.projectId,
      reason: 'You supervise a site; the business must name another supervisor first.',
    })),
    ...open.map((c) => ({
      kind: 'background_check',
      ref: c.id,
      reason: 'A background check of your business is still with the provider.',
    })),
  ];
}

/** Withdraws their member checks and erases findings on their business's; counts the changed. */
async function eraseChecks(tx: Tx, userId: string, at: Date): Promise<number> {
  const withdrawn = await tx
    .update(checks)
    .set({
      status: 'withdrawn',
      consentWithdrawnAt: at,
      findingsEnc: null,
      reviewNoteEnc: null,
      updatedAt: at,
    })
    .where(
      and(
        eq(checks.subjectUserId, userId),
        eq(checks.scope, 'member'),
        ne(checks.status, 'withdrawn'),
      ),
    )
    .returning({ id: checks.id });
  const cleared = await tx
    .update(checks)
    .set({ findingsEnc: null, reviewNoteEnc: null, updatedAt: at })
    .where(
      and(
        eq(checks.subjectUserId, userId),
        or(isNotNull(checks.findingsEnc), isNotNull(checks.reviewNoteEnc)),
      ),
    )
    .returning({ id: checks.id });
  return withdrawn.length + cleared.length;
}

export function networkPersonalData(deps: { db: Db; clock: Clock }): PersonalDataPart {
  const { db } = deps;

  return {
    name: 'core-api.network',

    export: (userId) => exportOf(db, userId),

    blockers: (userId) => blockersOf(db, userId),

    erase(userId, { at }) {
      return db.transaction(async (tx) => ({
        deleted: {},
        detached: { 'background checks': await eraseChecks(tx, userId, at) },
        held: [],
      }));
    },
  };
}
