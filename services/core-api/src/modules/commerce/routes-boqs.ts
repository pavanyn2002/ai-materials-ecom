// BOQ imports over HTTP (docs/design/boq.md §4): the buyer makes a BOQ from rows (a large upload
// in batches, each row with its source: TD-02), a template, a board, or their own PDF read by the
// AI into draft rows (B9), reviews, fixes and corrects its rows, asks the AI about the rest, and
// puts it in the cart in batches the cart can hold. A BOQ is the buyer's own, or a business's
// (B11): made for the session's active organisation by a member who prepares its purchases, read by
// its members, perhaps for one of its sites. Anyone else's BOQ is 404. Making one carries an
// Idempotency-Key (a PDF's BOQ, one per file); a later batch names its first row, so a retried
// batch is taken once.
import { refreshPrincipal, requirePrincipal } from '@platform/authz';
import { idempotent, storedResult } from '@platform/db-kit';
import {
  type FastifyRequest,
  IdempotencyHeaders,
  idempotencyKeyOf,
  IsoDate,
  type ZodApp,
} from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { z } from 'zod';
import { aiAnswer, aiAnswerSchema } from '../ai';
import type { SettingsReader } from '../settings';
import {
  BOQ_SOURCES,
  BOQ_STATUSES,
  CONVERSIONS,
  MATCH_SOURCES,
  MATCH_STATUSES,
  MAX_BOQ_NAME,
  BOQ_ROWS_CEILING,
  type BoqRow,
  type BoqVariant,
} from './boq-rules';
import {
  BOQ_CELL_LIMITS,
  BOQ_PDF_PAGE_CEILING,
  REVIEW_FLAGS,
  ROW_PROGRESS,
  type RowProgress,
} from './boq-source-rules';
import { ownerFor, type BoqAccess } from './boq-owners';
import type { Boqs } from './boqs';
import { actorOf, Id, When } from './dto';
import { PO_PROGRESS } from './purchase-order-rules';
import type { PurchaseOrders, RowOrder } from './purchase-orders';
import { LINE_QUANTITY_CEILING } from './rules';
import { BOQ_PDF_READS } from './settings';
import type { BoqCorrectionRow, BoqImport } from './schema-boqs';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
/**
 * R2-70 (AI-2): the AI assist per person, as the other AI routes are; the daily quota (B3) is per
 * person too, so this bounds a burst, and the quota the day.
 */
const BOQ_ASSISTS_PER_HOUR = 30;
const perPerson = (request: FastifyRequest) =>
  request.principal && 'userId' in request.principal ? request.principal.userId : request.ip;
const AI_LIMIT = { max: BOQ_ASSISTS_PER_HOUR, timeWindow: '1 hour', keyGenerator: perPerson };
const tags = ['boqs'];

/**
 * B11: who acts, and what their active organisation lets them do with its purchases (the session's
 * permissions are that organisation's).
 */
export function boqAccessOf(request: FastifyRequest): BoqAccess {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') return { customerId: actorOf(request).id, org: null };
  const org = principal.activeOrg;
  return {
    customerId: principal.userId,
    org: org
      ? {
          id: org.id,
          read: principal.permissions.includes('org:purchases:read'),
          prepare: principal.permissions.includes('org:purchases:prepare'),
        }
      : null,
  };
}

const sameAccess = (a: BoqAccess, b: BoqAccess) =>
  a.org?.id === b.org?.id && a.org?.read === b.org?.read && a.org?.prepare === b.org?.prepare;

/**
 * B11: `work` as the session may act. A business's BOQ is refused (404, 403) to a cached session
 * that predates its switch to the business, its role there or a new membership; so a refused
 * call looks at the session once more past the cache and, when it acts otherwise now, runs again.
 * Every refusal comes before anything is written.
 */
