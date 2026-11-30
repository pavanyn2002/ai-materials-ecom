// A preview's marketplace documents (docs/design/adaptability.md §10.2; R3-37): checkouts waiting
// for payment and seller orders whose money is held, each order's commission and its GST worked
// out per line as a release does (`commissionScopes`, `commissionOf`), with and without the drafts.
import type { Tx } from '@platform/outbox';
import { desc, eq, inArray } from 'drizzle-orm';
import type { PreviewEffect } from '../../modules/customise';
import {
  commerceCheckouts,
  commissionOf,
  commissionScopes,
  materialsOrders,
  type OrderLine,
} from '../../modules/commerce';
import { pct } from '../../modules/pricing';
import { both, documentEffect, MONEY_EXAMINED, type MoneyPricer } from '../../preview-money-rules';

/** A seller order's money is held and not yet released (marketplace-orders.md §4). */
const HELD = ['paid', 'confirmed', 'dispatched', 'delivered', 'claimed', 'returning'] as const;

interface PricedOrder {
  sellerOrgId: string;
  lines: OrderLine[];
}

/** The categories' paths the orders' lines need, read once each. */
async function pathsOf(
  orders: readonly PricedOrder[],
  categoryPath: (categoryId: string) => Promise<string[]>,
): Promise<Map<string, string[]>> {
  const paths = new Map<string, string[]>();
  for (const id of new Set(orders.flatMap((o) => o.lines.map((l) => l.categoryId)))) {
    paths.set(id, await categoryPath(id));
  }
  return paths;
}

/** An order's commission and its GST, each line at its own rate; null when a line has none. */
function orderCommission(
  order: PricedOrder,
  paths: ReadonlyMap<string, string[]>,
  pricer: MoneyPricer,
  drafts: boolean,
): bigint | null {
  const lines: { taxablePaise: bigint; bps: bigint }[] = [];
  for (const line of order.lines) {
    const scopes = commissionScopes(order.sellerOrgId, paths.get(line.categoryId) ?? []);
    const bps = pricer.commissionBps(scopes, drafts);
    if (bps === null) return null;
    lines.push({ taxablePaise: BigInt(line.taxablePaise), bps });
  }
  const commission = commissionOf(lines);
  return commission + pct(commission, pricer.feeGstBps(drafts));
}

/** Orders' commission added up, with and without the drafts; null when any cannot be priced. */
function totals(
  orders: readonly PricedOrder[],
  paths: ReadonlyMap<string, string[]>,
  p: MoneyPricer,
) {
  const sum = (drafts: boolean) =>
    orders.reduce<bigint | null>((acc, o) => {
      const one = acc === null ? null : orderCommission(o, paths, p, drafts);
      return acc === null || one === null ? null : acc + one;
    }, 0n);
  const inForce = sum(false);
  const withDrafts = sum(true);
  return {
    unpriced: inForce === null || withDrafts === null,
    changed: inForce !== null && withDrafts !== null && inForce !== withDrafts,
    figures: both(inForce, withDrafts),
  };
}

const COMMISSION_NOTE =
  'Each seller’s commission and the GST on it, taken when an order’s money is released; the buyer’s price and GST stay as they are.';

async function checkouts(
  tx: Tx,
  pricer: MoneyPricer,
  categoryPath: (categoryId: string) => Promise<string[]>,
  note: string,
): Promise<PreviewEffect> {
  const rows = await tx
    .select({
      id: commerceCheckouts.id,
      city: commerceCheckouts.city,
      pincode: commerceCheckouts.pincode,
    })
    .from(commerceCheckouts)
    .where(eq(commerceCheckouts.status, 'pending_payment'))
    .orderBy(desc(commerceCheckouts.createdAt))
    .limit(MONEY_EXAMINED + 1);
  const shown = rows.slice(0, MONEY_EXAMINED);
  const orders =
    shown.length === 0
      ? []
      : await tx
          .select({
            checkoutId: materialsOrders.checkoutId,
            sellerOrgId: materialsOrders.sellerOrgId,
            lines: materialsOrders.lines,
          })
          .from(materialsOrders)
          .where(
            inArray(
              materialsOrders.checkoutId,
              shown.map((c) => c.id),
            ),
          );
  const paths = await pathsOf(orders, categoryPath);
  const priced = shown.map((c) => {
    const own = orders.filter((o) => o.checkoutId === c.id);
    const t = totals(own, paths, pricer);
    const sample = { id: c.id, city: c.city, pincode: c.pincode, orders: own.length, ...t.figures };
    return { changed: t.changed, unpriced: t.unpriced, sample };
  });
  const label = 'Checkouts waiting for payment';
  return documentEffect('checkouts', label, priced, rows.length > MONEY_EXAMINED, [
    note,
    COMMISSION_NOTE,
  ]);
}

async function heldOrders(
  tx: Tx,
  pricer: MoneyPricer,
  categoryPath: (categoryId: string) => Promise<string[]>,
  note: string,
): Promise<PreviewEffect> {
  const rows = await tx
    .select({
      id: materialsOrders.id,
      city: materialsOrders.city,
      pincode: materialsOrders.pincode,
      sellerOrgId: materialsOrders.sellerOrgId,
      lines: materialsOrders.lines,
    })
    .from(materialsOrders)
    .where(inArray(materialsOrders.status, [...HELD]))
    .orderBy(desc(materialsOrders.createdAt))
    .limit(MONEY_EXAMINED + 1);
  const shown = rows.slice(0, MONEY_EXAMINED);
  const paths = await pathsOf(shown, categoryPath);
  const priced = shown.map((o) => {
    const t = totals([o], paths, pricer);
    const sample = { id: o.id, city: o.city, pincode: o.pincode, ...t.figures };
    return { changed: t.changed, unpriced: t.unpriced, sample };
  });
  const label = 'Seller orders whose money is held';
  return documentEffect('order_releases', label, priced, rows.length > MONEY_EXAMINED, [
    note,
    COMMISSION_NOTE,
  ]);
}

/** The marketplace's open documents a commission change reaches (none for a fee change alone). */
export async function previewCommerceEffects(
  tx: Tx,
  pricer: MoneyPricer,
  categoryPath: (categoryId: string) => Promise<string[]>,
  note: string,
): Promise<PreviewEffect[]> {
  if (!pricer.commissionChanges) return [];
  return [
    await checkouts(tx, pricer, categoryPath, note),
    await heldOrders(tx, pricer, categoryPath, note),
  ];
}
