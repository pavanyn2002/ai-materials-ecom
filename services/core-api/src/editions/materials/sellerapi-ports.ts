// What the seller API reads and asks of other modules (docs/design/seller-api.md §4, §6):
// Commerce's offers (changed only through its save, K5), its seller orders and their accept, the
// POS's bills and credit notes, and Payments' statement through Network's gateway. Every read is
// by the seller organisation it is given (K2). Wired in app.ts, so the sellerapi module imports no
// other module's internals.
import { AppError } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm';
import type { CatalogueService } from '../../modules/catalogue';
import {
  commercePriceItems,
  materialsOrders,
  SELLER_VISIBLE,
  type Commerce,
  type CommercePorts,
  type MaterialsOrder,
  type Offer,
  type OfferPatch,
  type OrderStatus,
  type SaveResult,
} from '../../modules/commerce';
import type { MoneyGateway } from '../../modules/network';
import { levyColumnOf } from '../../modules/pricing';
import { posBills, posReturns } from '../../modules/pos';
import type { OrderLine } from '../../modules/commerce';
import type {
  After,
  ApiOffer,
  ApiOrder,
  OfferChange,
  SellerApiPorts,
  SetResult,
} from '../../modules/sellerapi';

/** (updated_at, id) after the cursor's row. */
const afterRow = (
  updatedAt: AnyColumn,
  id: AnyColumn,
  after: After | undefined,
): SQL | undefined =>
  after
    ? sql`(${updatedAt}, ${id}) > (${after.at.toISOString()}::timestamptz, ${after.id})`
    : undefined;

function orderOut(o: MaterialsOrder): ApiOrder {
  return {
    id: o.id,
    kind: o.kind,
    checkoutId: o.checkoutId,
    status: o.status,
    deliveryMode: o.deliveryMode,
    acceptBy: o.acceptBy,
    promisedDate: o.promisedDate,
    city: o.city,
    pincode: o.pincode,
    placeOfSupply: o.siteStateCode,
    interstate: o.interstate,
    lines: o.lines.map((l) => ({
      lineNo: l.lineNo,
      sku: l.sku,
      description: l.description,
      hsn: l.hsn,
      unit: l.unit,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
      taxablePaise: l.taxablePaise,
      gstRateBps: l.gstRateBps,
      gstPaise: l.gstPaise,
      totalPaise: l.totalPaise,
    })),
    taxablePaise: o.taxablePaise,
    gstPaise: o.gstPaise,
    amountPaise: o.amountPaise,
    invoiceNumber: o.invoiceNumber,
    createdAt: o.createdAt,
    confirmedAt: o.confirmedAt,
    dispatchedAt: o.dispatchedAt,
    deliveredAt: o.deliveredAt,
    updatedAt: o.updatedAt,
  };
}

/** K5: the API's terms as Commerce's patch takes them. */
const patchOf = (change: OfferChange): OfferPatch => ({
  stock: change.onHand,
  pricePaise: change.pricePaise,
  mrpPaise: change.mrpPaise,
});

/** Commerce's save as the API answers it: the first term kept out, if any (offers.md §3.1). */
const setResult = (saved: SaveResult): SetResult => ({
  outcome: saved.outcome === 'unchanged' ? 'unchanged' : 'updated',
  stale: saved.stale[0] ?? null,
});

