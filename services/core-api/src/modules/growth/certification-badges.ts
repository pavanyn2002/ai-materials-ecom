// {Brand} Certified's badges (docs/design/certification.md B6, B7, B8): issued in the practical
// check's confirmation, counting only while the injected Clock is before their expiry (every read
// compares), and marked expired by the sweep, which publishes it. Audited.
import { writeAudit } from '@platform/db-kit';
import { newId, type Clock } from '@platform/kernel';
import { BadgeExpiredV1, BadgeIssuedV1 } from '@platform/contracts';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, eq, gt, inArray, lte } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { CertActor } from './certification';
import { badgeExpiry, CERT_BADGE } from './certification-rules';
import { BADGE_VALID_MONTHS } from './certification-settings';
import {
  growthCertAttempts,
  growthCertBadges,
  growthCertCourses,
  type CertBadge,
  type CertCheck,
} from './schema';

/** The most badges the expiry sweep moves in one pass. */
const SWEEP_BATCH = 200;

type SystemActor = { type: 'system'; id?: undefined; requestId?: undefined };

/** An audit row for a certification step, by a person or by the system (a sweep). */
export const certAudit =
  (clock: Clock) =>
  (
    tx: Tx,
    actor: CertActor | SystemActor,
    action: string,
    aggregate: { type: string; id: string },
    after: unknown,
  ) =>
    writeAudit(
      tx,
      {
        actor: actor.id ? { type: actor.type, id: actor.id } : { type: actor.type },
        action,
        aggregate,
        after,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

export function createBadges(deps: { db: Db; clock: Clock; settings: SettingsReader }) {
  const { db, clock, settings } = deps;
  const audit = certAudit(clock);

  /** B7: the business's badge for the course that counts now, if any. */
  async function countingBadge(orgId: string, code: string, exec: Db | Tx = db) {
    const [row] = await exec
      .select()
      .from(growthCertBadges)
      .where(
        and(
          eq(growthCertBadges.orgId, orgId),
          eq(growthCertBadges.courseCode, code),
          eq(growthCertBadges.status, 'active'),
          gt(growthCertBadges.expiresAt, clock.now()),
        ),
      );
    return row;
  }

  /** B6: the badge, in the confirmation's transaction; its expiry from the Clock and the setting. */
  async function issue(tx: Tx, check: CertCheck, actor: CertActor) {
    const [course] = await tx
      .select()
      .from(growthCertCourses)
      .where(eq(growthCertCourses.code, check.courseCode));
    const [attempt] = await tx
      .select()
      .from(growthCertAttempts)
      .where(eq(growthCertAttempts.id, check.attemptId));
    const now = clock.now();
    // A badge of the course still marked active (past its expiry, the sweep not yet run) ends.
    await expireBadgesOf(tx, check.orgId, check.courseCode);
    const [badge] = await tx
      .insert(growthCertBadges)
      .values({
        id: newId('cbg'),
        orgId: check.orgId,
        courseCode: course!.code,
        title: course!.title,
        trade: course!.trade,
        attemptId: check.attemptId,
        checkId: check.id,
        earnedBy: attempt!.userId,
        issuedAt: now,
        expiresAt: badgeExpiry(now, settings.at(BADGE_VALID_MONTHS, now)),
        status: 'active',
      })
      .returning();
    await audit(
      tx,
      actor,
      'growth.certification.badge_issued',
      {
        type: 'certification_badge',
        id: badge!.id,
      },
      { courseCode: badge!.courseCode, expiresAt: badge!.expiresAt },
    );
    await enqueueEvent(
      tx,
      BadgeIssuedV1,
      {
        data: {
          badgeId: badge!.id,
          orgId: badge!.orgId,
          courseCode: badge!.courseCode,
          expiresAt: badge!.expiresAt.toISOString(),
        },
        producer: 'core-api',
      },
      clock,
    );
    return badge!;
  }

  async function expireBadge(tx: Tx, badge: CertBadge) {
    CERT_BADGE.assert(badge.status, 'expired');
    await tx
      .update(growthCertBadges)
      .set({ status: 'expired' })
      .where(and(eq(growthCertBadges.id, badge.id), eq(growthCertBadges.status, 'active')));
    await audit(
      tx,
      { type: 'system' },
      'growth.certification.badge_expired',
      { type: 'certification_badge', id: badge.id },
      { expiresAt: badge.expiresAt },
    );
    await enqueueEvent(
      tx,
      BadgeExpiredV1,
      {
        data: { badgeId: badge.id, orgId: badge.orgId, courseCode: badge.courseCode },
        producer: 'core-api',
      },
      clock,
    );
  }

  async function expireBadgesOf(tx: Tx, orgId: string, code: string) {
    const due = await tx
      .select()
      .from(growthCertBadges)
      .where(
        and(
          eq(growthCertBadges.orgId, orgId),
          eq(growthCertBadges.courseCode, code),
          eq(growthCertBadges.status, 'active'),
          lte(growthCertBadges.expiresAt, clock.now()),
        ),
      )
      .for('update');
    for (const badge of due) await expireBadge(tx, badge);
  }

  /** Active badges counting now (B7), by business, for the given businesses. */
  async function countingBadges(orgIds: readonly string[]): Promise<Map<string, CertBadge[]>> {
    const out = new Map<string, CertBadge[]>();
    if (orgIds.length === 0) return out;
    const rows = await db
      .select()
      .from(growthCertBadges)
      .where(
        and(
          inArray(growthCertBadges.orgId, [...new Set(orgIds)]),
          eq(growthCertBadges.status, 'active'),
          gt(growthCertBadges.expiresAt, clock.now()),
        ),
      )
      .orderBy(asc(growthCertBadges.issuedAt));
    for (const row of rows) out.set(row.orgId, [...(out.get(row.orgId) ?? []), row]);
    return out;
  }

  return {
    countingBadge,
    issue,
    /** Profiles (B7): the business's badges counting now, oldest first. */
    async badgesOf(orgId: string): Promise<CertBadge[]> {
      return (await countingBadges([orgId])).get(orgId) ?? [];
    },

    /**
     * Matching (B7, B8): of `orgIds`, those with a badge counting now for `trade` (or a course of
     * any trade), with the course codes.
     */
    async certifiedFor(trade: string, orgIds: readonly string[]) {
      const out = new Map<string, string[]>();
      for (const [orgId, badges] of await countingBadges(orgIds)) {
        const codes = badges
          .filter((b) => b.trade === null || b.trade === trade)
          .map((b) => b.courseCode);
        if (codes.length > 0) out.set(orgId, codes);
      }
      return out;
    },

    /** The sweep (§3): badges at or past their expiry become `expired`, a batch at a time. */
    async expireBadges(): Promise<number> {
      return db.transaction(async (tx) => {
        const due = await tx
          .select()
          .from(growthCertBadges)
          .where(
            and(
              eq(growthCertBadges.status, 'active'),
              lte(growthCertBadges.expiresAt, clock.now()),
            ),
          )
          .orderBy(asc(growthCertBadges.expiresAt))
          .limit(SWEEP_BATCH)
          .for('update', { skipLocked: true });
        for (const badge of due) await expireBadge(tx, badge);
        return due.length;
      });
    },
  };
}
