// Growth (docs/design/growth.md): referral codes and referrals, rewarded once the referred party's
// first real transaction is final (G2); trade points earned on released orders, spent only as an
// owned coupon (G4), expiring oldest first (G3). Rewards are discounts made by Promotions, never
// money (U5). Commerce and Projects call `onOrderReleased` and `onJobReleased` in their own
// transactions; the sweep expires points and gives back those of coupons that went unused.
import { randomInt } from 'node:crypto';
import { ReferralRewardedV1 } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { and, asc, desc, eq, gt, gte, like, or, sql } from 'drizzle-orm';
import type { OwnedCouponState } from '../pricing';
import {
  expiryOf,
  nextExpiry,
  pointsFor,
  pointsToExpire,
  redemptionCoupon,
  referralCode,
  referralRefusal,
  type PointReason,
  type ProgrammeSettings,
  type ReferralKind,
  type ReferralStatus,
} from './rules';
import {
  growthPointAccounts,
  growthPoints,
  growthReferralCodes,
  growthReferrals,
  type Referral,
  type ReferralCode,
} from './schema';
import type { SettingsActor, SettingsEditor, SettingsReader } from '../settings';
import {
  CLAIM_WINDOW_DAYS,
  COUPON_VALID_DAYS,
  CUSTOMER_MIN_ORDER,
  CUSTOMER_REWARD,
  EARN_POINTS_PER_100,
  MIN_REDEEM_POINTS,
  POINT_VALUE,
  POINTS_EXPIRY_MONTHS,
  POINTS_MULTIPLE,
  programmeIn,
  programmeOf,
  programmeSettings,
  REVIEW_REWARDS,
  REVIEW_WINDOW_DAYS,
  TRADE_REFERRAL_POINTS,
  VENDOR_MIN_ORDER,
  VENDOR_REWARD,
} from './settings';

/** Promotions, as Growth uses them (wired in app.ts). */
export interface GrowthCoupons {
  issueOwned(
    tx: Tx,
    input: {
      name: string;
      ownerRef: string;
      amountPaise: bigint;
      minGoodsPaise: bigint;
      days: number;
      reason: string;
    },
  ): Promise<{ id: string; code: string; endsAt: Date }>;
  ownedState(ids: readonly string[]): Promise<Map<string, OwnedCouponState>>;
}

/** When users and organisations were made, an organisation's kind and members (G1). */
export type SubjectFacts = (
  refs: readonly string[],
) => Promise<
  Map<string, { createdAt: Date; orgKind: string | null; memberIds?: readonly string[] }>
>;

/** Without Identity's facts (tests of other modules): no claim can be checked, so none is taken. */
export const noSubjects: SubjectFacts = () =>
  Promise.reject(
    new AppError('REFERRALS_UNAVAILABLE', 503, 'Referrals are unavailable; try again.'),
  );

export interface GrowthActor {
  userId: string;
  requestId?: string | undefined;
}

/** Whose code: a person's, or a trade account's or vendor's (shared by one of its members). */
export type CodeOwner =
  | { kind: 'customer'; userId: string }
  | { kind: 'trade' | 'vendor'; userId: string; orgId: string };

/** A seller order paid out (G2), as Commerce reports it. */
export interface ReleasedOrder {
  orderId: string;
  customerId: string;
  /** The business it was bought for (trade-accounts.md T1); null for a person. */
  buyerOrgId: string | null;
  /** The goods with GST the buyer paid for and kept: less refunds and {Brand}'s promotions. */
  paidGoodsPaise: bigint;
}

const SWEEP_BATCH = 100;
/** Points coupons are watched this long after redemption for unused or returned value. */
const RESTORE_WATCH_MS = 120 * 86_400_000;

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const REFUSALS: Record<string, string> = {
  REFERRAL_SELF: 'You cannot use your own referral code.',
  REFERRAL_TAKEN: 'This account has already used a referral code.',
  REFERRAL_EXISTING_ACCOUNT: 'Referral codes are for new accounts, within 7 days of joining.',
  REFERRAL_WRONG_KIND: 'This code is for another kind of account.',
};