export function sellerApiPorts(deps: {
  db: Db;
  commerce: Commerce;
  commercePorts: CommercePorts;
  catalogue: CatalogueService;
  money: MoneyGateway | undefined;
}): SellerApiPorts {
  const { db, commerce, commercePorts, catalogue } = deps;

  /** Offers with their SKU, title and location code; city-wide ones are not the API's. */
  async function offersOut(rows: readonly Offer[]): Promise<ApiOffer[]> {
    const located = rows.filter((r): r is Offer & { locationId: string } => r.locationId !== null);
    const [facts, locations] = await Promise.all([
      catalogue.variantFacts([...new Set(located.map((r) => r.variantId))]),
      commerce.locations.byIds(located.map((r) => r.locationId)),
    ]);
    const byVariant = new Map(facts.map((f) => [f.id, f]));
    return located.flatMap((r) => {
      const variant = byVariant.get(r.variantId);
      const location = locations.get(r.locationId);
      if (!variant || !location || location.sellerOrgId !== r.sellerOrgId) return [];
      return [
        {
          id: r.id,
          variantId: r.variantId,
          sku: variant.sku,
          title: variant.title,
          locationId: r.locationId,
          locationCode: location.code,
          pricePaise: r.pricePaise,
          mrpPaise: r.mrpPaise,
          unit: r.unit,
          status: r.status,
          stockTracked: r.stockTracked,
          onHand: r.stockOnHand,
          reserved: r.stockReserved,
          stockObservedAt: r.stockObservedAt,
          updatedAt: r.updatedAt,
        },
      ];
    });
  }

  async function offerRow(sellerOrgId: string, offerId: string): Promise<Offer | undefined> {
    const [row] = await db
      .select()
      .from(commercePriceItems)
      .where(
        and(
          eq(commercePriceItems.id, offerId),
          eq(commercePriceItems.sellerOrgId, sellerOrgId),
          isNotNull(commercePriceItems.locationId),
        ),
      );
    return row;
  }

  async function locationByCode(sellerOrgId: string, code: string) {
    return (await commerce.locations.list(sellerOrgId)).find(
      (l) => l.code === code.trim().toUpperCase(),
    );
  }

  async function orderRow(sellerOrgId: string, orderId: string) {
    const [row] = await db
      .select()
      .from(materialsOrders)
      .where(
        and(
          eq(materialsOrders.id, orderId),
          eq(materialsOrders.sellerOrgId, sellerOrgId),
          eq(materialsOrders.kind, 'marketplace'),
          inArray(materialsOrders.status, [...SELLER_VISIBLE]),
        ),
      );
    return row;
  }

  return {
    offers: {
      async page(sellerOrgId, query) {
        const location = query.locationCode
          ? await locationByCode(sellerOrgId, query.locationCode)
          : undefined;
        if (query.locationCode && !location) return [];
        const variantId = query.sku
          ? (await commercePorts.variantIdsBySku([query.sku])).get(query.sku)
          : undefined;
        if (query.sku && !variantId) return [];
        const rows = await db
          .select()
          .from(commercePriceItems)
          .where(
            and(
              eq(commercePriceItems.sellerOrgId, sellerOrgId),
              isNotNull(commercePriceItems.locationId),
              location ? eq(commercePriceItems.locationId, location.id) : undefined,
              variantId ? eq(commercePriceItems.variantId, variantId) : undefined,
              query.updatedSince
                ? gte(commercePriceItems.updatedAt, query.updatedSince)
                : undefined,
              afterRow(commercePriceItems.updatedAt, commercePriceItems.id, query.after),
            ),
          )
          .orderBy(asc(commercePriceItems.updatedAt), asc(commercePriceItems.id))
          .limit(query.limit);
        return offersOut(rows);
      },

      async get(sellerOrgId, offerId) {
        const row = await offerRow(sellerOrgId, offerId);
        return row ? (await offersOut([row]))[0] : undefined;
      },

      async bySku(sellerOrgId, sku, locationCode) {
        const location = await locationByCode(sellerOrgId, locationCode);
        const variantId = (await commercePorts.variantIdsBySku([sku])).get(sku);
        if (!location || !variantId) return undefined;
        const [row] = await db
          .select()
          .from(commercePriceItems)
          .where(
            and(
              eq(commercePriceItems.sellerOrgId, sellerOrgId),
              eq(commercePriceItems.locationId, location.id),
              eq(commercePriceItems.variantId, variantId),
            ),
          );
        return row ? (await offersOut([row]))[0] : undefined;
      },

      async atLocation(sellerOrgId, locationId) {
        return offersOut(await commerce.offers.list({ sellerOrgId, locationId }));
      },

      async location(sellerOrgId, locationId) {
        const found = (await commerce.locations.byIds([locationId])).get(locationId);
        if (!found || found.sellerOrgId !== sellerOrgId) return undefined;
        return { id: found.id, code: found.code, status: found.status };
      },

      async set(sellerOrgId, offerId, change, actor, via) {
        // K5: merged into the offer's row under its lock, inside Commerce's transaction;
        // offers.md §3.1: a term seen before the offer's own is kept out.
        const write = { source: via.source, observedAt: change.observedAt };
        return setResult(
          await commerce.offers.patch(sellerOrgId, offerId, patchOf(change), actor, write),
        );
      },

      async prepareSet(sellerOrgId, offerId, source) {
        // The reads now, before the batch's transaction (offers.md §3.1); the save in it.
        const target = await commerce.offers.preparePatch(sellerOrgId, offerId);
        return async (tx, change, actor) => {
          const write = { source, observedAt: change.observedAt };
          return setResult(
            await commerce.offers.patchPrepared(tx, target, patchOf(change), actor, write),
          );
        };
      },
    },

    // offers.md §3.1: the API's and Tally's runs, beside the file's and the counter's.
    syncs: {
      record: (exec, sellerOrgId, connector, failure) =>
        commerce.stockSyncs.record(sellerOrgId, connector, failure, exec),
    },

    orders: {
      async page(sellerOrgId, query) {
        const statuses = query.status
          ? SELLER_VISIBLE.filter((s) => s === query.status)
          : [...SELLER_VISIBLE];
        if (statuses.length === 0) return [];
        const rows = await db
          .select()
          .from(materialsOrders)
          .where(
            and(
              eq(materialsOrders.sellerOrgId, sellerOrgId),
              eq(materialsOrders.kind, 'marketplace'),
              inArray(materialsOrders.status, statuses as OrderStatus[]),
              query.updatedSince ? gte(materialsOrders.updatedAt, query.updatedSince) : undefined,
              afterRow(materialsOrders.updatedAt, materialsOrders.id, query.after),
            ),
          )
          .orderBy(asc(materialsOrders.updatedAt), asc(materialsOrders.id))
          .limit(query.limit);
        return rows.map(orderOut);
      },

      async get(sellerOrgId, orderId) {
        const row = await orderRow(sellerOrgId, orderId);
        return row ? orderOut(row) : undefined;
      },

      async accept(sellerOrgId, orderId, promisedDate, actor) {
        const order = await commerce.sellerOrders.ofSeller(sellerOrgId, orderId);
        await commerce.sellerOrders.accept(order, { promisedDate }, actor);
        const row = await orderRow(sellerOrgId, orderId);
        if (!row) throw new AppError('NOT_FOUND', 404, 'No such order.');
        return orderOut(row);
      },
    },

    tally: {
      async invoices(sellerOrgId, from, to, limit) {
        const rows = await db
          .select()
          .from(materialsOrders)
          .where(
            and(
              eq(materialsOrders.sellerOrgId, sellerOrgId),
              isNotNull(materialsOrders.invoiceNumber),
              gte(materialsOrders.dispatchedAt, from),
              lt(materialsOrders.dispatchedAt, to),
            ),
          )
          .orderBy(asc(materialsOrders.dispatchedAt), asc(materialsOrders.id))
          .limit(limit);
        return rows.map((o) => ({
          id: o.id,
          checkoutId: o.checkoutId,
          invoiceNumber: o.invoiceNumber!,
          dispatchedAt: o.dispatchedAt!,
          interstate: o.interstate,
          amountPaise: o.amountPaise,
          taxablePaise: o.taxablePaise,
          lineGstPaise: o.lines.map((l) => BigInt(l.gstPaise)),
          ...levyColumns(o.lines),
        }));
      },

      async counterBills(sellerOrgId, from, to, limit) {
        const rows = await db
          .select()
          .from(posBills)
          .where(
            and(
              eq(posBills.sellerOrgId, sellerOrgId),
              gte(posBills.billedAt, from),
              lt(posBills.billedAt, to),
            ),
          )
          .orderBy(asc(posBills.billedAt), asc(posBills.number))
          .limit(limit);
        return rows.map((b) => ({
          id: b.id,
          number: b.number,
          billedAt: b.billedAt,
          taxablePaise: b.taxablePaise,
          cgstPaise: b.cgstPaise,
          sgstPaise: b.sgstPaise,
          totalPaise: b.totalPaise,
          tenders: b.tenders.map((t) => ({ method: t.method, amountPaise: BigInt(t.amountPaise) })),
        }));
      },

      async counterCreditNotes(sellerOrgId, from, to, limit) {
        const rows = await db
          .select({ note: posReturns, billNumber: posBills.number })
          .from(posReturns)
          .innerJoin(posBills, eq(posBills.id, posReturns.billId))
          .where(
            and(
              eq(posReturns.sellerOrgId, sellerOrgId),
              gte(posReturns.createdAt, from),
              lt(posReturns.createdAt, to),
            ),
          )
          .orderBy(asc(posReturns.createdAt), asc(posReturns.number))
          .limit(limit);
        return rows.map(({ note, billNumber }) => ({
          id: note.id,
          number: note.number,
          billNumber,
          createdAt: note.createdAt,
          taxablePaise: note.taxablePaise,
          cgstPaise: note.cgstPaise,
          sgstPaise: note.sgstPaise,
          totalPaise: note.totalPaise,
          refundMethod: note.refundMethod,
        }));
      },

      async statement(sellerOrgId, month) {
        if (!deps.money) {
          throw new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payouts are unavailable just now.');
        }
        const s = await deps.money.statement(sellerOrgId, month);
        const paise = (m: { amountPaise: string }) => BigInt(m.amountPaise);
        return {
          releases: s.releases.map((r) => ({
            holdId: r.holdId,
            purpose: r.purpose,
            purposeRef: r.purposeRef,
            part: r.part,
            releasedAt: new Date(r.releasedAt),
            commissionPaise: paise(r.commission),
            commissionGstPaise: paise(r.commissionGst),
            tdsPaise: paise(r.tds),
            tcsPaise: paise(r.tcs),
          })),
          payouts: s.payouts.map((p) => ({
            id: p.id,
            amountPaise: paise(p.amount),
            status: p.status,
            settledAt: p.settledAt ? new Date(p.settledAt) : null,
          })),
        };
      },
    },
  };
}

/** An order's levies besides GST by return column (R3-16), only when a line bears one. */
function levyColumns(lines: readonly OrderLine[]): {
  levies?: { returnColumn: string; amountPaise: bigint }[];
} {
  const byColumn = new Map<string, bigint>();
  for (const levy of lines.flatMap((l) => l.levies ?? [])) {
    const column = levyColumnOf(levy);
    byColumn.set(column, (byColumn.get(column) ?? 0n) + BigInt(levy.amountPaise));
  }
  return byColumn.size
    ? {
        levies: [...byColumn].map(([returnColumn, amountPaise]) => ({ returnColumn, amountPaise })),
      }
    : {};
}
