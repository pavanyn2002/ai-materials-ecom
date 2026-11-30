// Anchor sellers' price lists (docs/design/materials-orders.md §2, Q2): Ops load them (D16); an
// order snapshots the price, so a change never touches a placed order. Every change is audited.
// Since R1-12 a price-list row is a city-wide offer (offers.md Q1): these routes read and write
// only those, and a materials order takes the seller's best live offer in the site's city.
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, asc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { compareOffers, withGst } from './offer-rules';
import type { CommercePorts, Seller } from './ports';
import { LINE_QUANTITY_CEILING, type PriceUnit } from './rules';
import { commerceLocations, commercePriceItems, offerOnSale, type PriceItem } from './schema';
import { offerChanges, offersChecked } from './offer-events';
import { priceStateOf, recordOfferPrice } from './offer-prices';
import { LINE_QUANTITY, PRICE_LIST_ITEMS } from './settings';
import { orderStore, type Actor } from './store';
import type { SettingsReader } from '../settings';

export interface PriceItemInput {
  variantId: string;
  pricePaise: bigint;
  unit: PriceUnit;
  minQuantity?: number | undefined;
  status?: 'active' | 'withdrawn' | undefined;
}

/** A seller's offer of a variant in a city, as the materials list shows it. */
export interface Offer {
  priceItemId: string;
  sellerOrgId: string;
  sellerName: string;
  variantId: string;
  pricePaise: bigint;
  unit: PriceUnit;
  minQuantity: number;
  gstRateBps: number | null;
  /**
   * The levies besides GST on one unit (adaptability.md §4.2, R3-16), only when one falls on it;
   * a levy that cannot be priced in the unit leaves the offer without a GST rate (not orderable).
   */
  unitLevyPaise?: bigint;
}

/** A variant that can be ordered for a site, with its cheapest offer (the list's "add" picker). */
export interface CatalogueItem {
  variantId: string;
  sku: string;
  title: string;
  fromPaise: bigint;
  unit: PriceUnit;
  minQuantity: number;
  gstRateBps: number | null;
  sellers: number;
}

/** Wave 1 has a few anchor sellers; the picker reads at most this many variants per city. */
const MAX_CATALOGUE_SCAN = 2000;
const MAX_CATALOGUE_ITEMS = 50;

const sameCity = (city: string) => sql`lower(${commercePriceItems.city}) = lower(${city.trim()})`;

const available = (r: PriceItem) => r.stockOnHand - r.stockReserved;
/**
 * Whether an offer can serve a quantity now: within its limits and in stock (offers.md O4). With
 * no maximum of its own it serves up to the database's bound; the line limit is checked at the cart.
 */
const serves = (r: PriceItem, quantity: number) =>
  quantity >= r.minQuantity &&
  quantity <= (r.maxQuantity ?? LINE_QUANTITY_CEILING) &&
  (!r.stockTracked || available(r) >= quantity);
/** A seller's best offer by the buy box's order (offers.md §1); one seller has one rating. */
const bestOf = (rows: readonly PriceItem[]): PriceItem | undefined =>
  [...rows].sort((a, b) =>
    compareOffers(
      { ...a, offerId: a.id, deliveryDays: a.leadDays, ratingTenths: 0, available: available(a) },
      { ...b, offerId: b.id, deliveryDays: b.leadDays, ratingTenths: 0, available: available(b) },
    ),
  )[0];

