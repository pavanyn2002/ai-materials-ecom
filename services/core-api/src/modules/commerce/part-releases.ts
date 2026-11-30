// FG-12 (docs/design/money-edges.md M1): paying the supplier for the goods a buyer accepted while
// a shortage or held goods keep the rest of the order's money disputed. At the order's release
// time (its normal schedule), an order whose hold carries receiving's own dispute and nothing else
// holding it (no claim or return live, no invoice-match finding, no balance owed, no debit note
// being paid) has its accepted, not yet released, not returned goods priced and released as a part
// at Payments under that dispute; the rest stays held. The part is recorded `asked` with its key
// and breakdown before Payments is called, so a lost answer is asked again exactly (Payments
// replays it); a definite refusal moves nothing and is recorded `refused`. One at a time per order.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull, lte } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { SettingsReader } from '../settings';
import { owedBalance } from './balance-gate';
import { matchHoldsPayout } from './invoice-match-hold';
import { releasableUnits } from './money-edge-rules';
import { orderBreakdownWire } from './payments';
import type { CheckoutPayments } from './ports';
import { receivingDispute } from './receiving';
import { RELEASE_ACCEPTED_PARTS } from './receiving-settings';
import { refundedBefore } from './return-rules';
import type { ClaimLine, OrderBreakdown } from './rules';
import { materialsOrders, type MaterialsOrder } from './schema';
import { commerceCheckouts, commerceReturns } from './schema-marketplace';
import {
  commerceOrderPartReleases,
  type OrderPartRelease,
  type StoredPartLine,
} from './schema-payments';
import { commerceOrderReceiving } from './schema-receiving';
import type { OrderStore } from './store';

const SWEEP_BATCH = 25;
/** A part asked and not answered is asked again after this long. */
const RETRY_AFTER_MS = 15 * 60_000;
/** Payments' answers that mean nothing moved and asking again with the same body cannot help. */
const DEFINITE = new Set([
  'PART_RELEASE_INVALID',
  'PART_RELEASE_UNSUPPORTED',
  'BREAKDOWN_INVALID_LINE',
  'BREAKDOWN_SUM_MISMATCH',
  'SETTING_REF_INVALID',
  'WITHHOLDING_HEAD_MISSING',
  'HOLD_INVALID_TRANSITION',
  'HOLD_DISPUTED',
  'REFUND_IN_PROGRESS',
  'AMOUNT_MISMATCH',
  'VALIDATION_FAILED',
]);

const isCode = (error: unknown, ...codes: string[]) =>
  error instanceof AppError && codes.includes(error.code);
const codeOf = (error: unknown) => (error instanceof AppError ? error.code : 'UNEXPECTED');