export async function withAccess<T>(
  request: FastifyRequest,
  work: (access: BoqAccess) => Promise<T>,
): Promise<T> {
  const first = boqAccessOf(request);
  try {
    return await work(first);
  } catch (error) {
    const refused = error instanceof AppError && (error.status === 404 || error.status === 403);
    if (!refused || !(await refreshPrincipal(request))) throw error;
    const fresh = boqAccessOf(request);
    if (sameAccess(first, fresh)) throw error;
    return work(fresh);
  }
}

/** B11: for whom a new BOQ is made; nothing named, the buyer's own. */
const Ownership = {
  /** The business it is for: the session's active organisation (403 when it may not prepare). */
  orgId: Id('org').optional(),
  /** One of that business's open sites (purchasing.md P2); 422 `CONTEXT_INVALID` otherwise. */
  contextId: Id('pcx').optional(),
};

const BoqParams = z.object({ id: Id('boq') });
const RowParams = BoqParams.extend({ rowNo: z.coerce.number().int().min(1).max(BOQ_ROWS_CEILING) });
const Text = (max: number) => z.string().trim().max(max);
const L = BOQ_CELL_LIMITS;

/** B6: the five columns as written; a correction never changes them. */
const Cells = z.object({
  item: Text(L.item).optional(),
  size: Text(L.size).optional(),
  quantity: Text(L.quantity).optional(),
  unit: Text(L.unit).optional(),
  room: Text(L.room).optional(),
});

/** B6: where a row came from: a sheet's line, a file's line, or a PDF draft's page (B9). */
const SourceInput = z.object({
  /** The workbook sheet's name; null for a CSV, a paste or a PDF. */
  sheet: Text(100).nullable(),
  line: z.number().int().min(1).max(1_000_000).nullable(),
  page: z.number().int().min(1).max(BOQ_PDF_PAGE_CEILING).nullable(),
  cells: Cells,
  /** The quantity was a number cell, not text: B7 reads written text only. */
  quantityIsNumber: z.boolean().optional(),
  /** A PDF draft row's confidence (B9), in basis points. */
  confidenceBps: z.number().int().min(0).max(10_000).optional(),
});

const RowInput = z.object({
  item: Text(L.item),
  size: Text(L.size).optional(),
  /**
   * A decimal as given, e.g. `120.5`; checked as a positive quantity (422 `BOQ_INVALID`). Only a
   * row with a `source` may leave it out: a heading, or a quantity written ambiguously (B7).
   */
  quantity: Text(L.quantity).optional(),
  unit: Text(L.unit).optional(),
  room: Text(L.room).optional(),
  source: SourceInput.optional(),
});

const BoqBody = z.object({
  name: Text(MAX_BOQ_NAME),
  /**
   * One of `rows`, `templateKey` or `boardId` (422 `BOQ_INVALID`). Uploaded rows come at most
   * `commerce.boq.batch_rows` at a time: the first batch here, the rest through `…/rows`.
   */
  rows: z.array(RowInput).max(BOQ_ROWS_CEILING).optional(),
  templateKey: Text(100).optional(),
  boardId: Id('brd').optional(),
  /** The upload's total rows when it comes in batches (B6); at most `commerce.boq.max_rows`. */
  expectedRows: z.number().int().min(1).max(BOQ_ROWS_CEILING).optional(),
  /** The uploaded file: a `boq_source` upload of the buyer's, kept with the BOQ (B6). */
  sourceMediaId: Id('med').optional(),
  ...Ownership,
});

/** B9: a BOQ read by the AI from the buyer's own PDF. */
const PdfBody = z.object({
  name: Text(MAX_BOQ_NAME),
  /** The buyer's own `boq_source` upload, a PDF; kept with the BOQ (B6). */
  sourceMediaId: Id('med'),
  ...Ownership,
});

const BatchBody = z.object({
  /** The batch's first row: the rows kept + 1 (a retried batch's own start is taken once). */
  fromRowNo: z.number().int().min(1).max(BOQ_ROWS_CEILING),
  rows: z.array(RowInput).min(1).max(BOQ_ROWS_CEILING),
});