export function createPriceList(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  settings: SettingsReader;
}) {
  const { db, clock, ports } = deps;
  const { audit } = orderStore(db, clock);
  const changed = offerChanges(deps);

  /** Active offers that are city-wide or at an open location (offers.md O4). */
  async function liveRows(where: SQL | undefined): Promise<PriceItem[]> {
    const rows = await db
      .select({ offer: commercePriceItems })
      .from(commercePriceItems)
      .leftJoin(commerceLocations, eq(commerceLocations.id, commercePriceItems.locationId))
      .where(
        and(
          offerOnSale(),
          or(isNull(commercePriceItems.locationId), eq(commerceLocations.status, 'active')),
          where,
        ),
      );
    return rows.map((r) => r.offer);
  }

  /** Sellers that may sell now: registered, eligible (Network I2) and with a registered address. */
  async function sellingSellers(orgIds: readonly string[]): Promise<Map<string, Seller>> {
    const out = new Map<string, Seller>();
    for (const orgId of new Set(orgIds)) {
      const seller = await ports.seller(orgId);
      if (seller?.kind === 'seller' && seller.eligible && seller.registeredAddress) {
        out.set(orgId, seller);
      }
    }
    return out;
  }

  const api = {
    sellingSellers,

    async list(sellerOrgId: string, city?: string): Promise<PriceItem[]> {
      return db
        .select()
        .from(commercePriceItems)
        .where(
          and(
            eq(commercePriceItems.sellerOrgId, sellerOrgId),
            isNull(commercePriceItems.locationId),
            city ? sameCity(city) : undefined,
          ),
        )
        .orderBy(asc(commercePriceItems.city), asc(commercePriceItems.variantId))
        .limit(2000);
    },

    /** Ops load or change a seller's prices for a city (D16); one row per variant and city. */
    async upsert(
      sellerOrgId: string,
      city: string,
      items: readonly PriceItemInput[],
      actor: Actor,
    ): Promise<PriceItem[]> {
      const seller = await ports.seller(sellerOrgId);
      if (!seller || seller.kind !== 'seller') {
        throw new AppError('NOT_A_SELLER', 422, 'Price lists are for sellers in Network.');
      }
      const most = deps.settings.at(PRICE_LIST_ITEMS);
      if (items.length === 0 || items.length > most) {
        throw new AppError('PRICE_LIST_INVALID', 422, `Send 1 to ${most} items.`);
      }
      const ids = [...new Set(items.map((i) => i.variantId))];
      if (ids.length !== items.length) {
        throw new AppError('PRICE_LIST_INVALID', 422, 'Each variant appears once.');
      }
      const facts = await ports.variants(ids);
      const known = new Set(facts.map((v) => v.id));
      const unknown = ids.filter((id) => !known.has(id));
      if (unknown.length > 0) {
        throw new AppError('VARIANT_NOT_FOUND', 422, `Unknown variants: ${unknown.join(', ')}.`);
      }
      // seller-hub.md S2: an anchor seller's prices only in the categories Ops approved for it.
      const byCategory = new Map<string, boolean>();
      for (const v of facts) {
        if (!byCategory.has(v.categoryId)) {
          byCategory.set(v.categoryId, await ports.mayOffer(sellerOrgId, v.categoryPath));
        }
      }
      const outside = facts.filter((v) => !byCategory.get(v.categoryId)).map((v) => v.sku);
      if (outside.length > 0) {
        throw new AppError(
          'CATEGORY_NOT_APPROVED',
          422,
          `The seller is not approved for the categories of ${outside.join(', ')}; Ops approve them first.`,
        );
      }
      const place = city.trim();
      const prices = await db.transaction(async (tx) => {
        const saved: PriceItem[] = [];
        for (const item of items) {
          if (item.pricePaise <= 0n) {
            throw new AppError('PRICE_LIST_INVALID', 422, 'Prices are above zero.');
          }
          const minQuantity = item.minQuantity ?? 1;
          if (minQuantity < 1 || minQuantity > deps.settings.at(LINE_QUANTITY)) {
            throw new AppError('PRICE_LIST_INVALID', 422, 'A minimum quantity is 1 or more.');
          }
          const now = clock.now();
          const [existing] = await tx
            .select()
            .from(commercePriceItems)
            .where(
              and(
                eq(commercePriceItems.sellerOrgId, sellerOrgId),
                eq(commercePriceItems.variantId, item.variantId),
                isNull(commercePriceItems.locationId),
                sameCity(place),
              ),
            )
            .for('update');
          const values = {
            pricePaise: item.pricePaise,
            unit: item.unit,
            minQuantity,
            status: item.status ?? 'active',
            updatedBy: actor.id,
            updatedAt: now,
          };
          const [row] = existing
            ? await tx
                .update(commercePriceItems)
                .set(values)
                .where(eq(commercePriceItems.id, existing.id))
                .returning()
            : await tx
                .insert(commercePriceItems)
                .values({
                  id: newId('cpi'),
                  sellerOrgId,
                  variantId: item.variantId,
                  city: place,
                  createdAt: now,
                  ...values,
                })
                .returning();
          // CP6 (consumer-protection-2026.md): the price history the prior price is read from.
          // A price-list row is city-wide: no location to close.
          await recordOfferPrice(tx, row!.id, priceStateOf(row!, null), now);
          await audit(
            tx,
            actor,
            'commerce.price_item.saved',
            { type: 'price_item', id: row!.id },
            {
              sellerOrgId,
              variantId: item.variantId,
              city: place,
              pricePaise: String(item.pricePaise),
              unit: item.unit,
              minQuantity,
              status: values.status,
              before: existing ? String(existing.pricePaise) : null,
            },
          );
          saved.push(row!);
        }
        // Search lists these products' prices (storefront-gaps.md §3).
        await changed(
          tx,
          saved.map((r) => r.variantId),
        );
        return saved;
      });
      await offersChecked(
        ports,
        prices.map((r) => r.id),
      );
      return prices;
    },

    /**
     * Who offers these variants in the city now, cheapest first (C1): each seller's best live
     * offer of each variant that its minimum can be bought from (offers.md Q1).
     */
    async offers(variantIds: readonly string[], city: string): Promise<Offer[]> {
      if (variantIds.length === 0) return [];
      const live = await liveRows(
        and(inArray(commercePriceItems.variantId, [...variantIds]), sameCity(city)),
      );
      const bySellerAndVariant = new Map<string, PriceItem[]>();
      for (const row of live.filter((r) => serves(r, r.minQuantity))) {
        const key = `${row.sellerOrgId}|${row.variantId}`;
        bySellerAndVariant.set(key, [...(bySellerAndVariant.get(key) ?? []), row]);
      }
      const rows = [...bySellerAndVariant.values()]
        .map((group) => bestOf(group)!)
        .sort((a, b) =>
          a.pricePaise === b.pricePaise
            ? a.id.localeCompare(b.id)
            : a.pricePaise < b.pricePaise
              ? -1
              : 1,
        );
      const sellers = await sellingSellers(rows.map((r) => r.sellerOrgId));
      const variants = new Map((await ports.variants(variantIds)).map((v) => [v.id, v]));
      const rates = new Map<string, number | null>();
      for (const v of variants.values()) {
        if (!rates.has(v.hsn))
          rates.set(v.hsn, (await ports.gstRateBps(v.hsn, clock.now())) ?? null);
      }
      // R3-16: the levies on each HSN in each unit offered, asked once.
      const levies = new Map<
        string,
        Awaited<ReturnType<NonNullable<CommercePorts['levyCharges']>>>
      >();
      if (ports.levyCharges) {
        for (const row of rows) {
          const variant = variants.get(row.variantId);
          const key = variant ? `${variant.hsn}|${row.unit}` : undefined;
          if (variant && key && !levies.has(key)) {
            levies.set(key, await ports.levyCharges(variant.hsn, row.unit, clock.now()));
          }
        }
      }
      return rows.flatMap((row) => {
        const seller = sellers.get(row.sellerOrgId);
        const variant = variants.get(row.variantId);
        if (!seller || !variant?.sellable) return [];
        const key = `${variant.hsn}|${row.unit}`;
        const charges = levies.has(key) ? (levies.get(key) ?? null) : undefined;
        const rate = charges === null ? null : (rates.get(variant.hsn) ?? null);
        const levyPaise = withGst(row.pricePaise, rate, 1, charges, row.unit)?.levyPaise;
        return [
          {
            priceItemId: row.id,
            sellerOrgId: row.sellerOrgId,
            sellerName: seller.legalName,
            variantId: row.variantId,
            pricePaise: row.pricePaise,
            unit: row.unit,
            minQuantity: row.minQuantity,
            gstRateBps: rate,
            ...(levyPaise === undefined ? {} : { unitLevyPaise: levyPaise }),
          },
        ];
      });
    },

    /**
     * What can be ordered for a site in the city: each variant some selling seller prices there,
     * with its cheapest offer and how many sellers offer it, matched on title or SKU, by title.
     */
    async catalogue(city: string, query?: string): Promise<CatalogueItem[]> {
      const rows = await db
        .select({ variantId: commercePriceItems.variantId })
        .from(commercePriceItems)
        .where(and(offerOnSale(), sameCity(city)))
        .groupBy(commercePriceItems.variantId)
        .limit(MAX_CATALOGUE_SCAN);
      const all = await api.offers(
        rows.map((r) => r.variantId),
        city,
      );
      const variants = new Map(
        (await ports.variants([...new Set(all.map((o) => o.variantId))])).map((v) => [v.id, v]),
      );
      const words = (query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const matches = (v: { title: string; sku: string }) =>
        words.every((w) => v.title.toLowerCase().includes(w) || v.sku.toLowerCase().includes(w));
      const out = new Map<string, CatalogueItem>();
      // Offers come cheapest first, so a variant's first offer is its lowest price.
      for (const offer of all) {
        const variant = variants.get(offer.variantId);
        if (!variant || !matches(variant)) continue;
        const seen = out.get(offer.variantId);
        if (seen) {
          out.set(offer.variantId, { ...seen, sellers: seen.sellers + 1 });
          continue;
        }
        out.set(offer.variantId, {
          variantId: offer.variantId,
          sku: variant.sku,
          title: variant.title,
          fromPaise: offer.pricePaise,
          unit: offer.unit,
          minQuantity: offer.minQuantity,
          gstRateBps: offer.gstRateBps,
          sellers: 1,
        });
      }
      return [...out.values()]
        .sort((a, b) => a.title.localeCompare(b.title))
        .slice(0, MAX_CATALOGUE_ITEMS);
    },

    /**
     * The seller's offer for each line in the city, by variant: its best live offer that can
     * serve the line's quantity, else its best live one (whose limits or stock then refuse it).
     */
    async activeFor(
      sellerOrgId: string,
      lines: readonly { variantId: string; quantity: number }[],
      city: string,
    ): Promise<Map<string, PriceItem>> {
      const live = await liveRows(
        and(
          eq(commercePriceItems.sellerOrgId, sellerOrgId),
          inArray(commercePriceItems.variantId, [...new Set(lines.map((l) => l.variantId))]),
          sameCity(city),
        ),
      );
      const out = new Map<string, PriceItem>();
      for (const { variantId, quantity } of lines) {
        const mine = live.filter((r) => r.variantId === variantId);
        const fits = mine.filter((r) => serves(r, quantity));
        const best = bestOf(fits.length > 0 ? fits : mine);
        if (best) out.set(variantId, best);
      }
      return out;
    },
  };
  return api;
}

export type PriceList = ReturnType<typeof createPriceList>;
