// Scheduled reorders (docs/design/trade-extras.md E3, §3, §7): a saved list of materials that
// comes back on its IST day. From 08:00 IST the day's active reorders are priced again at their
// place (the buy box, their buyer's tier) and the buyer is told; putting one in the cart sets its
// lines as a BOQ does, each refusal reported with the cart's code. Nothing is ever paid for the
// buyer: they pay the checkout as for any cart. Names are the buyer's words, never logged.
import { ReorderDueV1 } from '@platform/contracts';
import { AppError, istDate, istHour, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, count, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { BuyBoxService } from './buy-box';
import type { Cart } from './cart';
import type { CartBuyers } from './cart-buyer';
import type { CheckoutPricing, LineProblem } from './checkout-pricing';
import type { SellerMembers, TradePricing } from './ports';
import {
  assertReorder,
  firstReorderDay,
  nextReorderDay,
  REORDER,
  scheduleOf,
  type ReorderLine,
  type ReorderSchedule,
  type ReorderStatus,
} from './reorder-rules';
import { commerceReorders, type Reorder } from './schema-reorders';
import {
  LINE_QUANTITY,
  LIVE_REORDERS,
  REORDER_EVERY_WEEKS,
  REORDER_HOUR,
  REORDER_LINES,
} from './settings';
import type { Actor, OrderStore } from './store';

export interface ReorderInput {
  name: string;
  /** Its lines; with `fromCart`, the cart's goods lines instead. */
  lines?: readonly ReorderLine[] | undefined;
  fromCart?: boolean | undefined;
  schedule: ReorderSchedule;
  city: string;
  pincode: string | null;
  /** The business it is bought for; the cart's buyer when made from the cart and not given. */
  buyerOrgId?: string | null | undefined;
}

export interface ReorderChange {
  name?: string | undefined;
  lines?: readonly ReorderLine[] | undefined;
  schedule?: ReorderSchedule | undefined;
  city?: string | undefined;
  pincode?: string | null | undefined;
  /** Pause, or take up again. */
  status?: 'active' | 'paused' | undefined;
}

/** A reorder's line priced now (E3): null money and its reason when it cannot be bought. */
export interface PricedReorderLine {
  variantId: string;
  quantity: number;
  offerId: string | null;
  sellerOrgId: string | null;
  sku: string | null;
  title: string | null;
  unitPricePaise: bigint | null;
  tierDiscountBps: number;
  taxablePaise: bigint | null;
  gstPaise: bigint | null;
  totalPaise: bigint | null;
  /** `not_offered` when no seller offers it at the place, else the cart's line problem. */
  problem: LineProblem | 'not_offered' | null;
}

export interface PricedReorder {
  lines: PricedReorderLine[];
  /** The lines that can be bought, with GST. */
  taxablePaise: bigint;
  gstPaise: bigint;
  goodsPaise: bigint;
  available: number;
  unavailable: number;
}

const BATCH = 50;
const notFound = () => new AppError('NOT_FOUND', 404, 'No such reorder.');
const lockKey = (customerId: string) =>
  sql`select pg_advisory_xact_lock(hashtext(${`commerce.reorders:${customerId}`}))`;

export function createReorders(deps: {
  db: Db;
  clock: Clock;
  store: OrderStore;
  cart: Cart;
  buyers: CartBuyers;
  trade: TradePricing;
  pricing: CheckoutPricing;
  buyBox: BuyBoxService;
  /** Identity's members of organisations: a business's reorder is offered only to one (T1). */
  sellerMembers?: SellerMembers | undefined;
  settings: SettingsReader;
}) {
  const { db, clock, store, cart, buyers, trade, pricing, buyBox, settings } = deps;
  /** E3's limits in force now. */
  const reorderLimits = () => ({
    maxLines: settings.at(REORDER_LINES),
    maxQuantity: settings.at(LINE_QUANTITY),
    maxEveryWeeks: settings.at(REORDER_EVERY_WEEKS),
  });

  async function ofCustomer(customerId: string, id: string, exec: Db | Tx = db) {
    const [row] = await exec.select().from(commerceReorders).where(eq(commerceReorders.id, id));
    if (!row || row.customerId !== customerId) throw notFound();
    return row;
  }

  async function lock(tx: Tx, customerId: string, id: string) {
    const [row] = await tx
      .select()
      .from(commerceReorders)
      .where(eq(commerceReorders.id, id))
      .for('update');
    if (!row || row.customerId !== customerId) throw notFound();
    return row;
  }

  /** T1: a business to buy for is one the customer belongs to and Network has verified. */
  async function assertBuyer(orgId: string | null, memberOrgIds: readonly string[]) {
    if (orgId === null) return;
    const [buyer] = memberOrgIds.includes(orgId) ? await trade.buyers([orgId]) : [];
    if (!buyer) {
      throw new AppError(
        'NOT_A_MEMBER',
        403,
        'You can buy only for a verified business you belong to.',
      );
    }
  }

  /** T1: a business's reorder is priced only for a customer who still belongs to it. */
  function assertMember(row: Reorder, memberOrgIds: readonly string[]) {
    if (row.buyerOrgId && !memberOrgIds.includes(row.buyerOrgId)) {
      throw new AppError('NOT_A_MEMBER', 403, 'You can buy only for a business you belong to.');
    }
  }

  /** E3: the lines priced now at the reorder's place, for its business (T4), line by line. */
  async function priced(row: Reorder): Promise<PricedReorder> {
    const [buyer] = row.buyerOrgId ? await trade.buyers([row.buyerOrgId]) : [];
    const winners = await Promise.all(
      row.lines.map(async (line) => {
        const box = await buyBox.forVariant({ ...line, city: row.city, pincode: row.pincode });
        return box.winner ? { ...line, offerId: box.winner.offerId } : null;
      }),
    );
    const wanted = winners.filter((w): w is NonNullable<typeof w> => w !== null);
    const first = await pricing.price(buyer ?? null, wanted, null);
    // A line with a problem keeps the rest from pricing together: the others are priced alone.
    const fine = first.lines.filter((l) => l.problems.length === 0);
    const sum = first.priced ? first : await pricing.price(buyer ?? null, fine, null);
    const pricedLine = new Map(
      (sum.priced?.orders ?? []).flatMap((o) => o.priced.lines.map((l) => [l.variantId, l])),
    );
    const resolved = new Map(first.lines.map((l) => [l.variantId, l]));
    const lines = row.lines.map((line): PricedReorderLine => {
      const r = resolved.get(line.variantId);
      const p = pricedLine.get(line.variantId);
      return {
        variantId: line.variantId,
        quantity: line.quantity,
        offerId: r?.offerId ?? null,
        sellerOrgId: r?.offer?.sellerOrgId ?? null,
        sku: r?.variant?.sku ?? null,
        title: r?.variant?.title ?? null,
        unitPricePaise: r?.offer?.pricePaise ?? null,
        tierDiscountBps: r?.tierDiscountBps ?? 0,
        taxablePaise: p ? BigInt(p.taxablePaise) : null,
        gstPaise: p ? BigInt(p.gstPaise) : null,
        totalPaise: p ? BigInt(p.totalPaise) : null,
        problem: !r ? 'not_offered' : (r.problems[0] ?? (p ? null : 'not_offered')),
      };
    });
    const total = (pick: (l: PricedReorderLine) => bigint | null) =>
      lines.reduce((acc, l) => acc + (pick(l) ?? 0n), 0n);
    const available = lines.filter((l) => l.problem === null).length;
    return {
      lines,
      taxablePaise: total((l) => l.taxablePaise),
      gstPaise: total((l) => l.gstPaise),
      goodsPaise: total((l) => l.totalPaise),
      available,
      unavailable: lines.length - available,
    };
  }

  /** §2: at most 20 (the setting) live, active or paused, per customer. */
  async function assertRoom(tx: Tx, customerId: string) {
    const [row] = await tx
      .select({ n: count() })
      .from(commerceReorders)
      .where(
        and(
          eq(commerceReorders.customerId, customerId),
          inArray(commerceReorders.status, ['active', 'paused']),
        ),
      );
    const max = settings.at(LIVE_REORDERS);
    if ((row?.n ?? 0) >= max) {
      throw new AppError('REORDER_LIMIT', 409, `You can keep ${max} reorders; end one first.`);
    }
  }

  async function save(
    tx: Tx,
    row: Reorder,
    set: Partial<Reorder>,
    actor: Actor | null,
    action: string,
    after: Record<string, unknown> = {},
  ): Promise<Reorder> {
    if (set.status && set.status !== row.status) REORDER.assert(row.status, set.status);
    const [updated] = await tx
      .update(commerceReorders)
      .set({ ...set, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(commerceReorders.id, row.id))
      .returning();
    await store.audit(tx, actor, action, { type: 'reorder', id: row.id }, after);
    return updated!;
  }

  return {
    ofCustomer,
    assertMember,
    priced,

    list: (customerId: string) =>
      db
        .select()
        .from(commerceReorders)
        .where(eq(commerceReorders.customerId, customerId))
        .orderBy(desc(commerceReorders.createdAt))
        .limit(100),

    /** E3: made from lines or from the cart's goods; at most 20 live (§2). */
    async create(
      customerId: string,
      input: ReorderInput,
      memberOrgIds: readonly string[],
      actor: Actor,
    ): Promise<Reorder> {
      const lines = input.fromCart
        ? (await cart.lines(customerId)).map((l) => ({
            variantId: l.variantId,
            quantity: l.quantity,
          }))
        : [...(input.lines ?? [])];
      if (input.fromCart && lines.length === 0) {
        throw new AppError('CART_EMPTY', 422, 'The cart is empty.');
      }
      const name = input.name.trim();
      assertReorder({ name, lines, schedule: input.schedule }, reorderLimits());
      const buyerOrgId =
        input.buyerOrgId !== undefined
          ? input.buyerOrgId
          : input.fromCart
            ? ((await buyers.current(customerId, memberOrgIds)).buyer?.orgId ?? null)
            : null;
      await assertBuyer(buyerOrgId, memberOrgIds);
      const now = clock.now();
      return db.transaction(async (tx) => {
        // One customer's reorders made in turn, so the limit holds.
        await tx.execute(lockKey(customerId));
        await assertRoom(tx, customerId);
        const [row] = await tx
          .insert(commerceReorders)
          .values({
            id: newId('rod'),
            customerId,
            buyerOrgId,
            name,
            lines,
            cadence: input.schedule.cadence,
            everyWeeks: input.schedule.cadence === 'weeks' ? input.schedule.everyWeeks : null,
            dayOfMonth: input.schedule.cadence === 'monthly' ? input.schedule.dayOfMonth : null,
            city: input.city.trim(),
            pincode: input.pincode,
            nextOn: firstReorderDay(input.schedule, istDate(now)),
            status: 'active',
            version: 1,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await store.audit(
          tx,
          actor,
          'commerce.reorder.created',
          { type: 'reorder', id: row!.id },
          { lines: lines.length, cadence: row!.cadence, buyerOrgId },
        );
        return row!;
      });
    },

    /** Its name, lines, schedule or place changed, or paused and taken up again. */
    async change(customerId: string, id: string, input: ReorderChange, actor: Actor) {
      return db.transaction(async (tx) => {
        const row = await lock(tx, customerId, id);
        if (row.status === 'ended') {
          throw new AppError('REORDER_ENDED', 409, 'This reorder has ended; make a new one.');
        }
        const schedule = input.schedule ?? scheduleOf(row);
        const name = input.name?.trim() ?? row.name;
        const lines = input.lines ? [...input.lines] : row.lines;
        assertReorder({ name, lines, schedule }, reorderLimits());
        const today = istDate(clock.now());
        const status: ReorderStatus = input.status ?? row.status;
        // A new schedule, or one taken up again after its day passed, starts from today.
        const restart =
          input.schedule !== undefined ||
          (row.status === 'paused' && status === 'active' && row.nextOn <= today);
        return save(
          tx,
          row,
          {
            name,
            lines,
            cadence: schedule.cadence,
            everyWeeks: schedule.cadence === 'weeks' ? schedule.everyWeeks : null,
            dayOfMonth: schedule.cadence === 'monthly' ? schedule.dayOfMonth : null,
            city: input.city?.trim() ?? row.city,
            pincode: input.pincode === undefined ? row.pincode : input.pincode,
            status,
            ...(restart ? { nextOn: firstReorderDay(schedule, today) } : {}),
          },
          actor,
          'commerce.reorder.changed',
          { lines: lines.length, from: row.status, to: status },
        );
      });
    },

    /** §3: ended; it is kept, never offered again. */
    async end(customerId: string, id: string, actor: Actor) {
      return db.transaction(async (tx) => {
        const row = await lock(tx, customerId, id);
        if (row.status === 'ended') return row;
        return save(tx, row, { status: 'ended' }, actor, 'commerce.reorder.ended', {
          from: row.status,
        });
      });
    },

    /**
     * E3: its lines set in the cart at its place, each refusal reported with the cart's code; a
     * business's reorder buys for that business again (T1). Nothing is paid.
     */
    async toCart(customerId: string, id: string, memberOrgIds: readonly string[], actor: Actor) {
      const row = await ofCustomer(customerId, id);
      if (row.buyerOrgId) await buyers.choose(customerId, row.buyerOrgId, memberOrgIds);
      return db.transaction(async (tx) => {
        const added: ReorderLine[] = [];
        const skipped: { variantId: string; code: string }[] = [];
        for (const line of row.lines) {
          try {
            // The cart's refusals are thrown before it writes, so the transaction carries on.
            await cart.set(customerId, line, { city: row.city, pincode: row.pincode }, tx);
            added.push(line);
          } catch (error) {
            if (!(error instanceof AppError) || error.status >= 500) throw error;
            skipped.push({ variantId: line.variantId, code: error.code });
          }
        }
        await store.audit(
          tx,
          actor,
          'commerce.reorder.carted',
          { type: 'reorder', id: row.id },
          { added: added.length, skipped: skipped.length },
        );
        return { added, skipped };
      });
    },

    /**
     * E3, Q3: from 08:00 IST, each active reorder due today or before is priced again and offered
     * once: `last_offered_on` today, `next_on` past today (§7), the buyer told in the same
     * transaction. A pricing failure leaves it for the next sweep. A business's reorder whose
     * customer Identity no longer lists in it is paused as the system instead (T1); while Identity
     * cannot say, it waits.
     */
    async sweepDue(): Promise<number> {
      const now = clock.now();
      if (istHour(now) < settings.at(REORDER_HOUR, now)) return 0;
      const today = istDate(now);
      const due = await db
        .select()
        .from(commerceReorders)
        .where(and(eq(commerceReorders.status, 'active'), lte(commerceReorders.nextOn, today)))
        // Ones tried longest ago first, so one that keeps failing cannot hold the batch.
        .orderBy(
          sql`${commerceReorders.lastAttemptedAt} asc nulls first`,
          asc(commerceReorders.nextOn),
        )
        .limit(BATCH);
      if (due.length === 0) return 0;
      await db
        .update(commerceReorders)
        .set({ lastAttemptedAt: now })
        .where(
          inArray(
            commerceReorders.id,
            due.map((r) => r.id),
          ),
        );
      const orgIds = [...new Set(due.flatMap((r) => (r.buyerOrgId ? [r.buyerOrgId] : [])))];
      const members =
        orgIds.length > 0 && deps.sellerMembers
          ? await deps.sellerMembers(orgIds).catch(() => null)
          : null;
      let offered = 0;
      for (const candidate of due) {
        if (candidate.buyerOrgId) {
          if (!members) continue;
          if (!members.get(candidate.buyerOrgId)?.includes(candidate.customerId)) {
            await db.transaction(async (tx) => {
              const row = await lock(tx, candidate.customerId, candidate.id);
              if (row.status !== 'active') return;
              await save(tx, row, { status: 'paused' }, null, 'commerce.reorder.paused', {
                from: row.status,
                reason: 'not_a_member',
              });
            });
            continue;
          }
        }
        const price = await priced(candidate).catch(() => null);
        if (!price) continue;
        const done = await db.transaction(async (tx) => {
          const row = await lock(tx, candidate.customerId, candidate.id);
          if (row.status !== 'active' || row.nextOn > today) return false;
          await save(
            tx,
            row,
            { lastOfferedOn: today, nextOn: nextReorderDay(scheduleOf(row), row.nextOn, today) },
            null,
            'commerce.reorder.offered',
            { available: price.available, unavailable: price.unavailable },
          );
          await store.publish(tx, ReorderDueV1, {
            reorderId: row.id,
            customerId: row.customerId,
            dueOn: today,
            pricedPaise: String(price.goodsPaise),
            available: price.available,
            unavailable: price.unavailable,
          });
          return true;
        });
        if (done) offered += 1;
      }
      return offered;
    },
  };
}

export type Reorders = ReturnType<typeof createReorders>;
