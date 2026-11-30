// TD-03 over HTTP (docs/design/rfqs.md §10): an RFQ made from a BOQ's rows, the RFQ's bids compared
// line by line and BOQ row by row, and the landed cost of a chosen combination. For the RFQ's or
// BOQ's owner only, as B11 says who that is (routes-boqs.ts `withAccess`): the person, or the
// business's members while it is the session's active organisation; anyone else is told it does
// not exist (404). Making the RFQ carries an Idempotency-Key (ADR-0023); comparing and quoting
// write nothing and reserve nothing.
import { idempotent, storedResult } from '@platform/db-kit';
import { IdempotencyHeaders, idempotencyKeyOf, IsoDate, Paise, type ZodApp } from '@platform/http';
import type { Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { z } from 'zod';
import { LINE_PROBLEMS } from './checkout-pricing';
import { DELIVERY_MODES } from './checkout-rules';
import { actorOf, Id } from './dto';
import type { BoqRfqs } from './rfq-boq';
import type { RfqComparison } from './rfq-comparison';
import { AVAILABILITY, RFQ_ROW_SKIPS } from './rfq-comparison-rules';
import { MAX_RFQ_LINES, RFQ_BID_STATUSES, RFQ_STATUSES } from './rfq-rules';
import type { PreparedRfq, Rfqs } from './rfqs';
import { withAccess } from './routes-boqs';
import type { RfqDto } from './routes-rfqs';
import type { Rfq } from './schema-rfqs';
import { STOCK_FRESHNESS } from './stock-rules';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const tags = ['rfqs'];
const When = z.iso.datetime();
const RfqParams = z.object({ id: Id('rfq') });
const BoqParams = z.object({ id: Id('boq') });

const FromBoqBody = z.object({
  addressId: Id('adr'),
  wantedBy: IsoDate,
  note: z.string().trim().max(1000).optional(),
  /** The rows to ask for; without, every row that may be asked for. */
  rowNos: z.array(z.number().int().min(1).max(1000)).min(1).max(1000).optional(),
});

const SourceDto = z.object({
  boqId: z.string(),
  rowNo: z.number().int(),
  quantity: z.number().int(),
});

const RowSkip = z.enum([...RFQ_ROW_SKIPS, 'variant_unavailable']);

const CompareDto = z.object({
  rfqId: z.string(),
  status: z.enum(RFQ_STATUSES),
  /** It takes bids and orders now. */
  open: z.boolean(),
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      description: z.string(),
      variantId: z.string().nullable(),
      quantity: z.number().int(),
      unit: z.string().nullable(),
      sources: z.array(SourceDto),
      /** Each bid's answer, priced alone as checkout would (no freight: that is the quote's). */
      options: z.array(
        z.object({
          bidId: z.string(),
          bidVersion: z.number().int(),
          sellerOrgId: z.string(),
          sellerName: z.string(),
          status: z.enum(RFQ_BID_STATUSES),
          validUntil: When,
          /** Past its validity (R4): it cannot be chosen until the seller renews it. */
          expired: z.boolean(),
          /** Submitted, valid and without a problem now. */
          choosable: z.boolean(),
          offerId: z.string(),
          /** Per unit, before GST. */
          unitPricePaise: Paise,
          /** Before GST, GST, other levies, and the goods with them; null while untaxable. */
          taxablePaise: Paise.nullable(),
          gstPaise: Paise.nullable(),
          levyPaise: Paise.nullable(),
          goodsPaise: Paise.nullable(),
          deliveryBy: IsoDate,
          /** Where it ships from. */
          originCity: z.string().nullable(),
          /** The offer's stock as last counted, never a reservation (TD-08). */
          availability: z.enum(AVAILABILITY),
          stockFreshness: z.enum(STOCK_FRESHNESS).nullable(),
          /** Why ordering it now would be refused (`out_of_stock`, `offer_withdrawn`, …). */
          problems: z.array(z.enum(LINE_PROBLEMS)),
        }),
      ),
    }),
  ),
  /** Every row of the BOQ it was made from: on a line, or why not (none when typed in). */
  rows: z.array(
    z.object({
      boqId: z.string(),
      rowNo: z.number().int(),
      item: z.string(),
      quantity: z.string().nullable(),
      unit: z.string().nullable(),
      room: z.string().nullable(),
      lineNo: z.number().int().nullable(),
      reason: z.enum([...RFQ_ROW_SKIPS, 'not_asked']).nullable(),
    }),
  ),
});

const QuoteBody = z.object({
  choices: z
    .array(z.object({ lineNo: z.number().int().min(1), bidId: Id('rfb') }))
    .min(1)
    .max(MAX_RFQ_LINES),
});

