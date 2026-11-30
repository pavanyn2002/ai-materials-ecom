// Promotions (docs/design/promotions.md): Ops write and run them; Commerce asks what a cart gets
// and, at checkout, reserves each applied amount under the promotion's row lock (P4), confirms it
// when the checkout is paid, releases it when it lapses, and gives back what refunds return (P5).
import { randomInt } from 'node:crypto';
import { brand } from '@brand/config';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import {
  checkSellerTerms,
  evaluateSellers,
  isSellerCodeSpace,
  MAX_SELLER_COUPONS,
  NO_SELLER_DISCOUNTS,
  type SellerEvaluation,
  type SellerPromoLine,
  type SellerPromotionTerms,
} from './seller-promotion-rules';
import {
  checkTerms,
  evaluate,
  rewardCode,
  type Evaluation,
  type PromoLine,
  type PromotionLimits,
  type PromotionTerms,
} from './promotion-rules';
import {
  pricingPromotions,
  pricingRedemptions,
  type Promotion,
  type Redemption,
} from './promotion-schema';
import { approvalStamp, defineApprovalProcess, type ApprovalGate } from '../customise';
import {
  CHECKOUT_TRANSFER_WINDOW_MAX_HOURS,
  PAYMENT_WINDOW,
  shippedSettings,
  type SettingsReader,
} from '../settings';
import { PROMOTION_MAX_BENEFIT, PROMOTION_MAX_EMI_TENURES, PROMOTION_MIN_PAY } from './settings';

export interface PromotionActor {
  userId: string;
  requestId?: string | undefined;
}

/** A promotion as Ops write it (promotions.md §6). */
export interface PromotionInput {
  name: string;
  kind: PromotionTerms['kind'];
  code: string | null;
  benefit: PromotionTerms['benefit'];
  minGoodsPaise: bigint;
  scope: { categories?: string[]; brands?: string[]; offers?: string[] };
  startsAt: Date;
  endsAt: Date;
  budgetPaise: bigint;
  perCustomer: number;
  totalUses: number | null;
  ownerRef: string | null;
}

export interface PromotionView extends Promotion {
  uses: number;
}

/** An owned coupon's use (growth.md G4). */
export interface OwnedCouponState {
  /** Running and within its dates: it can still be used. */
  live: boolean;
  /** A checkout not yet paid or lapsed holds it. */
  reserved: boolean;
  /** Its face value (its budget). */
  amountPaise: bigint;
  /** What paid checkouts took off with it, and what refunds gave back of that. */
  usedPaise: bigint;
  returnedPaise: bigint;
}

/**
 * A redemption still reserved this long after its checkout began never committed: released. It
 * outlives the longest time to pay the register allows (checkout.payment.window_minutes, at most
 * a day; a checkout paid by bank transfer, at most 72 hours: material-bank-transfer.md T3) by an
 * hour, so a checkout still payable never loses its reservation, whatever window was in force
 * when it began; a payment later than that is refunded. Code, from the windows' bounds: a value
 * read now would release reservations made under a longer window.
 */
const RESERVATION_TTL_MS =
  Math.max(PAYMENT_WINDOW.type.max * 60_000, CHECKOUT_TRANSFER_WINDOW_MAX_HOURS * 3_600_000) +
  3_600_000;
const SWEEP_BATCH = 100;
const STATUS_MOVES = {
  activate: { from: ['draft'], to: 'active' },
  pause: { from: ['active'], to: 'paused' },
  resume: { from: ['paused'], to: 'active' },
  end: { from: ['draft', 'active', 'paused'], to: 'ended' },
} as const;
export type PromotionMove = keyof typeof STATUS_MOVES;

/** P7: what a running promotion may still change (the end only later, the budget only up). */
const OPEN_WHILE_RUNNING = new Set<string>(['name', 'endsAt', 'budgetPaise']);
/** A value as canonical JSON: bigints as strings, objects' keys sorted (jsonb reorders them). */
const wireJson = (value: unknown) =>
  JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === 'bigint') return v.toString();
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
      );
    }
    return v;
  });
const same = (a: unknown, b: unknown) => wireJson(a) === wireJson(b);

const isUniqueViolation = (error: unknown): boolean =>
  (error as { cause?: { code?: string } }).cause?.code === '23505' ||
  (error as { code?: string }).code === '23505';

export const termsOf = (row: Promotion): PromotionTerms => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  code: row.code,
  benefit:
    row.benefitKind === 'percent'
      ? { kind: 'percent', bps: row.benefitBps!, capPaise: row.capPaise }
      : row.benefitKind === 'subvention'
        ? { kind: 'subvention', tenures: row.emiTenures ?? [] }
        : { kind: 'amount', paise: row.benefitPaise! },
  minGoodsPaise: row.minGoodsPaise,
  scope: row.scope,
  startsAt: row.startsAt,
  endsAt: row.endsAt,
  status: row.status,
  ownerRef: row.ownerRef,
});