/** B7: the values to correct; an empty or null optional field clears it. */
const CorrectionBody = z
  .object({
    item: Text(L.item),
    size: Text(L.size).nullable(),
    quantity: Text(L.quantity),
    unit: Text(L.unit).nullable(),
    room: Text(L.room).nullable(),
  })
  .partial();

const FixBody = z.object({
  /** A candidate or any variant on sale. */
  variantId: Id('var').optional(),
  leftOut: z.literal(true).optional(),
  /** What goes in the cart, in the variant's selling unit. */
  quantity: z.number().int().min(1).max(LINE_QUANTITY_CEILING).optional(),
});

const CartBody = z.object({
  city: Text(100).min(2),
  pincode: z
    .string()
    .regex(/^[1-9]\d{5}$/, 'six digits')
    .optional(),
  /** These rows only (B5); by default every matched row not yet ordered (B8). */
  rowNos: z
    .array(z.number().int().min(1).max(BOQ_ROWS_CEILING))
    .min(1)
    .max(BOQ_ROWS_CEILING)
    .optional(),
});

const CardDto = z.object({
  variantId: z.string(),
  sku: z.string(),
  title: z.string(),
  brand: z.string(),
  productSlug: z.string(),
});

const Fields = z
  .object({
    item: z.string().nullable(),
    size: z.string().nullable(),
    quantity: z.string().nullable(),
    unit: z.string().nullable(),
    room: z.string().nullable(),
  })
  .partial();

const RowDto = z.object({
  /** The row's stable source id (B6): never renumbered; order lines name it (B8). */
  rowNo: z.number().int(),
  item: z.string(),
  size: z.string().nullable(),
  /** Null while it waits for review (a heading, an ambiguous decimal: B7). */
  quantity: z.string().nullable(),
  unit: z.string().nullable(),
  room: z.string().nullable(),
  /** B6: its sheet and line (or PDF page) and its cells as written; null before TD-02. */
  source: z
    .object({
      sheet: z.string().nullable(),
      line: z.number().int().nullable(),
      page: z.number().int().nullable(),
      cells: Fields,
      confidenceBps: z.number().int().nullable(),
    })
    .nullable(),
  /** B7: what to review; `ambiguous_decimal`, `heading` and `pdf_draft` hold it out of the cart. */
  review: z.array(z.enum(REVIEW_FLAGS)),
  /** B7: each correction, oldest first: the fields changed, before and after. */
  corrections: z.array(
    z.object({ before: Fields, after: Fields, actorId: z.string(), correctedAt: When }),
  ),
  /** B8: in the cart, or bought in a paid order; null when neither yet. */
  progress: z.enum(ROW_PROGRESS).nullable(),
  /**
   * TD-06 (purchasing.md P18): the business's purchase order that bought the row, where its
   * goods stand and the date the supplier promised (need-by.md §7); null unless `ordered` for a
   * business.
   */
  order: z
    .object({
      purchaseOrderId: z.string(),
      number: z.string(),
      progress: z.enum(PO_PROGRESS),
      promisedDate: IsoDate.nullable(),
    })
    .nullable(),
  match: z.object({
    status: z.enum(MATCH_STATUSES),
    variantId: z.string().nullable(),
    source: z.enum(MATCH_SOURCES).nullable(),
    /** An `ai` match is labelled until the buyer confirms it (B2). */
    confirmed: z.boolean(),
    ai: z.object({ callId: z.string(), model: z.string(), promptVersion: z.string() }).nullable(),
  }),
  /** The matched variant; null when none, or when it is no longer on sale. */
  variant: CardDto.nullable(),
  /** Up to five, best first; those no longer on sale are left out. */
  candidates: z.array(CardDto),
  cartQuantity: z.number().int().nullable(),
  conversion: z.enum(CONVERSIONS).nullable(),
  /** B4's working (TD-02): basis, wastage, coverage or pack, and the count before rounding up. */
  conversionDetail: z
    .object({
      basis: z.enum(['area', 'litres', 'count', 'unknown']),
      wastageBps: z.number().int(),
      per: z.string().nullable(),
      perUnit: z.enum(['sqft', 'sqm', 'l']).nullable(),
      container: z.enum(['box', 'roll', 'pack']).nullable(),
      exact: z.string(),
    })
    .nullable(),
});