const QuoteDto = z.object({
  /** Every line priced: the totals and `payPaise` are set; else `problems` says why not. */
  ready: z.boolean(),
  problems: z.array(
    z.object({
      lineNo: z.number().int(),
      bidId: z.string(),
      problems: z.array(z.enum(LINE_PROBLEMS)),
    }),
  ),
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      bidId: z.string(),
      /** Send it back with the order: a bid changed since is refused (`BID_CHANGED`). */
      bidVersion: z.number().int(),
      sellerOrgId: z.string(),
      sellerName: z.string(),
      offerId: z.string(),
      quantity: z.number().int(),
      unitPricePaise: Paise,
      taxablePaise: Paise,
      gstPaise: Paise,
      goodsPaise: Paise,
      /** The line's share of its consignment's freight and of the freight's GST. */
      freightPaise: Paise,
      freightGstPaise: Paise,
      /** Goods with GST plus its freight share; one unit's, rounded, for reading. */
      landedPaise: Paise,
      unitLandedPaise: Paise,
      consignmentKey: z.string(),
      deliveryBy: IsoDate,
      validUntil: When,
      /** The line's landed cost shared among its BOQ rows by their units. */
      rows: z.array(SourceDto.extend({ landedPaise: Paise })),
    }),
  ),
  consignments: z.array(
    z.object({
      key: z.string(),
      sellerOrgId: z.string(),
      sellerName: z.string(),
      deliveryMode: z.enum(DELIVERY_MODES),
      freightPaise: Paise,
      freightGstPaise: Paise,
      promisedDate: IsoDate.nullable(),
      lineNos: z.array(z.number().int()),
    }),
  ),
  totals: z
    .object({
      taxablePaise: Paise,
      gstPaise: Paise,
      goodsPaise: Paise,
      freightPaise: Paise,
      freightGstPaise: Paise,
      totalPaise: Paise,
    })
    .nullable(),
  /** What ordering this combination now costs: send it as `expectedPayPaise`. */
  payPaise: Paise.nullable(),
});

export interface RfqCompareRouteDeps {
  db: Db;
  clock: Clock;
  rfqs: Rfqs;
  boqRfqs: BoqRfqs;
  comparison: RfqComparison;
  names: (orgIds: readonly string[]) => Promise<Map<string, string>>;
  /** A new RFQ as `GET /v1/rfqs/:id` would answer it, from what was prepared; and its schema. */
  newRfqOut: (rfq: Rfq, prepared: PreparedRfq) => z.infer<typeof RfqDto>;
  rfqDto: typeof RfqDto;
}

const money = (v: bigint | null) => (v === null ? null : String(v));