/**
 * Whose promotions a call works on (seller-promotions.md S6): Ops' are {Brand}'s; a seller's only
 * its own. Another owner's promotion looks absent.
 */
export type PromotionOwner = { funder: 'brand' } | { funder: 'seller'; sellerOrgId: string };
const BRAND: PromotionOwner = { funder: 'brand' };

/**
 * {Brand}'s promotion going live (adaptability.md §6.2): Ops activate it, as today; a policy may
 * add approvers by its budget. Sellers' own promotions are theirs (S8) and never gated.
 */
export const PROMOTION_ACTIVATE = defineApprovalProcess({
  process: 'pricing.promotion.activate',
  label: 'Promotion going live',
  help: `${brand.names.product}’s promotion going live, or its running budget raised; the budget is the amount.`,
  subjectType: 'pricing_promotion',
  transition: 'draft → active; a running budget raised',
  codedApprover: 'promotions:manage',
  floors: ['The deepest percentage in force and the promotion’s own terms are checked first.'],
  facts: ['amount'],
});
const owns = (owner: PromotionOwner, row: Promotion) =>
  owner.funder === 'brand'
    ? row.funder === 'brand'
    : row.funder === 'seller' && row.sellerOrgId === owner.sellerOrgId;
const ownerColumns = (owner: PromotionOwner) =>
  owner.funder === 'brand'
    ? { funder: 'brand' as const, sellerOrgId: null }
    : { funder: 'seller' as const, sellerOrgId: owner.sellerOrgId };

/** A promotion's own terms as Ops would send them again (a running change carried out, §6.2). */
const inputOf = (row: Promotion): PromotionInput => ({
  name: row.name,
  kind: row.kind,
  code: row.code,
  benefit: termsOf(row).benefit,
  minGoodsPaise: row.minGoodsPaise,
  scope: row.scope,
  startsAt: row.startsAt,
  endsAt: row.endsAt,
  budgetPaise: row.budgetPaise,
  perCustomer: row.perCustomer,
  totalUses: row.totalUses,
  ownerRef: row.ownerRef,
});

/** What a running promotion may change (P7), as an approval of a raise keeps it (§6.2). */
export interface RunningChange {
  name: string;
  endsAt: Date;
  budgetPaise: bigint;
}

const columnsOf = (input: PromotionInput) => ({
  name: input.name,
  kind: input.kind,
  code: input.code === null ? null : input.code.trim().toUpperCase(),
  benefitKind: input.benefit.kind,
  benefitBps: input.benefit.kind === 'percent' ? input.benefit.bps : null,
  benefitPaise: input.benefit.kind === 'amount' ? input.benefit.paise : null,
  capPaise: input.benefit.kind === 'percent' ? input.benefit.capPaise : null,
  emiTenures: input.benefit.kind === 'subvention' ? [...input.benefit.tenures] : null,
  minGoodsPaise: input.minGoodsPaise,
  scope: input.scope,
  startsAt: input.startsAt,
  endsAt: input.endsAt,
  budgetPaise: input.budgetPaise,
  perCustomer: input.perCustomer,
  totalUses: input.totalUses,
  ownerRef: input.ownerRef,
});