const Summary = {
  id: z.string(),
  name: z.string(),
  source: z.enum(BOQ_SOURCES),
  sourceRef: z.string().nullable(),
  status: z.enum(BOQ_STATUSES),
  cartedAt: When.nullable(),
  createdAt: When,
  updatedAt: When,
  /** B6: the upload's declared rows while it comes in batches; null when it came whole. */
  expectedRows: z.number().int().nullable(),
  /** B11: the business that owns it; null for the buyer's own. */
  buyerOrgId: z.string().nullable(),
  /** B11: the business's site it is for (purchasing.md P2); null when none. */
  procurementContextId: z.string().nullable(),
};

export const BoqDto = z.object({
  ...Summary,
  /** B6: the uploaded file Media keeps for the buyer; null when none was kept. */
  sourceMediaId: z.string().nullable(),
  rows: z.array(RowDto),
});
const BoqSummaryDto = z.object({
  ...Summary,
  counts: z.object({
    rows: z.number().int(),
    matched: z.number().int(),
    ambiguous: z.number().int(),
    unmatched: z.number().int(),
    leftOut: z.number().int(),
    /** B7: rows waiting for review before they can be carted. */
    toReview: z.number().int(),
  }),
});

const TemplateDto = z.object({
  key: z.string(),
  name: z.string(),
  rooms: z.array(
    z.object({
      room: z.string(),
      rows: z.array(
        z.object({
          item: z.string(),
          size: z.string().optional(),
          quantity: z.string(),
          unit: z.string(),
        }),
      ),
    }),
  ),
});

export interface BoqRouteDeps {
  db: Db;
  clock: Clock;
  boqs: Boqs;
  /** The register: the PDF reads a person may make an hour (B9), read at each request. */
  settings: SettingsReader;
  /** A business's purchase orders over its rows (TD-06); unset, a row names no order. */
  purchaseOrders?: Pick<PurchaseOrders, 'ofBoqRows'> | undefined;
}

const card = (v: BoqVariant) => ({
  variantId: v.variantId,
  sku: v.sku,
  title: v.title,
  brand: v.brand,
  productSlug: v.productSlug,
});

const summary = (b: Omit<BoqImport, 'rows' | 'customerId' | 'version' | 'sourceMediaId'>) => ({
  buyerOrgId: b.buyerOrgId,
  procurementContextId: b.procurementContextId,
  id: b.id,
  name: b.name,
  source: b.source,
  sourceRef: b.sourceRef,
  status: b.status,
  cartedAt: b.cartedAt?.toISOString() ?? null,
  createdAt: b.createdAt.toISOString(),
  updatedAt: b.updatedAt.toISOString(),
  expectedRows: b.expectedRows,
});

/** What the review shows of a row besides itself: its cards, progress and corrections. */
interface RowContext {
  cards: Map<string, BoqVariant>;
  progress: Map<number, RowProgress>;
  orders: Map<number, RowOrder>;
  corrections: Map<number, BoqCorrectionRow[]>;
}

const sourceOut = (r: BoqRow) =>
  r.source
    ? {
        sheet: r.source.sheet,
        line: r.source.line,
        page: r.source.page,
        cells: r.source.cells,
        confidenceBps: r.source.confidenceBps ?? null,
      }
    : null;