export function registerRfqCompareRoutes(app: ZodApp, deps: RfqCompareRouteDeps): void {
  const { db, clock, rfqs, boqRfqs, comparison, names } = deps;
  const nameIn = (nameOf: Map<string, string>, orgId: string) => nameOf.get(orgId) ?? 'A seller';

  app.post(
    '/v1/boqs/:id/rfq',
    {
      config: USER,
      schema: {
        operationId: 'rfqFromBoq',
        tags,
        params: BoqParams,
        headers: IdempotencyHeaders,
        /**
         * §10.1, for those who prepare the BOQ (404 otherwise): its rows as SKU lines, one per
         * product, owned as the BOQ is. 409 `NOTHING_TO_ASK` (with `skipped`), `BOQ_CHANGED`;
         * 422 `RFQ_INVALID`, `SITE_NOT_FOUND`, `CONTEXT_INVALID` (its site closed).
         */
        body: FromBoqBody,
        response: {
          201: z.object({
            rfq: deps.rfqDto,
            skipped: z.array(z.object({ rowNo: z.number().int(), code: RowSkip })),
            remaining: z.array(z.number().int()),
          }),
        },
      },
    },
    async (request, reply) =>
      withAccess(request, async (access) => {
        const actor = actorOf(request);
        const scope = `rfqFromBoq:${actor.id}:${request.params.id}`;
        const key = idempotencyKeyOf(request);
        const replayed = await storedResult<{
          rfq: z.infer<typeof RfqDto>;
          skipped: { rowNo: number; code: z.infer<typeof RowSkip> }[];
          remaining: number[];
        }>(db, { scope, key, request: request.body });
        if (replayed) return reply.code(201).send(replayed.body);
        const prepared = await boqRfqs.prepare(access, request.params.id, request.body);
        const result = await idempotent(
          db,
          { scope, key, request: request.body, clock },
          async (tx) => {
            const rfq = await boqRfqs.commit(tx, prepared, access, actor);
            return {
              status: 201,
              body: {
                rfq: deps.newRfqOut(rfq, prepared.rfq),
                skipped: prepared.skipped,
                remaining: prepared.remaining,
              },
            };
          },
        );
        return reply.code(201).send(result.body);
      }),
  );

  app.get(
    '/v1/rfqs/:id/comparison',
    {
      config: USER,
      schema: {
        operationId: 'compareRfq',
        tags,
        params: RfqParams,
        response: { 200: CompareDto },
      },
    },
    async (request) =>
      withAccess(request, async (access) => {
        const rfq = await rfqs.ofAccess(access, request.params.id, 'read');
        const seen = await comparison.compare(rfq);
        const nameOf = await names(
          seen.lines.flatMap((l) => l.options.map((o) => o.bid.sellerOrgId)),
        );
        return {
          rfqId: rfq.id,
          status: rfq.status,
          open: rfq.status === 'open' && rfq.closesAt > clock.now(),
          lines: seen.lines.map(({ line, sources, options }) => ({
            lineNo: line.lineNo,
            description: line.description,
            variantId: line.variantId,
            quantity: line.quantity,
            unit: line.unit,
            sources,
            options: options.map((o) => ({
              bidId: o.bid.id,
              bidVersion: o.bid.version,
              sellerOrgId: o.bid.sellerOrgId,
              sellerName: nameIn(nameOf, o.bid.sellerOrgId),
              status: o.bid.status,
              validUntil: o.bid.validUntil.toISOString(),
              expired: o.expired,
              choosable: o.choosable,
              offerId: o.answer.offerId,
              unitPricePaise: o.answer.unitPricePaise,
              taxablePaise: money(o.taxablePaise),
              gstPaise: money(o.gstPaise),
              levyPaise: money(o.levyPaise),
              goodsPaise: money(o.goodsPaise),
              deliveryBy: o.answer.deliveryBy,
              originCity: o.originCity,
              availability: o.availability,
              stockFreshness: o.stockFreshness,
              problems: o.problems,
            })),
          })),
          rows: seen.rows,
        };
      }),
  );

  app.post(
    '/v1/rfqs/:id/quote',
    {
      config: USER,
      schema: {
        operationId: 'quoteRfq',
        tags,
        params: RfqParams,
        /**
         * §10.3: one bid per chosen line, priced together for the site, nothing reserved. 409
         * `BID_EXPIRED`, `BID_WITHDRAWN`, `BID_NOT_OPEN`; 422 `CHOICE_INVALID`, `CART_INVALID`.
         */
        body: QuoteBody,
        response: { 200: QuoteDto },
      },
    },
    async (request) =>
      withAccess(request, async (access) => {
        const rfq = await rfqs.ofAccess(access, request.params.id, 'read');
        const quote = await comparison.quote(rfq, request.body.choices);
        if (!quote.ready) {
          return {
            ready: false,
            problems: quote.problems,
            lines: [],
            consignments: [],
            totals: null,
            payPaise: null,
          };
        }
        const nameOf = await names(quote.consignments.map((c) => c.sellerOrgId));
        const t = quote.totals;
        return {
          ready: true,
          problems: [],
          lines: quote.lines.map((l) => ({
            lineNo: l.lineNo,
            bidId: l.bid.id,
            bidVersion: l.bid.version,
            sellerOrgId: l.bid.sellerOrgId,
            sellerName: nameIn(nameOf, l.bid.sellerOrgId),
            offerId: l.answer.offerId,
            quantity: l.quantity,
            unitPricePaise: l.answer.unitPricePaise,
            taxablePaise: String(l.taxablePaise),
            gstPaise: String(l.gstPaise),
            goodsPaise: String(l.goodsPaise),
            freightPaise: String(l.freightPaise),
            freightGstPaise: String(l.freightGstPaise),
            landedPaise: String(l.landedPaise),
            unitLandedPaise: String(l.unitLandedPaise),
            consignmentKey: l.consignmentKey,
            deliveryBy: l.answer.deliveryBy,
            validUntil: l.bid.validUntil.toISOString(),
            rows: l.rows.map((r) => ({ ...r, landedPaise: String(r.landedPaise) })),
          })),
          consignments: quote.consignments.map((c) => ({
            key: c.key,
            sellerOrgId: c.sellerOrgId,
            sellerName: nameIn(nameOf, c.sellerOrgId),
            deliveryMode: c.deliveryMode,
            freightPaise: String(c.freightPaise),
            freightGstPaise: String(c.freightGstPaise),
            promisedDate: c.promisedDate,
            lineNos: c.lineNos,
          })),
          totals: {
            taxablePaise: String(t.taxablePaise),
            gstPaise: String(t.gstPaise),
            goodsPaise: String(t.goodsPaise),
            freightPaise: String(t.freightPaise),
            freightGstPaise: String(t.freightGstPaise),
            totalPaise: String(t.totalPaise),
          },
          payPaise: String(t.totalPaise),
        };
      }),
  );
}
