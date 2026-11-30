// An RFQ's bids compared line by line and BOQ row by row, and a chosen combination's landed cost
// (docs/design/rfqs.md §10.2, §10.3; plan TD-03). Each bid's answer to a line is priced as
// checkout prices it (its goods, GST at the variant's rate by place of supply, any levy), with its
// validity, its origin, the offer's stock as counted and how fresh the count is (TD-08). Freight is
// never estimated per line: it is quoted by Logistics for the chosen combination, per consignment,
// and shared among that consignment's lines, then a line's landed cost among its BOQ rows. Nothing
// is reserved or written; ordering re-checks everything (§10.4).
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { eq } from 'drizzle-orm';
import { priceGoodsLine } from '../pricing';
import type { SettingsReader } from '../settings';
import { progressOf } from './boq-lineage';
import { ownerOf } from './boq-owners';
import type { BoqLineSource } from './boq-source-rules';
import type { CheckoutPricing, LineProblem, WantedLine } from './checkout-pricing';
import { lineKey, type DeliveryMode } from './checkout-rules';
import {
  availabilityOf,
  landedLines,
  rowSkip,
  type Availability,
  type LandedLine,
  type RfqRowSkip,
} from './rfq-comparison-rules';
import { checkChoices } from './rfq-rules';
import type { Rfqs } from './rfqs';
import { commerceBoqImports } from './schema-boqs';
import type { Rfq, RfqBid, RfqBidLine, RfqLine } from './schema-rfqs';
import { stockFreshnessLimits } from './settings';
import { stockFreshness, type StockFreshness } from './stock-rules';

/** One bid's answer to one line, priced as checkout would price it alone (no freight). */
export interface CompareOption {
  bid: RfqBid;
  answer: RfqBidLine;
  /** Before GST, GST, levies besides GST, and the goods with them; null while untaxable. */
  taxablePaise: bigint | null;
  gstPaise: bigint | null;
  levyPaise: bigint | null;
  goodsPaise: bigint | null;
  /** Where it ships from: the offer's pickup address' city, or its city. */
  originCity: string | null;
  availability: Availability;
  stockFreshness: StockFreshness | null;
  /** Why checkout would refuse this answer now (`out_of_stock`, `offer_withdrawn`, …). */
  problems: LineProblem[];
  /** Past its validity (R4): not to be chosen; the seller may renew it while the RFQ is open. */
  expired: boolean;
  /** Submitted, within its validity and without a problem: it may be chosen. */
  choosable: boolean;
}

/** A BOQ row of the RFQ's BOQ: on a line, or why not (§10.2: nothing is left out unseen). */
export interface CompareRow {
  boqId: string;
  rowNo: number;
  item: string;
  quantity: string | null;
  unit: string | null;
  room: string | null;
  lineNo: number | null;
  reason: RfqRowSkip | 'not_asked' | null;
}

export interface Comparison {
  lines: { line: RfqLine; sources: BoqLineSource[]; options: CompareOption[] }[];
  rows: CompareRow[];
}

export interface QuotedLine extends LandedLine {
  bid: RfqBid;
  answer: RfqBidLine;
  quantity: number;
  consignmentKey: string;
  taxablePaise: bigint;
  gstPaise: bigint;
  goodsPaise: bigint;
}

export interface QuotedConsignment {
  key: string;
  sellerOrgId: string;
  locationId: string | null;
  deliveryMode: DeliveryMode;
  freightPaise: bigint;
  freightGstPaise: bigint;
  promisedDate: string | null;
  lineNos: number[];
}

/** A combination of bids priced for the RFQ's site: ready, or each line's problems. */
export type Quote =
  | {
      ready: true;
      lines: QuotedLine[];
      consignments: QuotedConsignment[];
      totals: {
        taxablePaise: bigint;
        gstPaise: bigint;
        goodsPaise: bigint;
        freightPaise: bigint;
        freightGstPaise: bigint;
        totalPaise: bigint;
      };
    }
  | {
      ready: false;
      problems: { lineNo: number; bidId: string; problems: LineProblem[] }[];
    };

