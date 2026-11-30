// A business's site stock, fed by receiving and returns (docs/design/site-inventory.md S3, S4;
// plan TD-26). In the transaction of every receipt, correction and inspection of a business's
// order bought for a site (TD-10), the site's accepted quantity per line and lot is worked out
// again from the receipts and only the difference from what the ledger took is posted, so a replay
// or a second read posts nothing. Each customer's return (TD-11) is its own event (review 1): what
// it takes from the store is fixed when it is asked and recorded with its id; its withdrawal gives
// back exactly that, and its replacement brings its units in once. Receipts, corrections and
// inspections never move a return's units again.
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import type { ClaimLine } from './rules';
import { currentReceipts, type Receiving } from './receiving';
import type { MaterialsOrder } from './schema';
import { commerceCheckouts, commerceReturns } from './schema-marketplace';
import { commerceProcurementContexts } from './schema-procurement';
import { commerceRfqs } from './schema-rfqs';
import { commerceSiteStock, commerceSiteStockMovements } from './schema-site-stock';
import { inUse, type SiteStockLedger } from './site-stock-ledger';
import {
  acceptedByLot,
  pathOf,
  returnTake,
  splitLotKey,
  takeFromLots,
  type MovementKind,
} from './site-stock-rules';
import { SITE_STOCK_ENABLED } from './site-stock-settings';
import type { Actor } from './store';

const b = commerceSiteStock;
const m = commerceSiteStockMovements;
const r = commerceReturns;

const RETURN_REFUSED =
  'The site’s store no longer has these goods: they were issued, sent or used. Return them to the store first.';

/** The business and site an order was bought for; null for a person's or a site-less order. */
export async function siteOfOrder(
  exec: Db | Tx,
  order: Pick<MaterialsOrder, 'kind' | 'checkoutId'>,
): Promise<{ orgId: string; contextId: string } | null> {
  if (order.kind !== 'marketplace' || !order.checkoutId) return null;
  const [checkout] = await exec
    .select({
      orgId: commerceCheckouts.buyerOrgId,
      contextId: commerceCheckouts.procurementContextId,
      rfqId: commerceCheckouts.rfqId,
    })
    .from(commerceCheckouts)
    .where(eq(commerceCheckouts.id, order.checkoutId));
  if (!checkout?.orgId) return null;
  let contextId = checkout.contextId;
  if (!contextId && checkout.rfqId) {
    const [rfq] = await exec
      .select({ contextId: commerceRfqs.procurementContextId })
      .from(commerceRfqs)
      .where(eq(commerceRfqs.id, checkout.rfqId));
    contextId = rfq?.contextId ?? null;
  }
  if (!contextId) return null;
  // The site must be the buying business's own (it always is; checked, never assumed).
  const [own] = await exec
    .select({ id: commerceProcurementContexts.id })
    .from(commerceProcurementContexts)
    .where(
      and(
        eq(commerceProcurementContexts.id, contextId),
        eq(commerceProcurementContexts.buyerOrgId, checkout.orgId),
      ),
    );
  return own ? { orgId: checkout.orgId, contextId } : null;
}

/** What the ledger took from an order, per line, lot, kind and return. */
interface Fed {
  lineNo: number;
  lot: string;
  kind: MovementKind;
  returnId: string | null;
  quantity: number;
}