function rowOut(r: BoqRow, context: RowContext): z.infer<typeof RowDto> {
  const matched = r.match.variantId ? context.cards.get(r.match.variantId) : undefined;
  return {
    rowNo: r.rowNo,
    item: r.item,
    size: r.size,
    quantity: r.quantity,
    unit: r.unit,
    room: r.room,
    source: sourceOut(r),
    review: r.review ?? [],
    corrections: (context.corrections.get(r.rowNo) ?? []).map((c) => ({
      before: c.before,
      after: c.after,
      actorId: c.actorId,
      correctedAt: c.correctedAt.toISOString(),
    })),
    progress: context.progress.get(r.rowNo) ?? null,
    order:
      context.progress.get(r.rowNo) === 'ordered' ? (context.orders.get(r.rowNo) ?? null) : null,
    match: {
      status: r.match.status,
      variantId: r.match.variantId,
      source: r.match.source,
      confirmed: r.match.confirmed,
      ai: r.match.ai,
    },
    variant: matched ? card(matched) : null,
    candidates: r.match.candidates.flatMap((id) => {
      const v = context.cards.get(id);
      return v ? [card(v)] : [];
    }),
    cartQuantity: r.cartQuantity,
    conversion: r.conversion,
    conversionDetail: r.conversionDetail ?? null,
  };
}

/** The corrections by row, oldest first (B7). */
function byRowNo(kept: readonly BoqCorrectionRow[]): Map<number, BoqCorrectionRow[]> {
  const out = new Map<number, BoqCorrectionRow[]>();
  for (const c of kept) out.set(c.rowNo, [...(out.get(c.rowNo) ?? []), c]);
  return out;
}