/** Identity's kind of organisation for each referral kind (G1). */
const ORG_KINDS: Record<ReferralKind, string | null> = {
  customer: null,
  trade: 'trade_buyer',
  vendor: 'vendor',
};

export function createGrowth(deps: {
  db: Db;
  clock: Clock;
  coupons: GrowthCoupons;
  subjects: SubjectFacts;
  /** A growth step that failed inside a release; the release goes on (H2). */
  onError?: ((err: unknown, step: string) => void) | undefined;
  /** The register (S3): the programme and its limits. */
  register: SettingsReader;
  /** Ops' programme page saves the programme there; reading needs only 
egister. */
  editor?: Pick<SettingsEditor, 'changes' | 'createAll' | 'refsIn'> | undefined;
}) {
  const { db, clock, coupons, register } = deps;

  const audit = (
    tx: Tx,
    actor: GrowthActor | null,
    action: string,
    aggregate: { type: string; id: string },
    after: Record<string, unknown>,
  ) =>
    writeAudit(
      tx,
      {
        actor: actor ? { type: 'user', id: actor.userId } : { type: 'system' },
        action,
        aggregate,
        after,
        ...(actor?.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  /**
   * The programme in force (G6) on the register, and its version: how many times it has changed
   * (0 while Q1's defaults apply).
   */
  const settings = (): ProgrammeSettings & { version: number } => ({
    ...programmeIn(register),
    version: deps.editor?.changes(programmeSettings) ?? 0,
  });

  async function codeOf(owner: CodeOwner): Promise<ReferralCode | undefined> {
    const [row] = await db
      .select()
      .from(growthReferralCodes)
      .where(
        owner.kind === 'customer'
          ? and(
              eq(growthReferralCodes.ownerUserId, owner.userId),
              sql`${growthReferralCodes.ownerOrgId} is null`,
            )
          : eq(growthReferralCodes.ownerOrgId, owner.orgId),
      );
    return row;
  }

  /** The owner's code, made on first use; a code clash (1 in 10^11) is tried again. */
  async function codeFor(owner: CodeOwner): Promise<ReferralCode> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const found = await codeOf(owner);
      if (found) return found;
      await db
        .insert(growthReferralCodes)
        .values({
          id: newId('rfc'),
          code: referralCode((n) => randomInt(n)),
          ownerKind: owner.kind,
          ownerUserId: owner.userId,
          ownerOrgId: owner.kind === 'customer' ? null : owner.orgId,
          createdAt: clock.now(),
        })
        .onConflictDoNothing();
    }
    const made = await codeOf(owner);
    if (!made) throw new Error('no referral code could be made');
    return made;
  }

  async function lockReferral(tx: Tx, id: string): Promise<Referral> {
    const [row] = await tx
      .select()
      .from(growthReferrals)
      .where(eq(growthReferrals.id, id))
      .for('update');
    if (!row) throw refused('NOT_FOUND', 404, 'No such referral.');
    return row;
  }

  async function patchReferral(
    tx: Tx,
    row: Referral,
    patch: Partial<Referral>,
    actor: GrowthActor | null,
    action: string,
  ): Promise<Referral> {
    const [updated] = await tx
      .update(growthReferrals)
      .set({ ...patch, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(growthReferrals.id, row.id))
      .returning();
    await audit(
      tx,
      actor,
      action,
      { type: 'referral', id: row.id },
      {
        status: updated!.status,
        ...(patch.flag ? { flag: patch.flag } : {}),
        ...(patch.voidReason ? { reason: patch.voidReason } : {}),
      },
    );
    return updated!;
  }

  /**
   * One movement of an organisation's points under its account's row lock (G3); the same
   * reason and ref again adds nothing. A debit beyond the balance is refused.
   */
  async function move(
    tx: Tx,
    orgId: string,
    delta: number,
    reason: PointReason,
    ref: string,
    expiresAt: Date | null = null,
  ): Promise<boolean> {
    if (delta === 0) return false;
    const now = clock.now();
    await tx
      .insert(growthPointAccounts)
      .values({ orgId, balance: 0, updatedAt: now })
      .onConflictDoNothing();
    const [account] = await tx
      .select()
      .from(growthPointAccounts)
      .where(eq(growthPointAccounts.orgId, orgId))
      .for('update');
    if (account!.balance + delta < 0) {
      throw refused('POINTS_SHORT', 409, `Only ${account!.balance} points are available.`);
    }
    const inserted = await tx
      .insert(growthPoints)
      .values({ id: newId('gpt'), orgId, delta, reason, ref, expiresAt, createdAt: now })
      .onConflictDoNothing()
      .returning({ id: growthPoints.id });
    if (inserted.length === 0) return false;
    await tx
      .update(growthPointAccounts)
      .set({ balance: account!.balance + delta, updatedAt: now })
      .where(eq(growthPointAccounts.orgId, orgId));
    return true;
  }

  /** G2: both parties' rewards at the terms the code was used under (G6), then the event. */
  async function reward(tx: Tx, row: Referral, actor: GrowthActor | null): Promise<Referral> {
    // Always set: by the claim, or by the trigger for a claim of the previous release.
    const s = programmeOf(row.settingRefs ?? []);
    const coupon = async (
      ownerRef: string,
      amountPaise: bigint,
      minGoodsPaise: bigint,
      role: string,
    ) =>
      amountPaise > 0n
        ? coupons.issueOwned(tx, {
            name: 'Referral reward',
            ownerRef,
            amountPaise,
            minGoodsPaise,
            days: register.at(COUPON_VALID_DAYS),
            reason: `referral ${row.id} (${role})`,
          })
        : { id: null };
    let patch: Partial<Referral> = {};
    if (row.kind === 'customer') {
      const [mine, theirs] = [
        await coupon(
          row.referrerUserId,
          s.customerRewardPaise,
          s.customerMinOrderPaise,
          'referrer',
        ),
        await coupon(
          row.referredUserId,
          s.customerRewardPaise,
          s.customerMinOrderPaise,
          'referred',
        ),
      ];
      patch = { referrerCouponId: mine.id, referredCouponId: theirs.id };
    } else if (row.kind === 'vendor') {
      const mine = await coupon(
        row.referrerUserId,
        s.vendorRewardPaise,
        s.vendorMinOrderPaise,
        'referrer',
      );
      patch = { referrerCouponId: mine.id };
    } else {
      const expiresAt = expiryOf(clock.now(), s);
      for (const [orgId, role] of [
        [row.referrerOrgId!, 'referrer'],
        [row.referredOrgId!, 'referred'],
      ] as const) {
        await move(tx, orgId, s.tradeReferralPoints, 'referral', `${row.id}:${role}`, expiresAt);
      }
    }
    const done = await patchReferral(
      tx,
      row,
      { ...patch, status: 'rewarded', flag: null },
      actor,
      'growth.referral.rewarded',
    );
    await enqueueEvent(
      tx,
      ReferralRewardedV1,
      {
        data: {
          referralId: row.id,
          kind: row.kind,
          referrerRef: row.referrerOrgId ?? row.referrerUserId,
          referredRef: row.referredOrgId ?? row.referredUserId,
        },
        producer: 'core-api',
      },
      clock,
    );
    return done;
  }

  /** G2: the referral's qualifying transaction is final; a busy referrer waits for Ops (§3). */
  async function qualify(tx: Tx, id: string, by: string): Promise<void> {
    const row = await lockReferral(tx, id);
    if (row.status !== 'attributed') return;
    // One referrer's rewards are counted one qualification at a time.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${row.referrerUserId}))`);
    const since = new Date(clock.now().getTime() - register.at(REVIEW_WINDOW_DAYS) * 86_400_000);
    const [recent] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(growthReferrals)
      .where(
        and(
          eq(growthReferrals.referrerUserId, row.referrerUserId),
          eq(growthReferrals.status, 'rewarded'),
          gte(growthReferrals.updatedAt, since),
        ),
      );
    const qualified = await patchReferral(
      tx,
      row,
      {
        status: 'qualified',
        qualifiedBy: by,
        ...((recent?.n ?? 0) >= register.at(REVIEW_REWARDS) ? { flag: 'MANY_REFERRALS' } : {}),
      },
      null,
      'growth.referral.qualified',
    );
    if (!qualified.flag) await reward(tx, qualified, null);
  }

  const attributedWhere = (kind: ReferralKind, subject: 'user' | 'org', ref: string) =>
    and(
      eq(growthReferrals.kind, kind),
      eq(growthReferrals.status, 'attributed'),
      subject === 'user'
        ? eq(growthReferrals.referredUserId, ref)
        : eq(growthReferrals.referredOrgId, ref),
    );

  /** Restores the points a redemption's coupon did not use or got back (G4), once each. */
  async function restoreFor(
    orgId: string,
    couponId: string,
    points: number,
    state: OwnedCouponState | undefined,
  ) {
    if (!state || state.amountPaise <= 0n || points <= 0) return 0;
    const value = state.amountPaise / BigInt(points);
    const kept = state.usedPaise - state.returnedPaise;
    // Unused and no longer usable: all of it; used: what the use did not take, or came back.
    const restorable =
      state.usedPaise === 0n
        ? state.live || state.reserved
          ? 0
          : points
        : points - Number((kept + value - 1n) / value);
    if (restorable <= 0) return 0;
    return db.transaction(async (tx) => {
      // Under the account's lock, so two sweeps never restore the same points.
      await tx
        .select()
        .from(growthPointAccounts)
        .where(eq(growthPointAccounts.orgId, orgId))
        .for('update');
      const [restored] = await tx
        .select({ n: sql<number>`coalesce(sum(${growthPoints.delta}), 0)::int` })
        .from(growthPoints)
        .where(
          and(
            eq(growthPoints.orgId, orgId),
            eq(growthPoints.reason, 'restored'),
            like(growthPoints.ref, `${couponId}:%`),
          ),
        );
      const delta = restorable - (restored?.n ?? 0);
      if (delta <= 0) return 0;
      return (await move(tx, orgId, delta, 'restored', `${couponId}:${restorable}`)) ? delta : 0;
    });
  }

  /**
   * H2: a growth step inside another module's release runs in a savepoint; if it fails, it is
   * undone and reported, and the release goes on. A referral it missed waits for Ops.
   */
  async function guarded(tx: Tx, step: string, work: (sp: Tx) => Promise<void>): Promise<void> {
    try {
      await tx.transaction((sp) => work(sp as Tx));
    } catch (err) {
      deps.onError?.(err, step);
    }
  }

  async function orderReleased(tx: Tx, order: ReleasedOrder): Promise<void> {
    const s = settings();
    if (order.buyerOrgId) {
      const points = pointsFor(order.paidGoodsPaise, s);
      if (points > 0) {
        await move(tx, order.buyerOrgId, points, 'earned', order.orderId, expiryOf(clock.now(), s));
      }
    }
    if (order.paidGoodsPaise < s.customerMinOrderPaise) return;
    const due = await tx
      .select({ id: growthReferrals.id })
      .from(growthReferrals)
      .where(
        or(
          attributedWhere('customer', 'user', order.customerId),
          order.buyerOrgId ? attributedWhere('trade', 'org', order.buyerOrgId) : undefined,
        ),
      );
    for (const { id } of due) await qualify(tx, id, order.orderId);
  }

  async function jobReleased(tx: Tx, job: { vendorOrgId: string; ref: string }): Promise<void> {
    const due = await tx
      .select({ id: growthReferrals.id })
      .from(growthReferrals)
      .where(attributedWhere('vendor', 'org', job.vendorOrgId));
    for (const { id } of due) await qualify(tx, id, job.ref);
  }

  return {
    settings,
    codeFor,

    /**
     * G6: Ops save the programme from the version they saw (409 STALE when it changed since,
     * checked on the register under its lock); the values become values on the register together,
     * audited there, one equal to its row in force not written again. Earlier referrals and
     * earnings keep theirs.
     */
    async updateSettings(input: ProgrammeSettings, version: number, actor: SettingsActor) {
      if (!deps.editor) {
        throw new AppError('SETTINGS_UNAVAILABLE', 503, 'Settings cannot be saved.');
      }
      const entries = [
        [CUSTOMER_REWARD, input.customerRewardPaise],
        [CUSTOMER_MIN_ORDER, input.customerMinOrderPaise],
        [VENDOR_REWARD, input.vendorRewardPaise],
        [VENDOR_MIN_ORDER, input.vendorMinOrderPaise],
        [TRADE_REFERRAL_POINTS, input.tradeReferralPoints],
        [EARN_POINTS_PER_100, input.earnPointsPer100],
        [POINT_VALUE, input.pointValuePaise],
        [POINTS_EXPIRY_MONTHS, input.pointsExpiryMonths],
        [MIN_REDEEM_POINTS, input.minRedeemPoints],
      ] as const;
      try {
        await deps.editor.createAll(
          entries.map(([setting, value]) => ({ key: setting.key, value: Number(value) })),
          actor,
          { unchanged: { keys: programmeSettings.map((d) => d.key), changes: version } },
        );
      } catch (error) {
        if (error instanceof AppError && error.code === 'STALE') {
          throw refused('STALE', 409, 'The programme changed since you opened it.');
        }
        throw error;
      }
      return settings();
    },

    /** The code's referrals, newest first, without anything about the people referred. */
    async referralsOf(owner: CodeOwner) {
      const code = await codeOf(owner);
      if (!code) return [];
      return db
        .select({
          id: growthReferrals.id,
          kind: growthReferrals.kind,
          status: growthReferrals.status,
          createdAt: growthReferrals.createdAt,
          updatedAt: growthReferrals.updatedAt,
        })
        .from(growthReferrals)
        .where(eq(growthReferrals.codeId, code.id))
        .orderBy(desc(growthReferrals.createdAt))
        .limit(200);
    },

    /**
     * G1: the claimer uses a code: a person for themselves, or a member for their organisation.
     * Refusals are named; the same claim again answers the referral already made.
     */
    async claim(
      input: string,
      claimer: { kind: ReferralKind; userId: string; orgId: string | null; memberOf: string[] },
      actor: GrowthActor,
    ): Promise<Referral> {
      const value = input.trim().toUpperCase();
      const [code] = await db
        .select()
        .from(growthReferralCodes)
        .where(eq(growthReferralCodes.code, value));
      if (!code) throw refused('REFERRAL_UNKNOWN', 404, 'We do not know that referral code.');
      const subject = claimer.orgId ?? claimer.userId;
      const known = await deps.subjects(
        code.ownerOrgId && claimer.orgId ? [subject, code.ownerOrgId] : [subject],
      );
      const facts = known.get(subject);
      if (!facts) throw refused('REFERRAL_UNKNOWN', 404, 'We do not know that account.');
      // The organisation's kind as Identity holds it, not as the session says (G1).
      if (claimer.orgId && facts.orgKind !== ORG_KINDS[claimer.kind]) {
        throw refused('REFERRAL_WRONG_KIND', 409, REFUSALS.REFERRAL_WRONG_KIND!);
      }
      const theirs = new Set(facts.memberIds ?? []);
      const ours = [
        code.ownerUserId,
        ...((code.ownerOrgId && known.get(code.ownerOrgId)?.memberIds) || []),
      ];
      const [already] = await db
        .select()
        .from(growthReferrals)
        .where(
          claimer.orgId
            ? eq(growthReferrals.referredOrgId, claimer.orgId)
            : and(
                eq(growthReferrals.kind, 'customer'),
                eq(growthReferrals.referredUserId, claimer.userId),
              ),
        );
      if (already && already.codeId === code.id) return already;
      const refusal = referralRefusal({
        code,
        claimer,
        createdAt: facts.createdAt,
        alreadyReferred: already !== undefined,
        sharesMembers: claimer.orgId !== null && ours.some((id) => theirs.has(id)),
        now: clock.now(),
        claimWindowMs: register.at(CLAIM_WINDOW_DAYS) * 86_400_000,
      });
      if (refusal) throw refused(refusal, 409, REFUSALS[refusal]!);
      const made = await db.transaction(async (tx) => {
        const now = clock.now();
        // C3: the terms in force now, read from the register itself (not this instance's copy),
        // are the ones it is rewarded at, whatever changes after. settings_version is left to
        // migration 0101's trigger for this release: the growth_settings version holding these
        // terms, which the previous release's reward reads (ADR-0019).
        const settingRefs = deps.editor
          ? await deps.editor.refsIn(tx, programmeSettings)
          : programmeSettings.map((setting) => register.ref(setting));
        const [row] = await tx
          .insert(growthReferrals)
          .values({
            id: newId('rfl'),
            codeId: code.id,
            kind: code.ownerKind,
            referrerUserId: code.ownerUserId,
            referrerOrgId: code.ownerOrgId,
            referredUserId: claimer.userId,
            referredOrgId: claimer.orgId,
            status: 'attributed',
            settingRefs,
            version: 1,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (!row) return undefined;
        await audit(
          tx,
          actor,
          'growth.referral.attributed',
          { type: 'referral', id: row.id },
          {
            kind: row.kind,
            codeId: code.id,
          },
        );
        return row;
      });
      if (made) return made;
      // Another request made it first: the same code answers the same referral (§4).
      const [raced] = await db
        .select()
        .from(growthReferrals)
        .where(
          claimer.orgId
            ? eq(growthReferrals.referredOrgId, claimer.orgId)
            : and(
                eq(growthReferrals.kind, 'customer'),
                eq(growthReferrals.referredUserId, claimer.userId),
              ),
        );
      if (raced?.codeId === code.id) return raced;
      throw refused('REFERRAL_TAKEN', 409, REFUSALS.REFERRAL_TAKEN!);
    },

    /**
     * G2 and trade points, in Commerce's transaction: a released seller order earns its buyer
     * business points on what it paid for and kept (G5: returns and claims come before the
     * release), and qualifies the buyer's referral once it is big enough.
     */
    onOrderReleased: (tx: Tx, order: ReleasedOrder) =>
      guarded(tx, 'order released', (sp) => orderReleased(sp, order)),

    /** G2 for a vendor: its first milestone or quick job paid out, in Projects' transaction. */
    onJobReleased: (tx: Tx, job: { vendorOrgId: string; ref: string }) =>
      guarded(tx, 'job released', (sp) => jobReleased(sp, job)),

    /** A trade account's points: balance, the next lot to expire, the latest movements. */
    async points(orgId: string) {
      const [account] = await db
        .select()
        .from(growthPointAccounts)
        .where(eq(growthPointAccounts.orgId, orgId));
      const movements = await db
        .select()
        .from(growthPoints)
        .where(eq(growthPoints.orgId, orgId))
        .orderBy(desc(growthPoints.createdAt), desc(growthPoints.id));
      return {
        balance: account?.balance ?? 0,
        nextExpiry: nextExpiry(movements, clock.now()),
        movements: movements.slice(0, 100),
        settings: settings(),
      };
    },

    /** G4: points become an owned coupon for the member redeeming them. */
    async redeem(orgId: string, points: number, actor: GrowthActor) {
      const s = settings();
      if (!Number.isInteger(points) || points < s.minRedeemPoints) {
        throw refused('POINTS_TOO_FEW', 422, `Redeem at least ${s.minRedeemPoints} points.`);
      }
      const { amountPaise, minGoodsPaise } = redemptionCoupon(
        points,
        s,
        BigInt(register.at(POINTS_MULTIPLE)),
      );
      return db.transaction(async (tx) => {
        const [account] = await tx
          .select()
          .from(growthPointAccounts)
          .where(eq(growthPointAccounts.orgId, orgId))
          .for('update');
        if (!account || account.balance < points) {
          throw refused('POINTS_SHORT', 409, `Only ${account?.balance ?? 0} points are available.`);
        }
        const coupon = await coupons.issueOwned(tx, {
          name: `Trade points (${points})`,
          ownerRef: actor.userId,
          amountPaise,
          minGoodsPaise,
          days: register.at(COUPON_VALID_DAYS),
          reason: `points of ${orgId}`,
        });
        await move(tx, orgId, -points, 'redeemed', coupon.id);
        await audit(
          tx,
          actor,
          'growth.points.redeemed',
          { type: 'org', id: orgId },
          {
            points,
            couponId: coupon.id,
          },
        );
        return { ...coupon, points, amountPaise, minGoodsPaise };
      });
    },

    /** Ops' review list (§4), newest first. */
    list: (status?: ReferralStatus) =>
      db
        .select()
        .from(growthReferrals)
        .where(status ? eq(growthReferrals.status, status) : undefined)
        .orderBy(desc(growthReferrals.createdAt))
        .limit(200),

    /** Ops refuse a referral that has not been rewarded. */
    async void(id: string, reason: string, actor: GrowthActor) {
      return db.transaction(async (tx) => {
        const row = await lockReferral(tx, id);
        if (row.status === 'rewarded' || row.status === 'void') {
          throw refused('INVALID_TRANSITION', 409, `A ${row.status} referral cannot be voided.`);
        }
        return patchReferral(
          tx,
          row,
          { status: 'void', voidReason: reason },
          actor,
          'growth.referral.voided',
        );
      });
    },

    /** Ops let a flagged, qualified referral through. */
    async approve(id: string, actor: GrowthActor) {
      return db.transaction(async (tx) => {
        const row = await lockReferral(tx, id);
        if (row.status !== 'qualified') {
          throw refused('INVALID_TRANSITION', 409, `A ${row.status} referral cannot be rewarded.`);
        }
        return reward(tx, row, actor);
      });
    },

    /**
     * Expires due points, oldest first (G3), and gives back points whose coupon went unused or
     * came back with a refund (G4). Safe to repeat: each movement is computed from the others
     * under the account's lock.
     */
    async sweep(): Promise<number> {
      const now = clock.now();
      let moved = 0;
      // Only accounts with points still due: lots past their date less what was used (G3).
      const due = await db
        .select({ orgId: growthPoints.orgId })
        .from(growthPoints)
        .groupBy(growthPoints.orgId)
        .having(
          sql`sum(case when ${growthPoints.delta} > 0 and ${growthPoints.expiresAt} <= ${now} then ${growthPoints.delta} else 0 end)
            + sum(case when ${growthPoints.delta} < 0 then ${growthPoints.delta} else 0 end)
            + sum(case when ${growthPoints.reason} = 'restored' then ${growthPoints.delta} else 0 end) > 0`,
        )
        .limit(SWEEP_BATCH);
      for (const { orgId } of due) {
        moved += await db.transaction(async (tx) => {
          await tx
            .select()
            .from(growthPointAccounts)
            .where(eq(growthPointAccounts.orgId, orgId))
            .for('update');
          const movements = await tx
            .select()
            .from(growthPoints)
            .where(eq(growthPoints.orgId, orgId));
          const expiring = pointsToExpire(movements, now);
          if (expiring <= 0) return 0;
          return (await move(tx, orgId, -expiring, 'expired', `expiry:${now.toISOString()}`))
            ? 1
            : 0;
        });
      }
      // Redemptions still watched, oldest first, a page at a time; one restored in full is done.
      const since = new Date(now.getTime() - RESTORE_WATCH_MS);
      for (let after = ''; ;) {
        const page = await db
          .select()
          .from(growthPoints)
          .where(
            and(
              eq(growthPoints.reason, 'redeemed'),
              gte(growthPoints.createdAt, since),
              gt(growthPoints.id, after),
              sql`not exists (select 1 from ${growthPoints} r where r.org_id = ${growthPoints.orgId}
                and r.reason = 'restored' and r.ref = ${growthPoints.ref} || ':' || (-${growthPoints.delta})::text)`,
            ),
          )
          .orderBy(asc(growthPoints.id))
          .limit(SWEEP_BATCH);
        if (page.length === 0) break;
        const states = await coupons.ownedState(page.map((r) => r.ref));
        for (const r of page) {
          if ((await restoreFor(r.orgId, r.ref, -r.delta, states.get(r.ref))) > 0) moved += 1;
        }
        after = page[page.length - 1]!.id;
        if (page.length < SWEEP_BATCH) break;
      }
      return moved;
    },
  };
}

export type Growth = ReturnType<typeof createGrowth>;