export function createSiteStockFeed(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ledger: SiteStockLedger;
  receiving: Pick<Receiving, 'stateOf'>;
}) {
  const { db, clock, settings, ledger, receiving } = deps;

  async function fedOf(exec: Db | Tx, orderId: string): Promise<Fed[]> {
    const rows = await exec
      .select({
        lineNo: m.lineNo,
        lot: b.lot,
        kind: m.kind,
        returnId: m.returnId,
        quantity: sql<string>`sum(${m.quantity})`,
      })
      .from(m)
      .innerJoin(b, eq(b.id, m.balanceId))
      .where(eq(m.orderId, orderId))
      .groupBy(m.lineNo, b.lot, m.kind, m.returnId);
    return rows.map((x) => ({
      lineNo: x.lineNo!,
      lot: x.lot,
      kind: x.kind,
      returnId: x.returnId,
      quantity: Number(x.quantity),
    }));
  }

  const sumOf = (
    fed: readonly Fed[],
    keep: (f: Fed) => boolean,
    kinds: readonly MovementKind[],
  ): number =>
    fed.filter((f) => keep(f) && kinds.includes(f.kind)).reduce((s, f) => s + f.quantity, 0);

  /** The order's site when it feeds stock now; null otherwise. */
  async function feeding(exec: Db | Tx, order: MaterialsOrder) {
    const site = await siteOfOrder(exec, order);
    if (!site) return null;
    return settings.at(SITE_STOCK_ENABLED, clock.now(), `party:${site.orgId}`) ? site : null;
  }

  /** Posts one fed movement of an order line into its lot's balance. */
  function poster(
    tx: Tx,
    order: MaterialsOrder,
    site: { orgId: string; contextId: string },
    actor: Actor | null,
  ) {
    return async (
      kind: MovementKind,
      lineNo: number,
      lot: string,
      quantity: number,
      returnId: string | null = null,
    ) => {
      const line = order.lines.find((l) => l.lineNo === lineNo)!;
      const balance = await ledger.balanceFor(tx, {
        orgId: site.orgId,
        contextId: site.contextId,
        variantId: line.variantId,
        unit: line.unit,
        lot,
        name: line.description,
      });
      const { from, to } = pathOf(kind);
      await ledger.post(
        tx,
        balance,
        {
          kind,
          from,
          to,
          quantity,
          orderId: order.id,
          lineNo,
          returnId,
          recordedBy: actor?.id ?? 'system',
        },
        inUse(
          returnId
            ? RETURN_REFUSED
            : 'Goods of this receipt were issued, sent or used at the site already: return them to the store or count it first.',
        ),
      );
    };
  }

  /**
   * S3: brings the site's stock in line with the order's receipts, in the caller's transaction
   * (which holds the order's lock). Refused (409 `SITE_STOCK_IN_USE`) when goods to take back are
   * no longer in the store.
   */
  async function syncOrder(tx: Tx, order: MaterialsOrder, actor: Actor | null): Promise<void> {
    const site = await feeding(tx, order);
    if (!site) return;
    await ledger.lockSite(tx, site.contextId);
    const state = await receiving.stateOf(order, tx);
    const target = acceptedByLot(
      currentReceipts(state.receipts).map((x) => ({ rootId: x.rootId, lines: x.lines })),
      state.inspections,
    );
    const post = poster(tx, order, site, actor);
    const fed = await fedOf(tx, order.id);
    const keys = new Set([
      ...target.keys(),
      ...fed
        .filter((f) => f.kind === 'receipt' || f.kind === 'receipt_correction')
        .map((f) => `${f.lineNo}|${f.lot}`),
    ]);
    const deltas = [...keys].map((key) => {
      const { lineNo, lot } = splitLotKey(key);
      const at = (f: Fed) => f.lineNo === lineNo && f.lot === lot;
      const posted = sumOf(fed, at, ['receipt']) - sumOf(fed, at, ['receipt_correction']);
      return { lineNo, lot, delta: (target.get(key) ?? 0) - posted };
    });
    for (const d of deltas.filter((x) => x.delta > 0)) {
      await post('receipt', d.lineNo, d.lot, d.delta);
    }
    for (const d of deltas.filter((x) => x.delta < 0)) {
      await post('receipt_correction', d.lineNo, d.lot, -d.delta);
    }
  }

  /**
   * S4: what a return of these lines would take from the store, per line and lot, from the
   * order's state now and the returns still open before it; null for a line the store no longer
   * has enough of.
   */
  async function takesOf(
    exec: Db | Tx,
    order: MaterialsOrder,
    site: { contextId: string },
    lines: readonly ClaimLine[],
    returnId: string | null,
  ) {
    const state = await receiving.stateOf(order, exec);
    const fed = await fedOf(exec, order.id);
    const earlier = await exec
      .select({ id: r.id, lines: r.lines })
      .from(r)
      .where(
        and(
          eq(r.orderId, order.id),
          eq(r.kind, 'return'),
          ne(r.status, 'withdrawn'),
          returnId ? ne(r.id, returnId) : undefined,
        ),
      );
    const out: { lineNo: number; takes: { lot: string; quantity: number }[] | null }[] = [];
    for (const line of lines) {
      const totals = state.totals.find((t) => t.lineNo === line.lineNo);
      if (!totals) continue;
      const before = earlier.map((e) => {
        const ofThis = (f: Fed) => f.lineNo === line.lineNo && f.returnId === e.id;
        return {
          quantity: e.lines
            .filter((l) => l.lineNo === line.lineNo)
            .reduce((n, l) => n + l.quantity, 0),
          taken:
            sumOf(fed, ofThis, ['supplier_return']) -
            sumOf(fed, ofThis, ['supplier_return_cancelled']),
        };
      });
      const take = returnTake(totals, before, line.quantity);
      if (take <= 0) {
        out.push({ lineNo: line.lineNo, takes: [] });
        continue;
      }
      const orderLine = order.lines.find((l) => l.lineNo === line.lineNo)!;
      const lots = [...new Set(fed.filter((f) => f.lineNo === line.lineNo).map((f) => f.lot))];
      const held =
        lots.length === 0
          ? []
          : await exec
              .select({ lot: b.lot, quantity: b.available })
              .from(b)
              .where(
                and(
                  eq(b.contextId, site.contextId),
                  eq(b.variantId, orderLine.variantId),
                  eq(b.unit, orderLine.unit),
                  inArray(b.lot, lots),
                ),
              );
      out.push({ lineNo: line.lineNo, takes: takeFromLots(take, held) });
    }
    return out;
  }

  return {
    syncOrder,

    /**
     * S4, review 4: before a return disputes the money or books a pickup, whether the store still
     * has what it would take (read only; worked out again under the lock when it is asked).
     */
    async checkReturn(order: MaterialsOrder, lines: readonly ClaimLine[]): Promise<void> {
      const site = await feeding(db, order);
      if (!site) return;
      const takes = await takesOf(db, order, site, lines, null);
      if (takes.some((t) => t.takes === null)) throw inUse(RETURN_REFUSED);
    },

    /** S4, review 1: a return asked: what it takes from the store, fixed now, once. */
    async returnAsked(tx: Tx, order: MaterialsOrder, returnId: string, actor: Actor | null) {
      const site = await feeding(tx, order);
      if (!site) return;
      await ledger.lockSite(tx, site.contextId);
      const [row] = await tx.select().from(r).where(eq(r.id, returnId));
      if (!row || row.kind !== 'return') return;
      const [already] = await tx
        .select({ id: m.id })
        .from(m)
        .where(eq(m.returnId, returnId))
        .limit(1);
      if (already) return;
      const post = poster(tx, order, site, actor);
      for (const t of await takesOf(tx, order, site, row.lines, returnId)) {
        if (t.takes === null) throw inUse(RETURN_REFUSED);
        for (const x of t.takes) {
          await post('supplier_return', t.lineNo, x.lot, x.quantity, returnId);
        }
      }
    },

    /** S4: a return withdrawn or rejected: exactly what it took goes back, once. */
    async returnEnded(tx: Tx, order: MaterialsOrder, returnId: string, actor: Actor | null) {
      const site = await siteOfOrder(tx, order);
      if (!site) return;
      await ledger.lockSite(tx, site.contextId);
      const post = poster(tx, order, site, actor);
      const fed = (await fedOf(tx, order.id)).filter((f) => f.returnId === returnId);
      for (const key of new Set(fed.map((f) => `${f.lineNo}|${f.lot}`))) {
        const { lineNo, lot } = splitLotKey(key);
        const at = (f: Fed) => f.lineNo === lineNo && f.lot === lot;
        const net =
          sumOf(fed, at, ['supplier_return']) - sumOf(fed, at, ['supplier_return_cancelled']);
        if (net > 0) await post('supplier_return_cancelled', lineNo, lot, net, returnId);
      }
    },

    /** S4: a replacement arrived: its units come into the store, once, for lines received. */
    async returnReplaced(tx: Tx, order: MaterialsOrder, returnId: string, actor: Actor | null) {
      const site = await feeding(tx, order);
      if (!site) return;
      await ledger.lockSite(tx, site.contextId);
      const [row] = await tx.select().from(r).where(eq(r.id, returnId));
      if (!row || row.kind !== 'return' || row.outcome !== 'replace') return;
      const fed = await fedOf(tx, order.id);
      if (fed.some((f) => f.returnId === returnId && f.kind === 'replacement')) return;
      const state = await receiving.stateOf(order, tx);
      const post = poster(tx, order, site, actor);
      for (const line of row.lines) {
        const t = state.totals.find((x) => x.lineNo === line.lineNo);
        if (!t || (t.counted <= 0 && t.accepted <= 0)) continue;
        await post('replacement', line.lineNo, '', line.quantity, returnId);
      }
    },
  };
}

export type SiteStockFeed = ReturnType<typeof createSiteStockFeed>;