export function registerBoqRoutes(app: ZodApp, deps: BoqRouteDeps): void {
  const { db, clock, boqs, settings } = deps;
  /**
   * B9: a person's PDF reads an hour, `commerce.boq.pdf_reads_per_hour` in force at the request;
   * the day's reads are the gateway's quota (G1).
   */
  const pdfLimit = {
    max: () => settings.at(BOQ_PDF_READS),
    timeWindow: '1 hour',
    keyGenerator: perPerson,
  };

  /** The BOQ for `access`; its kept file named to its maker only, who alone may fetch it (B6). */
  async function boqOut(b: BoqImport, access: BoqAccess): Promise<z.infer<typeof BoqDto>> {
    const [cards, progress, kept, orders] = await Promise.all([
      boqs.cards([b]),
      boqs.progress(b),
      boqs.correctionsOf(b.id),
      // TD-06: a business's rows name the purchase order that bought them; a person's none.
      b.buyerOrgId && deps.purchaseOrders
        ? deps.purchaseOrders.ofBoqRows(b.buyerOrgId, b.id)
        : new Map<number, RowOrder>(),
    ]);
    const context = { cards, progress, orders, corrections: byRowNo(kept) };
    return {
      ...summary(b),
      sourceMediaId: b.customerId === access.customerId ? b.sourceMediaId : null,
      rows: b.rows.map((r) => rowOut(r, context)),
    };
  }

  app.post(
    '/v1/boqs',
    {
      config: USER,
      schema: {
        operationId: 'postBoq',
        tags,
        headers: IdempotencyHeaders,
        /**
         * B1, B6: 422 `BOQ_INVALID`, `BOQ_SOURCE_INVALID`; 404 for a board that is not the
         * buyer's; 409 `BOQ_LIMIT`.
         */
        body: BoqBody,
        response: { 201: BoqDto },
      },
    },
    async (request, reply) =>
      withAccess(request, async (access) => {
        const actor = actorOf(request);
        const scope = `postBoq:${actor.id}`;
        const key = idempotencyKeyOf(request);
        const replayed = await storedResult<z.infer<typeof BoqDto>>(db, {
          scope,
          key,
          request: request.body,
        });
        if (replayed) {
          await boqs.keepSource(access, replayed.body.id);
          return reply.code(201).send(replayed.body);
        }
        const prepared = await boqs.prepare(access, request.body);
        const result = await idempotent(
          db,
          { scope, key, request: request.body, clock },
          async (tx) => ({
            status: 201,
            body: await boqOut(await boqs.commit(tx, prepared, actor), access),
          }),
        );
        // B6: the file is kept once the BOQ is; a replay keeps the same end.
        await boqs.keepSource(access, result.body.id);
        return reply.code(201).send(result.body);
      }),
  );

  app.post(
    '/v1/boqs/from-pdf',
    {
      config: { ...USER, rateLimit: pdfLimit },
      schema: {
        operationId: 'postBoqFromPdf',
        tags,
        /**
         * B9: the buyer's own PDF read by the AI into a new BOQ whose rows are drafts, each held
         * unmatched and out of the cart until the buyer saves or leaves it out. Switched off,
         * over quota or failed: `{draft: null, reason}` and no BOQ. 422 `BOQ_INVALID` (the name,
         * or more rows than a BOQ holds), `BOQ_SOURCE_INVALID` (not the buyer's PDF),
         * `BOQ_PDF_EMPTY`; 409 `BOQ_LIMIT`, `BOQ_SOURCE_TAKEN` (one BOQ per file: a retry after
         * the BOQ was made finds it kept).
         */
        body: PdfBody,
        response: { 200: aiAnswerSchema(BoqDto) },
      },
    },
    async (request) =>
      withAccess(request, async (access) => {
        const result = await boqs.readPdf(access, request.body, actorOf(request));
        // B6: the PDF is kept with the BOQ it made, for the retention in force.
        if (result.ok) await boqs.keepSource(access, result.draft.id);
        return aiAnswer(
          result.ok ? { ...result, draft: await boqOut(result.draft, access) } : result,
        );
      }),
  );

  app.post(
    '/v1/boqs/:id/rows',
    {
      config: USER,
      schema: {
        operationId: 'addBoqRows',
        tags,
        params: BoqParams,
        /**
         * B6: the upload's next batch, from `fromRowNo` (the rows kept + 1); a batch already
         * taken answers the BOQ as it is. 409 `BOQ_BATCH_GAP` (with `nextRowNo`) for any other
         * start, `BOQ_COMPLETE` for a BOQ that came whole; 422 `BOQ_INVALID`.
         */
        body: BatchBody,
        response: { 200: BoqDto },
      },
    },
    async (request) =>
      withAccess(request, async (access) => {
        const prepared = await boqs.prepareBatch(access, request.params.id, request.body);
        return boqOut(await boqs.commitBatch(access, prepared, actorOf(request)), access);
      }),
  );

  app.get(
    '/v1/boqs',
    {
      config: USER,
      schema: {
        operationId: 'myBoqs',
        tags,
        /**
         * The buyer's own BOQs, or with `orgId` the business's (B11): the session's active
         * organisation, read with `org:purchases:read` (403 otherwise).
         */
        querystring: z.object({ orgId: Id('org').optional() }),
        response: { 200: z.object({ boqs: z.array(BoqSummaryDto) }) },
      },
    },
    async (request) =>
      withAccess(request, async (access) => ({
        boqs: (await boqs.list(ownerFor(access, request.query.orgId, 'read'))).map((b) => ({
          ...summary(b),
          counts: b.counts,
        })),
      })),
  );

  app.get(
    '/v1/boqs/:id',
    {
      config: USER,
      schema: { operationId: 'myBoq', tags, params: BoqParams, response: { 200: BoqDto } },
    },
    async (request) =>
      withAccess(request, async (access) =>
        boqOut(await boqs.ofAccess(access, request.params.id), access),
      ),
  );

  app.put(
    '/v1/boqs/:id/rows/:rowNo',
    {
      config: USER,
      schema: {
        operationId: 'fixBoqRow',
        tags,
        params: RowParams,
        /** 422 `BOQ_INVALID`, `VARIANT_UNAVAILABLE`; 409 `ROW_NOT_MATCHED` for a quantity alone. */
        body: FixBody,
        response: { 200: BoqDto },
      },
    },
    async (request) =>
      withAccess(request, async (access) => {
        const { id, rowNo } = request.params;
        const fixed = await boqs.fixRow(access, id, rowNo, request.body, actorOf(request));
        return boqOut(fixed, access);
      }),
  );

  app.post(
    '/v1/boqs/:id/rows/:rowNo/corrections',
    {
      config: USER,
      schema: {
        operationId: 'correctBoqRow',
        tags,
        params: RowParams,
        /**
         * B7: the row's values corrected, the change kept with its before and after; matched
         * again when the item or size changes. 422 `BOQ_INVALID`; 409 `NOTHING_TO_CORRECT`,
         * `BOQ_CHANGED`, `BOQ_CORRECTIONS_LIMIT`.
         */
        body: CorrectionBody,
        response: { 200: BoqDto },
      },
    },
    async (request) =>
      withAccess(request, async (access) => {
        const { id, rowNo } = request.params;
        const corrected = await boqs.correct(access, id, rowNo, request.body, actorOf(request));
        return boqOut(corrected, access);
      }),
  );

  app.post(
    '/v1/boqs/:id/assist',
    {
      config: { ...USER, rateLimit: AI_LIMIT },
      schema: {
        operationId: 'assistBoq',
        tags,
        params: BoqParams,
        /** §5.5: a draft, or `{draft: null, reason}` and nothing changed; 409 `NOTHING_TO_ASSIST`. */
        response: { 200: aiAnswerSchema(BoqDto) },
      },
    },
    async (request) =>
      withAccess(request, async (access) => {
        const result = await boqs.assist(access, request.params.id, actorOf(request));
        return aiAnswer(
          result.ok ? { ...result, draft: await boqOut(result.draft, access) } : result,
        );
      }),
  );

  app.post(
    '/v1/boqs/:id/cart',
    {
      config: USER,
      schema: {
        operationId: 'cartBoq',
        tags,
        params: BoqParams,
        /**
         * B5, B8: lines set, never added to, each remembering its rows; rows past the cart's
         * limit are the `remaining` batch. A business's BOQ goes into the member's own cart; its
         * rows another member carted are skipped as `in_other_cart` (B11). 409 `NOTHING_TO_CART`.
         */
        body: CartBody,
        response: {
          200: z.object({
            boq: BoqDto,
            added: z.array(
              z.object({
                rowNo: z.number().int(),
                variantId: z.string(),
                quantity: z.number().int(),
              }),
            ),
            /**
             * Each row held back or refused, with its code (`unconfirmed`, `unit_unclear`,
             * `needs_review`, `unreviewed_draft`, `variant_unavailable`, `in_other_cart`, …).
             */
            skipped: z.array(z.object({ rowNo: z.number().int(), code: z.string() })),
            /** B5: rows waiting for room in the cart: add them after a checkout. */
            remaining: z.array(z.number().int()),
            /** The cart's limit in force (`commerce.cart.max_lines`). */
            cartLimit: z.number().int(),
          }),
        },
      },
    },
    async (request) =>
      withAccess(request, async (access) => {
        const { city, pincode, rowNos } = request.body;
        const done = await boqs.toCart(
          access,
          request.params.id,
          { city, pincode: pincode ?? null },
          actorOf(request),
          rowNos,
        );
        return { ...done, boq: await boqOut(done.boq, access) };
      }),
  );

  app.delete(
    '/v1/boqs/:id',
    {
      config: USER,
      schema: { operationId: 'discardBoq', tags, params: BoqParams, response: { 204: z.null() } },
    },
    async (request, reply) =>
      withAccess(request, async (access) => {
        await boqs.discard(access, request.params.id, actorOf(request));
        return reply.code(204).send(null);
      }),
  );

  app.get(
    '/v1/boq-templates',
    {
      config: USER,
      schema: {
        operationId: 'boqTemplates',
        tags,
        response: { 200: z.object({ boqTemplates: z.array(TemplateDto) }) },
      },
    },
    async () => ({ boqTemplates: await boqs.boqTemplates() }),
  );
}