export function createPromotions({
  db,
  clock,
  settings = shippedSettings,
  approvals,
}: {
  db: Db;
  clock: Clock;
  /** The register (S3): the deepest percentage and the least an order pays. */
  settings?: SettingsReader | undefined;
  /** Approval policies (adaptability.md §6.2): more approvers before {Brand}'s goes live. */
  approvals?: ApprovalGate | undefined;
}) {
  const audit = (
    tx: Tx,
    actor: PromotionActor,
    action: string,
    id: string,
    before: unknown,
    after: unknown,
  ) =>
    writeAudit(
      tx,
      {
        actor: { type: 'user', id: actor.userId },
        action,
        aggregate: { type: 'promotion', id },
        // jsonb takes no bigints: amounts are kept as strings, as on the wire.
        before: JSON.parse(wireJson(before ?? null)) as unknown,
        after: JSON.parse(wireJson(after ?? null)) as unknown,
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );

  async function lock(tx: Tx, id: string, owner?: PromotionOwner): Promise<Promotion> {
    const [row] = await tx
      .select()
      .from(pricingPromotions)
      .where(eq(pricingPromotions.id, id))
      .for('update');
    if (!row || (owner && !owns(owner, row))) {
      throw new AppError('NOT_FOUND', 404, 'No such promotion.');
    }
    return row;
  }

  /** S1: a seller's terms are checked as {Brand}'s are, and as a seller's. */
  const check = (terms: Omit<PromotionTerms, 'id' | 'status'>, owner: PromotionOwner) => {
    if (owner.funder === 'seller') {
      return checkSellerTerms(terms, owner.sellerOrgId, settings.at(PROMOTION_MAX_BENEFIT));
    }
    // S8: a code starting with a digit is in the sellers' space; {Brand}'s start with a letter.
    if (terms.code !== null && isSellerCodeSpace(terms.code.trim())) {
      throw new AppError(
        'PROMOTION_INVALID',
        422,
        `A ${brand.names.product} coupon code starts with a letter; codes starting with a digit are sellers’.`,
      );
    }
    return checkTerms(
      terms,
      settings.at(PROMOTION_MAX_BENEFIT),
      settings.at(PROMOTION_MAX_EMI_TENURES),
    );
  };

  /** S8: a seller keeps at most MAX_SELLER_COUPONS coupons not ended, counted under a lock. */
  async function assertCouponRoom(
    tx: Tx,
    owner: PromotionOwner,
    kind: PromotionTerms['kind'],
    except?: string,
  ) {
    if (owner.funder !== 'seller' || kind !== 'coupon') return;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`promotions:${owner.sellerOrgId}`}))`,
    );
    const [held] = await tx
      .select({ n: count() })
      .from(pricingPromotions)
      .where(
        and(
          eq(pricingPromotions.funder, 'seller'),
          eq(pricingPromotions.sellerOrgId, owner.sellerOrgId),
          eq(pricingPromotions.kind, 'coupon'),
          sql`${pricingPromotions.status} <> 'ended'`,
          except ? sql`${pricingPromotions.id} <> ${except}` : undefined,
        ),
      );
    if ((held?.n ?? 0) >= MAX_SELLER_COUPONS) {
      throw new AppError(
        'PROMOTION_LIMIT',
        409,
        `Keep at most ${MAX_SELLER_COUPONS} coupons not ended; end one first.`,
      );
    }
  }

  /** S8: a code taken, said without naming who holds it. */
  const codeTaken = () =>
    new AppError('COUPON_CODE_TAKEN', 409, 'That code cannot be used; choose another.');

  /** A customer's uses of each promotion (its own uses are counted on its row). */
  const usesOf = async (exec: Db | Tx, ids: readonly string[], customerId: string) => {
    if (ids.length === 0) return new Map<string, number>();
    const rows = await exec
      .select({ id: pricingRedemptions.promotionId, uses: count() })
      .from(pricingRedemptions)
      .where(
        and(
          inArray(pricingRedemptions.promotionId, [...ids]),
          inArray(pricingRedemptions.status, ['reserved', 'confirmed']),
          eq(pricingRedemptions.customerId, customerId),
        ),
      )
      .groupBy(pricingRedemptions.promotionId);
    return new Map(rows.map((r) => [r.id, r.uses]));
  };

  const limitsOf = (row: Promotion): PromotionLimits => ({
    perCustomer: row.perCustomer,
    totalUses: row.totalUses,
    usesSoFar: row.uses,
    budgetPaise: row.budgetPaise,
    committedPaise: row.reservedPaise + row.spentPaise,
  });

  /**
   * Moves a checkout's reserved redemptions and their money on their promotions, row-locked. A
   * payment applied after the sweep let its reservation go (consumer lag past 73 hours) still
   * counts as spend when the budget and uses take it; otherwise it is audited for Finance.
   */
  async function settle(tx: Tx, checkoutId: string, to: 'confirmed' | 'released'): Promise<number> {
    const rows = await tx
      .select()
      .from(pricingRedemptions)
      .where(
        and(
          eq(pricingRedemptions.checkoutId, checkoutId),
          inArray(
            pricingRedemptions.status,
            to === 'confirmed' ? ['reserved', 'released'] : ['reserved'],
          ),
        ),
      )
      .orderBy(asc(pricingRedemptions.promotionId))
      .for('update');
    let moved = 0;
    for (const r of rows) {
      const p = await lock(tx, r.promotionId);
      const late = r.status === 'released';
      if (
        late &&
        (p.reservedPaise + p.spentPaise + r.amountPaise > p.budgetPaise ||
          (p.totalUses !== null && p.uses >= p.totalUses))
      ) {
        await writeAudit(
          tx,
          {
            actor: { type: 'system' },
            action: 'pricing.promotion.late_payment_over_budget',
            aggregate: { type: 'promotion', id: p.id },
            after: { checkoutId, amountPaise: r.amountPaise.toString() },
          },
          clock,
        );
        continue;
      }
      await tx
        .update(pricingPromotions)
        .set({
          reservedPaise: late ? p.reservedPaise : p.reservedPaise - r.amountPaise,
          ...(to === 'confirmed' ? { spentPaise: p.spentPaise + r.amountPaise } : {}),
          uses: to === 'released' ? p.uses - 1 : late ? p.uses + 1 : p.uses,
          updatedAt: clock.now(),
        })
        .where(eq(pricingPromotions.id, p.id));
      await tx
        .update(pricingRedemptions)
        .set({ status: to, updatedAt: clock.now() })
        .where(eq(pricingRedemptions.id, r.id));
      moved += 1;
    }
    return moved;
  }

  /** M4: a reward coupon is Growth's; Ops may only end it (its points then come back). */
  const assertOps = (row: Promotion, change: string) => {
    if (row.createdBy === 'system' && change !== 'end') {
      throw new AppError(
        'PROMOTION_SYSTEM',
        409,
        'A reward coupon is made by the referral and points programme; it can only be ended.',
      );
    }
  };

  return {
    termsOf,

    /** Ops' list: every promotion with its uses, newest first. */
    /** Ops' promotions, or with `owned` the reward coupons made for one customer each. */
    async list(filter: { owned?: boolean } = {}): Promise<PromotionView[]> {
      return db
        .select()
        .from(pricingPromotions)
        .where(
          and(
            eq(pricingPromotions.funder, 'brand'),
            filter.owned
              ? isNotNull(pricingPromotions.ownerRef)
              : isNull(pricingPromotions.ownerRef),
          ),
        )
        .orderBy(desc(pricingPromotions.createdAt))
        .limit(500);
    },

    async get(id: string, owner: PromotionOwner = BRAND): Promise<PromotionView> {
      const [row] = await db.select().from(pricingPromotions).where(eq(pricingPromotions.id, id));
      if (!row || !owns(owner, row)) throw new AppError('NOT_FOUND', 404, 'No such promotion.');
      return row;
    },

    /** S6: a seller's own promotions, newest first. */
    listOfSeller: (sellerOrgId: string): Promise<PromotionView[]> =>
      db
        .select()
        .from(pricingPromotions)
        .where(
          and(
            eq(pricingPromotions.funder, 'seller'),
            eq(pricingPromotions.sellerOrgId, sellerOrgId),
          ),
        )
        .orderBy(desc(pricingPromotions.createdAt))
        .limit(500),

    /** A draft, checked; a coupon's code must be free among promotions not ended. */
    async create(
      input: PromotionInput,
      actor: PromotionActor,
      owner: PromotionOwner = BRAND,
    ): Promise<Promotion> {
      check(input, owner);
      const now = clock.now();
      try {
        return await db.transaction(async (tx) => {
          await assertCouponRoom(tx, owner, input.kind);
          const [row] = await tx
            .insert(pricingPromotions)
            .values({
              id: newId('prm'),
              ...columnsOf(input),
              ...ownerColumns(owner),
              status: 'draft',
              version: 1,
              createdBy: actor.userId,
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          await audit(tx, actor, 'pricing.promotion.created', row!.id, null, {
            ...columnsOf(input),
            ...ownerColumns(owner),
          });
          return row!;
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw codeTaken();
        }
        throw error;
      }
    },

    /**
     * P7: a draft changes freely; a running promotion only extends its end, raises its budget or
     * renames, so what customers were promised holds.
     */
    async update(
      id: string,
      input: PromotionInput,
      version: number,
      actor: PromotionActor,
      owner: PromotionOwner = BRAND,
    ): Promise<Promotion> {
      check(input, owner);
      try {
        return await db.transaction(async (tx) => {
          const row = await lock(tx, id, owner);
          assertOps(row, 'update');
          if (row.kind !== 'coupon') await assertCouponRoom(tx, owner, input.kind, id);
          if (row.version !== version) {
            throw new AppError('STALE', 409, 'This promotion changed since you opened it.');
          }
          if (row.status === 'ended') {
            throw new AppError('PROMOTION_ENDED', 409, 'An ended promotion does not change.');
          }
          const next = columnsOf(input);
          if (row.status !== 'draft') {
            const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
              (k) => !OPEN_WHILE_RUNNING.has(k) && !same(next[k], row[k]),
            );
            if (
              changed.length > 0 ||
              next.endsAt.getTime() < row.endsAt.getTime() ||
              next.budgetPaise < row.budgetPaise
            ) {
              throw new AppError(
                'PROMOTION_FROZEN',
                409,
                'A running promotion only extends its end, raises its budget or changes its name.',
              );
            }
          }
          const raised = row.status !== 'draft' && next.budgetPaise > row.budgetPaise;
          if (owner.funder === 'brand' && raised) {
            // §6.2: a running budget raised is asked as its going live was, so a small budget
            // activated in an auto-approved band is no way round a larger band's approvers.
            const change: RunningChange = {
              name: next.name,
              endsAt: next.endsAt,
              budgetPaise: next.budgetPaise,
            };
            await approvals?.gate(tx, {
              process: PROMOTION_ACTIVATE,
              subjectId: row.id,
              stamp: approvalStamp(PROMOTION_ACTIVATE.process, row.id, row.version, change),
              payload: {
                promotionId: row.id,
                version: row.version,
                running: {
                  name: change.name,
                  endsAt: change.endsAt.toISOString(),
                  budgetPaise: change.budgetPaise.toString(),
                },
              },
              facts: { amountPaise: next.budgetPaise },
              requestedBy: actor.userId,
              requestId: actor.requestId,
            });
          }
          const [updated] = await tx
            .update(pricingPromotions)
            .set({ ...next, version: row.version + 1, updatedAt: clock.now() })
            .where(eq(pricingPromotions.id, id))
            .returning();
          await audit(tx, actor, 'pricing.promotion.updated', id, { version: row.version }, next);
          return updated!;
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw codeTaken();
        }
        throw error;
      }
    },

    /**
     * A running {Brand} promotion's change its approvers said yes to (adaptability.md §6.2), made
     * as Ops' update: its own terms with the name, end and budget asked for.
     */
    async updateRunning(
      id: string,
      change: RunningChange,
      version: number,
      actor: PromotionActor,
    ): Promise<Promotion> {
      return this.update(id, { ...inputOf(await this.get(id)), ...change }, version, actor);
    },

    async move(
      id: string,
      move: PromotionMove,
      version: number,
      actor: PromotionActor,
      owner: PromotionOwner = BRAND,
    ): Promise<Promotion> {
      return db.transaction(async (tx) => {
        const row = await lock(tx, id, owner);
        assertOps(row, move);
        if (row.version !== version) {
          throw new AppError('STALE', 409, 'This promotion changed since you opened it.');
        }
        const { from, to } = STATUS_MOVES[move];
        if (!(from as readonly string[]).includes(row.status)) {
          throw new AppError(
            'INVALID_TRANSITION',
            409,
            `A ${row.status} promotion cannot ${move}.`,
          );
        }
        // A draft goes live under the deepest percentage in force now, which may have been lowered
        // since it was saved; a paused one resumes with the terms it already ran on (P7).
        if (move === 'activate') check(termsOf(row), owner);
        if (move === 'activate' && owner.funder === 'brand') {
          // §6.2: a policy may want more approvers after Ops' own decision.
          await approvals?.gate(tx, {
            process: PROMOTION_ACTIVATE,
            subjectId: row.id,
            stamp: approvalStamp(PROMOTION_ACTIVATE.process, row.id, row.version),
            payload: { promotionId: row.id, version: row.version },
            facts: { amountPaise: row.budgetPaise },
            requestedBy: actor.userId,
            requestId: actor.requestId,
          });
        }
        const [updated] = await tx
          .update(pricingPromotions)
          .set({ status: to, version: row.version + 1, updatedAt: clock.now() })
          .where(eq(pricingPromotions.id, id))
          .returning();
        await audit(
          tx,
          actor,
          `pricing.promotion.${move}`,
          id,
          { status: row.status },
          { status: to },
        );
        return updated!;
      });
    },

    /**
     * S8: Ops end a seller's promotion (a squatted code, a misleading offer), with the reason in
     * the audit. Ending is all Ops do to a seller's; everything else is the seller's own.
     */
    async endForSeller(id: string, reason: string, actor: PromotionActor): Promise<Promotion> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(pricingPromotions)
          .where(eq(pricingPromotions.id, id))
          .for('update');
        if (!row || row.funder !== 'seller') {
          throw new AppError('NOT_FOUND', 404, 'No such seller promotion.');
        }
        if (row.status === 'ended') {
          throw new AppError('INVALID_TRANSITION', 409, 'This promotion has ended already.');
        }
        const [updated] = await tx
          .update(pricingPromotions)
          .set({ status: 'ended', version: row.version + 1, updatedAt: clock.now() })
          .where(eq(pricingPromotions.id, id))
          .returning();
        await audit(
          tx,
          actor,
          'pricing.promotion.ended_by_ops',
          id,
          { status: row.status, sellerOrgId: row.sellerOrgId },
          { status: 'ended', reason },
        );
        return updated!;
      });
    },

    /**
     * The plan lengths live no-cost EMI promotions cover now (financing.md §5): what product
     * pages mark as no-cost, indicatively (a cart's scope, budget and limits decide).
     */
    async noCostTenures(): Promise<number[]> {
      const now = clock.now();
      const rows = await db
        .select({ tenures: pricingPromotions.emiTenures })
        .from(pricingPromotions)
        .where(
          and(
            eq(pricingPromotions.kind, 'no_cost_emi'),
            eq(pricingPromotions.status, 'active'),
            lte(pricingPromotions.startsAt, now),
            gt(pricingPromotions.endsAt, now),
            isNull(pricingPromotions.ownerRef),
            sql`${pricingPromotions.reservedPaise} + ${pricingPromotions.spentPaise} < ${pricingPromotions.budgetPaise}`,
          ),
        );
      return [...new Set(rows.flatMap((r) => r.tenures ?? []))].sort((a, b) => a - b);
    },

    /** What a cart gets now (§4): the live promotions, the coupon typed, the customer's uses. */
    async evaluate(input: {
      customerId: string;
      firstOrder: boolean;
      lines: readonly PromoLine[];
      coupon: string | null;
      /** The EMI plan picked at checkout, for no-cost EMI (financing.md §4). */
      emi?: { tenureMonths: number; annualRateBps: number } | undefined;
    }): Promise<Evaluation> {
      const now = clock.now();
      const code = input.coupon?.trim().toUpperCase() ?? null;
      const rows = await db
        .select()
        .from(pricingPromotions)
        .where(
          // {Brand}'s only: the sellers' discounts were taken off the lines already (S4).
          sql`${pricingPromotions.funder} = 'brand' and ((${pricingPromotions.status} = 'active'
            and ${pricingPromotions.startsAt} <= ${now} and ${pricingPromotions.endsAt} > ${now}
            and ${pricingPromotions.kind} <> 'coupon')
            or (${pricingPromotions.kind} = 'coupon' and ${pricingPromotions.code} = ${code ?? ''}))`,
        )
        // A code freed by an ended coupon may name a new one: the one not ended comes first.
        .orderBy(sql`${pricingPromotions.status} = 'ended'`, desc(pricingPromotions.createdAt));
      const ids = rows.map((r) => r.id);
      const mine = await usesOf(db, ids, input.customerId);
      return evaluate({
        lines: input.lines,
        promotions: rows.map(termsOf),
        limits: new Map(rows.map((r) => [r.id, limitsOf(r)])),
        customer: {
          id: input.customerId,
          firstOrder: input.firstOrder,
          usesOf: (id) => mine.get(id) ?? 0,
        },
        coupon: code,
        at: now,
        minPayPaise: BigInt(settings.at(PROMOTION_MIN_PAY, now)),
        ...(input.emi ? { emi: input.emi } : {}),
      });
    },

    /**
     * seller-promotions.md §4: what the sellers in the cart give now: their live automatic
     * discounts, and the coupon typed when it is a seller's, each on that seller's own lines.
     */
    async evaluateSellers(input: {
      customerId: string;
      lines: readonly SellerPromoLine[];
      coupon: string | null;
    }): Promise<SellerEvaluation> {
      const now = clock.now();
      const code = input.coupon?.trim().toUpperCase() ?? null;
      const sellers = [...new Set(input.lines.map((l) => l.sellerOrgId))];
      if (sellers.length === 0) return { ...NO_SELLER_DISCOUNTS, lineDiscounts: new Map() };
      const found = await db
        .select()
        .from(pricingPromotions)
        .where(
          or(
            and(
              eq(pricingPromotions.funder, 'seller'),
              inArray(pricingPromotions.sellerOrgId, sellers),
              eq(pricingPromotions.kind, 'automatic'),
              eq(pricingPromotions.status, 'active'),
              lte(pricingPromotions.startsAt, now),
              gt(pricingPromotions.endsAt, now),
            ),
            // Coupons of the code, {Brand}'s too: the code is one space (S1).
            and(eq(pricingPromotions.kind, 'coupon'), eq(pricingPromotions.code, code ?? '')),
          ),
        )
        // A code freed by an ended coupon may name a new one: the one not ended comes first.
        .orderBy(sql`${pricingPromotions.status} = 'ended'`, desc(pricingPromotions.createdAt));
      // The code is the seller's only when the coupon it names first is a seller's; a running
      // {Brand} coupon of a code an ended seller coupon freed is {Brand}'s to evaluate.
      const named = found.find((r) => r.kind === 'coupon');
      const rows = found.filter(
        (r) => r.funder === 'seller' && (r.kind !== 'coupon' || named?.funder === 'seller'),
      );
      const mine = await usesOf(
        db,
        rows.map((r) => r.id),
        input.customerId,
      );
      return evaluateSellers({
        lines: input.lines,
        promotions: rows.map((r): SellerPromotionTerms => ({
          ...termsOf(r),
          sellerOrgId: r.sellerOrgId!,
        })),
        limits: new Map(rows.map((r) => [r.id, limitsOf(r)])),
        customer: { id: input.customerId, firstOrder: false, usesOf: (id) => mine.get(id) ?? 0 },
        coupon: code,
        at: now,
        minPayPaise: BigInt(settings.at(PROMOTION_MIN_PAY, now)),
      });
    },

    /**
     * P4: each applied amount reserved for the checkout under its promotion's row lock, checked
     * again there; any that no longer fits refuses the lot (`PROMOTION_EXHAUSTED`), nothing kept.
     */
    async reserve(
      checkoutId: string,
      customerId: string,
      applied: readonly { promotionId: string; amountPaise: bigint }[],
    ): Promise<void> {
      if (applied.length === 0) return;
      const now = clock.now();
      await db.transaction(async (tx) => {
        for (const a of [...applied].sort((x, y) => x.promotionId.localeCompare(y.promotionId))) {
          const p = await lock(tx, a.promotionId);
          const mine = (await usesOf(tx, [p.id], customerId)).get(p.id) ?? 0;
          const limits = limitsOf(p);
          const live =
            p.status === 'active' &&
            p.startsAt.getTime() <= now.getTime() &&
            now.getTime() < p.endsAt.getTime();
          if (
            !live ||
            mine >= limits.perCustomer ||
            (limits.totalUses !== null && p.uses >= limits.totalUses) ||
            limits.committedPaise + a.amountPaise > limits.budgetPaise
          ) {
            throw new AppError(
              'PROMOTION_EXHAUSTED',
              409,
              `${p.name} is no longer available; the cart shows the price without it.`,
            );
          }
          await tx
            .update(pricingPromotions)
            .set({
              reservedPaise: p.reservedPaise + a.amountPaise,
              uses: p.uses + 1,
              updatedAt: now,
            })
            .where(eq(pricingPromotions.id, p.id));
          await tx.insert(pricingRedemptions).values({
            id: newId('rdm'),
            promotionId: p.id,
            customerId,
            checkoutId,
            amountPaise: a.amountPaise,
            status: 'reserved',
            createdAt: now,
            updatedAt: now,
          });
        }
      });
    },

    /** The coupon codes a checkout used, sellers' and {Brand}'s (its cart lets them go). */
    async codesOf(tx: Tx, checkoutId: string): Promise<string[]> {
      const rows = await tx
        .select({ code: pricingPromotions.code })
        .from(pricingRedemptions)
        .innerJoin(pricingPromotions, eq(pricingPromotions.id, pricingRedemptions.promotionId))
        .where(
          and(
            eq(pricingRedemptions.checkoutId, checkoutId),
            eq(pricingRedemptions.status, 'confirmed'),
            isNotNull(pricingPromotions.code),
          ),
        );
      return rows.flatMap((r) => (r.code ? [r.code] : []));
    },

    /** The checkout is paid: its reservations become spend. */
    confirm: (tx: Tx, checkoutId: string) => settle(tx, checkoutId, 'confirmed'),
    /** The checkout lapsed or never committed: its reservations go back. */
    release: (tx: Tx, checkoutId: string) => settle(tx, checkoutId, 'released'),
    /** Best effort outside a transaction, for a checkout that failed before committing. */
    releaseNow: (checkoutId: string) => db.transaction((tx) => settle(tx, checkoutId, 'released')),

    /** P5: a refund returned this much of a confirmed redemption to {Brand}. */
    async giveBack(tx: Tx, checkoutId: string, promotionId: string, amountPaise: bigint) {
      if (amountPaise <= 0n) return;
      const [r] = await tx
        .select()
        .from(pricingRedemptions)
        .where(
          and(
            eq(pricingRedemptions.checkoutId, checkoutId),
            eq(pricingRedemptions.promotionId, promotionId),
            eq(pricingRedemptions.status, 'confirmed'),
          ),
        )
        .for('update');
      if (!r) return;
      const back =
        amountPaise < r.amountPaise - r.returnedPaise
          ? amountPaise
          : r.amountPaise - r.returnedPaise;
      if (back <= 0n) return;
      const p = await lock(tx, promotionId);
      await tx
        .update(pricingPromotions)
        .set({ spentPaise: p.spentPaise - back, updatedAt: clock.now() })
        .where(eq(pricingPromotions.id, p.id));
      await tx
        .update(pricingRedemptions)
        .set({ returnedPaise: r.returnedPaise + back, updatedAt: clock.now() })
        .where(eq(pricingRedemptions.id, r.id));
    },

    /** Reservations of checkouts that never committed or were never settled, released. */
    async sweep(): Promise<number> {
      const stale = await db
        .select({ checkoutId: pricingRedemptions.checkoutId })
        .from(pricingRedemptions)
        .where(
          and(
            eq(pricingRedemptions.status, 'reserved'),
            lte(pricingRedemptions.createdAt, new Date(clock.now().getTime() - RESERVATION_TTL_MS)),
          ),
        )
        .limit(SWEEP_BATCH);
      let released = 0;
      for (const { checkoutId } of stale) {
        released += await db.transaction((tx) => settle(tx, checkoutId, 'released'));
      }
      return released;
    },

    /**
     * A reward (growth.md G4): a single-use coupon only `ownerRef` may use, running at once for
     * `days`, `amountPaise` off a cart of at least `minGoodsPaise`; its budget is its amount.
     */
    async issueOwned(
      tx: Tx,
      input: {
        name: string;
        ownerRef: string;
        amountPaise: bigint;
        minGoodsPaise: bigint;
        days: number;
        /** Why it was made (a referral or a points redemption), for the audit. */
        reason: string;
      },
    ): Promise<{ id: string; code: string; endsAt: Date }> {
      if (
        input.amountPaise <= 0n ||
        input.minGoodsPaise < 0n ||
        !Number.isInteger(input.days) ||
        input.days < 1 ||
        input.name.trim().length < 3
      ) {
        throw new AppError('PROMOTION_INVALID', 422, 'A reward coupon needs an amount and days.');
      }
      const now = clock.now();
      const endsAt = new Date(now.getTime() + input.days * 86_400_000);
      const id = newId('prm');
      const code = rewardCode((n) => randomInt(n));
      const values = {
        id,
        name: input.name,
        kind: 'coupon' as const,
        code,
        benefitKind: 'amount' as const,
        benefitBps: null,
        benefitPaise: input.amountPaise,
        capPaise: null,
        minGoodsPaise: input.minGoodsPaise,
        scope: {},
        startsAt: now,
        endsAt,
        budgetPaise: input.amountPaise,
        perCustomer: 1,
        totalUses: 1,
        ownerRef: input.ownerRef,
        status: 'active' as const,
        version: 1,
        createdBy: 'system',
        createdAt: now,
        updatedAt: now,
      };
      await tx.insert(pricingPromotions).values(values);
      await writeAudit(
        tx,
        {
          actor: { type: 'system' },
          action: 'pricing.promotion.issued',
          aggregate: { type: 'promotion', id },
          after: JSON.parse(wireJson({ ...values, reason: input.reason })) as unknown,
        },
        clock,
      );
      return { id, code, endsAt };
    },

    /**
     * Owned coupons as Growth needs them back (growth.md G4): whether each can still be used,
     * whether a checkout holds it, and what its paid use took and returned.
     */
    async ownedState(ids: readonly string[]) {
      if (ids.length === 0) return new Map<string, OwnedCouponState>();
      const now = clock.now();
      const [rows, uses] = await Promise.all([
        db
          .select()
          .from(pricingPromotions)
          .where(inArray(pricingPromotions.id, [...ids])),
        db
          .select()
          .from(pricingRedemptions)
          .where(
            and(
              inArray(pricingRedemptions.promotionId, [...ids]),
              inArray(pricingRedemptions.status, ['reserved', 'confirmed']),
            ),
          ),
      ]);
      return new Map(
        rows.map((p) => {
          const mine = uses.filter((u) => u.promotionId === p.id);
          const confirmed = mine.filter((u) => u.status === 'confirmed');
          return [
            p.id,
            {
              live:
                p.status === 'active' &&
                p.startsAt.getTime() <= now.getTime() &&
                now.getTime() < p.endsAt.getTime(),
              reserved: mine.some((u) => u.status === 'reserved'),
              amountPaise: p.budgetPaise,
              usedPaise: confirmed.reduce((acc, u) => acc + u.amountPaise, 0n),
              returnedPaise: confirmed.reduce((acc, u) => acc + u.returnedPaise, 0n),
            } satisfies OwnedCouponState,
          ];
        }),
      );
    },

    /**
     * A customer's own coupons still to use (referral rewards, points): running, not yet used
     * or held by a checkout. Comms' notice of a reward points here (growth.md §5).
     */
    async ownedBy(ownerRef: string) {
      const now = clock.now();
      return db
        .select()
        .from(pricingPromotions)
        .where(
          and(
            eq(pricingPromotions.ownerRef, ownerRef),
            eq(pricingPromotions.status, 'active'),
            gt(pricingPromotions.endsAt, now),
            sql`(${pricingPromotions.totalUses} is null or ${pricingPromotions.uses} < ${pricingPromotions.totalUses})`,
          ),
        )
        .orderBy(asc(pricingPromotions.endsAt))
        .limit(50);
    },

    /** A checkout's redemptions (the order page's discount lines). */
    redemptionsOf: (checkoutId: string): Promise<Redemption[]> =>
      db
        .select()
        .from(pricingRedemptions)
        .where(
          and(
            eq(pricingRedemptions.checkoutId, checkoutId),
            gt(pricingRedemptions.amountPaise, 0n),
          ),
        )
        .orderBy(asc(pricingRedemptions.promotionId)),
  };
}

export type Promotions = ReturnType<typeof createPromotions>;