export function createRfqComparison(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  pricing: CheckoutPricing;
  rfqs: Rfqs;
}) {
  const { db, clock, settings, pricing, rfqs } = deps;

  /** The RFQ's BOQ rows, when the RFQ was made from a BOQ still there and owned alike. */
  async function boqRows(rfq: Rfq, onLine: ReadonlyMap<number, number>): Promise<CompareRow[]> {
    if (rfq.boqId === null) return [];
    const [boq] = await db
      .select()
      .from(commerceBoqImports)
      .where(eq(commerceBoqImports.id, rfq.boqId));
    const sameOwner =
      boq !== undefined &&
      boq.buyerOrgId === rfq.buyerOrgId &&
      (boq.buyerOrgId !== null || boq.customerId === rfq.customerId);
    if (!sameOwner) return [];
    const progress = await progressOf(db, ownerOf(boq), boq.id);
    return boq.rows.map((row) => {
      const lineNo = onLine.get(row.rowNo) ?? null;
      return {
        boqId: boq.id,
        rowNo: row.rowNo,
        item: row.item,
        quantity: row.quantity,
        unit: row.unit,
        room: row.room,
        lineNo,
        reason:
          lineNo !== null ? null : (rowSkip(row, progress.get(row.rowNo), false) ?? 'not_asked'),
      };
    });
  }

  return {
    /** §10.2: every line's bids, priced alone, with their validity, origin and stock. */
    async compare(rfq: Rfq): Promise<Comparison> {
      const { lines, bids, sources } = await rfqs.view(rfq);
      const quantityOf = new Map(lines.map((l) => [l.lineNo, l.quantity]));
      const answers = bids.flatMap((bid) =>
        bid.lines.filter((a) => quantityOf.has(a.lineNo)).map((answer) => ({ bid, answer })),
      );
      const site = await pricing.site(rfq.customerId, rfq.addressId);
      const resolved = await pricing.resolve(
        await rfqs.buyerOf(rfq),
        answers.map(({ answer }): WantedLine => ({
          variantId: answer.variantId,
          offerId: answer.offerId,
          quantity: quantityOf.get(answer.lineNo)!,
          unitPricePaise: BigInt(answer.unitPricePaise),
        })),
        site,
      );
      const now = clock.now();
      const limits = stockFreshnessLimits(settings);
      const options = answers.map(({ bid, answer }, i): CompareOption => {
        const r = resolved[i]!;
        const quantity = quantityOf.get(answer.lineNo)!;
        const taxed = r.gstRateBps !== null && !r.problems.includes('tax_rate_missing');
        const priced = taxed
          ? priceGoodsLine({
              unitPaise: BigInt(answer.unitPricePaise),
              quantity,
              gstRateBps: BigInt(r.gstRateBps!),
              interstate: r.seller ? r.seller.gstStateCode !== site.siteStateCode : false,
              ...(r.levies?.length ? { levies: r.levies, uqc: r.offer?.unit } : {}),
            })
          : null;
        const expired = bid.validUntil <= now;
        return {
          bid,
          answer,
          taxablePaise: priced?.taxablePaise ?? null,
          gstPaise: priced?.gstPaise ?? null,
          levyPaise: priced?.levyPaise ?? null,
          goodsPaise: priced?.totalPaise ?? null,
          originCity: r.location?.city ?? r.offer?.city ?? null,
          availability: availabilityOf(r.offer, quantity),
          stockFreshness: r.offer ? stockFreshness(r.offer, limits, now) : null,
          problems: r.problems,
          expired,
          choosable: bid.status === 'submitted' && !expired && r.problems.length === 0,
        };
      });
      const onLine = new Map<number, number>();
      for (const [lineNo, rows] of sources) rows.forEach((s) => onLine.set(s.rowNo, lineNo));
      return {
        lines: lines.map((line) => ({
          line,
          sources: sources.get(line.lineNo) ?? [],
          options: options.filter((o) => o.answer.lineNo === line.lineNo),
        })),
        rows: await boqRows(rfq, onLine),
      };
    },

    /**
     * §10.3: one bid per chosen line priced together for the RFQ's site: the goods, GST, and each
     * consignment's freight as Logistics quotes it for this combination, shared among its lines,
     * then among each line's BOQ rows. Validity is enforced as at ordering (R4): an expired or
     * withdrawn bid is refused (409 `BID_EXPIRED`, `BID_WITHDRAWN`).
     */
    async quote(rfq: Rfq, choices: readonly { lineNo: number; bidId: string }[]): Promise<Quote> {
      const { lines, bids, sources } = await rfqs.view(rfq);
      const byId = new Map(bids.map((b) => [b.id, b]));
      checkChoices(choices, byId, new Set(lines.map((l) => l.lineNo)), clock.now());
      const quantityOf = new Map(lines.map((l) => [l.lineNo, l.quantity]));
      const chosen = choices.map(({ lineNo, bidId }) => {
        const bid = byId.get(bidId)!;
        return { lineNo, bid, answer: bid.lines.find((a) => a.lineNo === lineNo)! };
      });
      const wanted = chosen.map(({ lineNo, answer }): WantedLine => ({
        variantId: answer.variantId,
        offerId: answer.offerId,
        quantity: quantityOf.get(lineNo)!,
        unitPricePaise: BigInt(answer.unitPricePaise),
      }));
      const site = await pricing.site(rfq.customerId, rfq.addressId);
      const cart = await pricing.price(await rfqs.buyerOf(rfq), wanted, site);
      if (!cart.priced) {
        // Only the lines that cannot be bought now: a line without a problem has nothing to say.
        return {
          ready: false,
          problems: chosen
            .map((c, i) => ({
              lineNo: c.lineNo,
              bidId: c.bid.id,
              problems: cart.lines[i]!.problems,
            }))
            .filter((p) => p.problems.length > 0),
        };
      }
      const keys = cart.lines.map((l) =>
        lineKey({ sellerOrgId: l.offer!.sellerOrgId, locationId: l.location?.id ?? null }),
      );
      // Checkout's order lines per consignment, in its order (by variant, stable): each chosen
      // line's own priced line.
      const pricedOf = new Map<number, { taxable: bigint; gst: bigint; total: bigint }>();
      for (const order of cart.priced.orders) {
        const group = chosen
          .map((_, i) => i)
          .filter((i) => keys[i] === order.key)
          .sort((a, b) => wanted[a]!.variantId.localeCompare(wanted[b]!.variantId));
        group.forEach((i, n) => {
          const priced = order.priced.lines[n]!;
          pricedOf.set(i, {
            taxable: BigInt(priced.taxablePaise),
            gst: BigInt(priced.gstPaise),
            total: BigInt(priced.totalPaise),
          });
        });
      }
      const priced = chosen.map((c, i) => ({
        lineNo: c.lineNo,
        consignmentKey: keys[i]!,
        quantity: wanted[i]!.quantity,
        taxablePaise: pricedOf.get(i)!.taxable,
        goodsPaise: pricedOf.get(i)!.total,
        sources: sources.get(c.lineNo) ?? [],
      }));
      const landed = landedLines(
        priced,
        cart.priced.orders.map((o) => ({
          key: o.key,
          freightPaise: o.freightPaise,
          freightGstPaise: o.freightGstPaise,
        })),
      );
      const totals = cart.priced.totals;
      return {
        ready: true,
        lines: chosen.map((c, i) => ({
          ...landed[i]!,
          bid: c.bid,
          answer: c.answer,
          quantity: priced[i]!.quantity,
          consignmentKey: priced[i]!.consignmentKey,
          taxablePaise: priced[i]!.taxablePaise,
          gstPaise: pricedOf.get(i)!.gst,
          goodsPaise: priced[i]!.goodsPaise,
        })),
        consignments: cart.priced.orders.map((o) => ({
          key: o.key,
          sellerOrgId: o.sellerOrgId,
          locationId: o.locationId,
          deliveryMode: o.deliveryMode,
          freightPaise: o.freightPaise,
          freightGstPaise: o.freightGstPaise,
          promisedDate: cart.quotes.get(o.key)?.promisedDate ?? null,
          lineNos: chosen.filter((_, i) => keys[i] === o.key).map((c) => c.lineNo),
        })),
        totals: {
          taxablePaise: totals.taxablePaise,
          gstPaise: totals.gstPaise,
          goodsPaise: totals.goodsPaise,
          freightPaise: totals.freightPaise,
          freightGstPaise: totals.freightGstPaise,
          totalPaise: totals.totalPaise,
        },
      };
    },
  };
}

export type RfqComparison = ReturnType<typeof createRfqComparison>;
