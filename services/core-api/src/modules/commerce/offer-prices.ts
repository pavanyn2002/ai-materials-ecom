// Offers' price history (docs/design/consumer-protection-2026.md CP6): a row whenever an offer is
// created or its price, its MRP or whether it is on sale changes, in the transaction that changes
// it (a save, a price list, Ops taking it down or restoring it, its location closing or
// reopening), and read for the prior price the product page shows. The table is append-only
// (migration 0166's trigger).
import { newId } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq, gt, inArray, lte } from 'drizzle-orm';
import {
  historyChanged,
  priorWindowStart,
  type PricePoint,
  type PriceState,
} from './prior-price-rules';
import { commerceOfferPrices, onSale, type Location, type Offer } from './schema';

/**
 * CP6: whether anyone can buy at the offer's price now: it is on sale (active, not taken down,
 * M2) and its location, if it has one, is open. A city-wide offer has none.
 */
export const forSale = (
  offer: Pick<Offer, 'status' | 'blockedAt'>,
  location: Pick<Location, 'status'> | null | undefined,
): boolean => onSale(offer) && (!location || location.status === 'active');

/** The state a history row records of an offer, its on-sale state as `forSale` says. */
export const priceStateOf = (
  offer: Pick<Offer, 'pricePaise' | 'mrpPaise' | 'status' | 'blockedAt'>,
  location: Pick<Location, 'status'> | null | undefined,
): PriceState => ({
  pricePaise: offer.pricePaise,
  mrpPaise: offer.mrpPaise,
  onSale: forSale(offer, location),
});

/**
 * CP6: one history row for the offer when its state differs from its latest row (or it has
 * none); nothing otherwise. Comparing with the history itself, not the row before the change,
 * keeps it right whichever path changed the offer. Call inside the changing transaction, after
 * the offer's row is locked or written.
 */
export async function recordOfferPrice(
  tx: Tx,
  offerId: string,
  state: PriceState,
  at: Date,
): Promise<boolean> {
  const [last] = await tx
    .select({
      pricePaise: commerceOfferPrices.pricePaise,
      mrpPaise: commerceOfferPrices.mrpPaise,
      onSale: commerceOfferPrices.onSale,
    })
    .from(commerceOfferPrices)
    .where(eq(commerceOfferPrices.offerId, offerId))
    .orderBy(desc(commerceOfferPrices.recordedAt), desc(commerceOfferPrices.id))
    .limit(1);
  if (!historyChanged(last, state)) return false;
  await tx.insert(commerceOfferPrices).values({
    id: newId('cop'),
    offerId,
    pricePaise: state.pricePaise,
    mrpPaise: state.mrpPaise,
    onSale: state.onSale,
    recordedAt: at,
  });
  return true;
}

/**
 * CP6: per offer, the history rows the prior price needs: those recorded after the window's first
 * instant, and the last one at or before it (the price in force when the window began). Two
 * queries for any number of offers.
 */
export async function priceHistories(
  db: Db,
  offerIds: readonly string[],
  now: Date,
  windowDays: number,
): Promise<Map<string, PricePoint[]>> {
  const out = new Map<string, PricePoint[]>();
  if (offerIds.length === 0) return out;
  const ids = [...new Set(offerIds)];
  const start = priorWindowStart(now, windowDays);
  const columns = {
    offerId: commerceOfferPrices.offerId,
    pricePaise: commerceOfferPrices.pricePaise,
    onSale: commerceOfferPrices.onSale,
    recordedAt: commerceOfferPrices.recordedAt,
  };
  const [inWindow, atStart] = await Promise.all([
    db
      .select(columns)
      .from(commerceOfferPrices)
      .where(
        and(inArray(commerceOfferPrices.offerId, ids), gt(commerceOfferPrices.recordedAt, start)),
      )
      .orderBy(
        asc(commerceOfferPrices.offerId),
        asc(commerceOfferPrices.recordedAt),
        asc(commerceOfferPrices.id),
      ),
    db
      .selectDistinctOn([commerceOfferPrices.offerId], columns)
      .from(commerceOfferPrices)
      .where(
        and(inArray(commerceOfferPrices.offerId, ids), lte(commerceOfferPrices.recordedAt, start)),
      )
      .orderBy(
        asc(commerceOfferPrices.offerId),
        desc(commerceOfferPrices.recordedAt),
        desc(commerceOfferPrices.id),
      ),
  ]);
  for (const row of [...atStart, ...inWindow]) {
    const point = { pricePaise: row.pricePaise, recordedAt: row.recordedAt, onSale: row.onSale };
    out.set(row.offerId, [...(out.get(row.offerId) ?? []), point]);
  }
  return out;
}

/** How many of an offer's latest history rows `priceSince` reads. */
const PRICE_RUN_READ = 50;

/**
 * offers.md §3.1 (TD-08a): since when the offer has had its price and MRP: the first of the
 * latest run of history rows that carry them (a later row that only took it off or put it on
 * sale keeps them). Null without a history. A price a source observed before this is older than
 * the offer's and is not applied. A run longer than the rows read answers the oldest row read: a
 * later time than the truth, so a price observed in between is refused rather than let in.
 */
export async function priceSince(tx: Tx, offerId: string): Promise<Date | null> {
  const rows = await tx
    .select({
      pricePaise: commerceOfferPrices.pricePaise,
      mrpPaise: commerceOfferPrices.mrpPaise,
      recordedAt: commerceOfferPrices.recordedAt,
    })
    .from(commerceOfferPrices)
    .where(eq(commerceOfferPrices.offerId, offerId))
    .orderBy(desc(commerceOfferPrices.recordedAt), desc(commerceOfferPrices.id))
    .limit(PRICE_RUN_READ);
  const [latest] = rows;
  if (!latest) return null;
  let since = latest.recordedAt;
  for (const row of rows) {
    if (row.pricePaise !== latest.pricePaise || row.mrpPaise !== latest.mrpPaise) break;
    since = row.recordedAt;
  }
  return since;
}