export function createPartReleases(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  store: OrderStore;
  checkout: Pick<CheckoutPayments, 'releasePart'>;
  /** Accepted units per line, from current receipts and inspections (goods-receiving.md R8). */
  accepted(order: MaterialsOrder): Promise<ClaimLine[]>;
  /** The order's part priced now (work.ts `pricePart`). */
  price(
    order: MaterialsOrder,
    asked: readonly ClaimLine[],
    before: readonly ClaimLine[],
    firstPart: boolean,
  ): Promise<{ lines: StoredPartLine[]; releasedPaise: bigint; breakdown: OrderBreakdown }>;
}) {
  const { db, clock, settings, store } = deps;
  const target = (orderId: string) => ({ type: 'materials_order', id: orderId });

  const partsOf = (orderId: string, exec: Db | Tx = db): Promise<OrderPartRelease[]> =>
    exec
      .select()
      .from(commerceOrderPartReleases)
      .where(eq(commerceOrderPartReleases.orderId, orderId))
      .orderBy(asc(commerceOrderPartReleases.seq));

  async function buyerOrgOf(order: MaterialsOrder): Promise<string | null> {
    if (!order.checkoutId) return null;
    const [row] = await db
      .select({ buyerOrgId: commerceCheckouts.buyerOrgId })
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, order.checkoutId));
    return row?.buyerOrgId ?? null;
  }

  /** Refunds by returns and credits per line (refunded, or on their way): taken from the lines. */
  async function returnedOf(orderId: string): Promise<ClaimLine[]> {
    const rows = await db
      .select()
      .from(commerceReturns)
      .where(eq(commerceReturns.orderId, orderId));
    return refundedBefore(rows);
  }

  /** Whether the order is one whose accepted part may go now; the reason it may not, if not. */
  async function eligible(order: MaterialsOrder): Promise<string | null> {
    if (order.kind !== 'marketplace' || order.sample) return 'NOT_MARKETPLACE';
    if (order.status !== 'delivered' || !order.releaseAt) return 'NOT_DELIVERED';
    if (order.releaseAt.getTime() > clock.now().getTime()) return 'NOT_DUE';
    // A promotion's share would have to be split between the parts (Payments refuses it too).
    if (order.contributionPaise > 0n) return 'PROMOTED';
    const [money] = await db
      .select()
      .from(commerceOrderReceiving)
      .where(eq(commerceOrderReceiving.orderId, order.id));
    if (!money?.disputeOpen || money.releasedBefore) return 'NOT_HELD_BY_RECEIVING';
    if (await matchHoldsPayout(db, order.id)) return 'INVOICE_MATCH';
    if (await owedBalance(db, order)) return 'BALANCE_DUE';
    const buyer = await buyerOrgOf(order);
    const on = settings.at(
      RELEASE_ACCEPTED_PARTS,
      clock.now(),
      buyer ? `party:${buyer}` : undefined,
    );
    return on ? null : 'SWITCHED_OFF';
  }

  /** Records the part to ask for, or the one already asked and not answered. */
  async function asked(order: MaterialsOrder): Promise<OrderPartRelease | null> {
    const parts = await partsOf(order.id);
    const open = parts.find((p) => p.status === 'asked');
    if (open) return open;
    const released = parts.filter((p) => p.status === 'released');
    const accepted = await deps.accepted(order);
    const returned = await returnedOf(order.id);
    const releasedUnits: ClaimLine[] = released.flatMap((p) =>
      p.lines.map((l) => ({ lineNo: l.lineNo, quantity: l.quantity })),
    );
    const units = releasableUnits(accepted, returned, releasedUnits);
    if (units.length === 0) return null;
    const priced = await deps.price(
      order,
      units,
      [...returned, ...releasedUnits],
      !released.some((p) => p.feePaise > 0n),
    );
    const feePaise =
      priced.releasedPaise - priced.lines.reduce((acc, l) => acc + BigInt(l.totalPaise), 0n);
    const now = clock.now();
    return db.transaction(async (tx) => {
      const current = await store.lock(tx, order.id);
      if (current.status !== 'delivered') return null;
      const again = await partsOf(order.id, tx);
      if (again.some((p) => p.status === 'asked')) return again.find((p) => p.status === 'asked')!;
      // Something was released since the read: the next turn prices afresh.
      if (again.filter((p) => p.status === 'released').length !== released.length) return null;
      const [row] = await tx
        .insert(commerceOrderPartReleases)
        .values({
          id: newId('opr'),
          orderId: order.id,
          sellerOrgId: order.sellerOrgId,
          seq: again.length + 1,
          lines: priced.lines,
          releasedPaise: priced.releasedPaise,
          feePaise,
          breakdown: orderBreakdownWire(priced.breakdown) as Record<string, unknown>,
          requestKey: randomUUID(),
          status: 'asked',
          createdAt: now,
          version: 1,
          updatedAt: now,
        })
        .returning();
      await store.audit(tx, null, 'commerce.materials_order.part_asked', target(order.id), {
        partId: row!.id,
        releasedPaise: String(priced.releasedPaise),
        lines: priced.lines.map((l) => ({ lineNo: l.lineNo, quantity: l.quantity })),
      });
      return row!;
    });
  }

  async function finish(row: OrderPartRelease, patch: Partial<OrderPartRelease>, action: string) {
    await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(commerceOrderPartReleases)
        .where(eq(commerceOrderPartReleases.id, row.id))
        .for('update');
      if (!locked || locked.status !== 'asked') return;
      await tx
        .update(commerceOrderPartReleases)
        .set({ ...patch, version: locked.version + 1, updatedAt: clock.now() })
        .where(eq(commerceOrderPartReleases.id, row.id));
      await store.audit(tx, null, action, target(row.orderId), {
        partId: row.id,
        releasedPaise: String(row.releasedPaise),
        ...(patch.failureCode ? { code: patch.failureCode } : {}),
        ...(patch.paymentsPart ? { part: patch.paymentsPart } : {}),
      });
    });
  }

  /** Asks Payments for the part (again, exactly, when it was asked before); records the answer. */
  async function send(order: MaterialsOrder, row: OrderPartRelease): Promise<boolean> {
    if (!deps.checkout.releasePart) return false;
    try {
      const done = await deps.checkout.releasePart(
        order.holdId,
        row.breakdown,
        receivingDispute(order.id),
        row.requestKey,
      );
      await finish(
        row,
        { status: 'released', paymentsPart: done.part, releasedAt: clock.now() },
        'commerce.materials_order.part_released',
      );
      return true;
    } catch (error) {
      // Nothing moved at Payments: refused for good, the next turn prices afresh.
      if (isCode(error, ...DEFINITE)) {
        await finish(
          row,
          { status: 'refused', failureCode: codeOf(error).slice(0, 100) },
          'commerce.materials_order.part_refused',
        );
        return false;
      }
      // Down or unknown: asked again exactly on a later turn.
      await db
        .update(commerceOrderPartReleases)
        .set({ updatedAt: clock.now() })
        .where(eq(commerceOrderPartReleases.id, row.id));
      return false;
    }
  }

  /** One order's turn: its accepted part released when it may be; true when one was. */
  async function releaseFor(order: MaterialsOrder): Promise<boolean> {
    const parts = await partsOf(order.id);
    const pending = parts.find((p) => p.status === 'asked');
    // An asked part is always finished, whatever the order is now: its money may have moved.
    if (pending) return send(order, pending);
    if (await eligible(order)) return false;
    const row = await asked(order).catch((error: unknown) => {
      // A debit note being paid, Payments down for the payee's year: the next turn.
      if (isCode(error, 'DEBIT_NOTE_PENDING', 'PAYMENTS_UNAVAILABLE', 'PART_RELEASE_EMPTY')) {
        return null;
      }
      throw error;
    });
    return row ? send(order, row) : false;
  }

  return {
    /** An order's part releases, oldest first (the buyer's, the supplier's and Ops' views). */
    forOrder: (orderId: string) => partsOf(orderId),

    releaseFor,

    /**
     * The sweep: delivered orders past their release time whose money receiving still holds, and
     * every order with a part asked and not answered, least recently tried first.
     */
    async sweep(): Promise<number> {
      const now = clock.now();
      const stale = new Date(now.getTime() - RETRY_AFTER_MS);
      const pending = await db
        .select({ orderId: commerceOrderPartReleases.orderId })
        .from(commerceOrderPartReleases)
        .where(
          and(
            eq(commerceOrderPartReleases.status, 'asked'),
            lte(commerceOrderPartReleases.updatedAt, stale),
          ),
        )
        .limit(SWEEP_BATCH);
      const due = await db
        .select({ id: materialsOrders.id })
        .from(materialsOrders)
        .innerJoin(commerceOrderReceiving, eq(commerceOrderReceiving.orderId, materialsOrders.id))
        .where(
          and(
            eq(materialsOrders.kind, 'marketplace'),
            eq(materialsOrders.status, 'delivered'),
            isNotNull(materialsOrders.releaseAt),
            lte(materialsOrders.releaseAt, now),
            eq(commerceOrderReceiving.disputeOpen, true),
            eq(commerceOrderReceiving.releasedBefore, false),
          ),
        )
        .orderBy(asc(materialsOrders.releaseAt))
        .limit(SWEEP_BATCH);
      const ids = [...new Set([...pending.map((p) => p.orderId), ...due.map((d) => d.id)])];
      if (ids.length === 0) return 0;
      const orders = await db
        .select()
        .from(materialsOrders)
        .where(inArray(materialsOrders.id, ids));
      let released = 0;
      for (const order of orders) {
        try {
          if (await releaseFor(order)) released += 1;
        } catch {
          // One order's trouble never stops the others; it is tried on the next turn.
        }
      }
      return released;
    },
  };
}

export type PartReleases = ReturnType<typeof createPartReleases>;
