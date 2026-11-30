// Invoice matching over HTTP (docs/design/invoice-matching.md §4; plan TD-15). The business
// reads its order's match, records and confirms a supplier's invoice it was handed, overrides
// where its policy allows, and keeps a dealer's quotations; the supplier reads its own order's
// match and records and confirms its own invoices; Ops read everything, check again and override.
// Another business's, seller's or city's order is absent (404). Nothing here moves money but the
// hold the match asks of receiving.
import {
  idempotencyKeyOf,
  IdempotencyHeaders,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { aiAnswer, aiAnswerSchema } from '../ai';
import type { SettingsReader } from '../settings';
import { actorOf, Id, Reason, When } from './dto';
import {
  FIGURE_UNITS,
  FINDING_CODES,
  INVOICE_SETS,
  MATCH_STATUSES,
  OVERRIDE_SIDES,
  REMEDIES,
  type StoredFinding,
} from './invoice-match-rules';
import { findingsFor, type InvoiceMatching, type MatchView } from './invoice-matching';
import { MATCHING_WRITES } from './matching-settings';
import type { Orders } from './orders';
import type { MatchOverride, SupplierDocument } from './schema-matching';
import type { SellerOrders } from './seller-orders';
import {
  DOCUMENT_KINDS,
  DOCUMENT_STATUSES,
  DRAFT_PROBLEMS,
  ORDER_DOCUMENT_KINDS,
  RECORDING_SIDES,
  type DocumentDraft,
} from './supplier-document-rules';
import type { DocumentPlace, SupplierDocuments } from './supplier-documents';

const ORG_READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const ORG_RECEIVE = {
  auth: { permission: 'org:purchases:receive', kinds: ['user'], orgScoped: true },
} as const;
const ORG_APPROVE = {
  auth: { permission: 'org:purchases:approve', kinds: ['user'], orgScoped: true },
} as const;
const ORG_PREPARE = {
  auth: { permission: 'org:purchases:prepare', kinds: ['user'], orgScoped: true },
} as const;
const SELLER_READ = { auth: { permission: 'org:orders:read', orgScoped: true } } as const;
const SELLER_MANAGE = { auth: { permission: 'org:orders:manage', orgScoped: true } } as const;
const READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'commerce:manage', kinds: ['staff'] } } as const;
const CLAIMS = { auth: { permission: 'commerce:claims:resolve', kinds: ['staff'] } } as const;
const tags = ['matching'];

const Digits = z.string().regex(/^\d{1,15}$/, 'whole paise as digits');
const Signed = z.string().regex(/^-?\d{1,4}$/, 'whole paise as digits');

const BuyerParams = z.object({ orgId: Id('org'), orderId: Id('mto') });
const BuyerDocParams = BuyerParams.extend({ documentId: Id('sdc') });
const SellerParams = z.object({ orgId: Id('org'), id: Id('mto') });
const SellerDocParams = SellerParams.extend({ documentId: Id('sdc') });
const OrgParams = z.object({ orgId: Id('org') });
const QuoteParams = OrgParams.extend({ documentId: Id('sdc') });
const OpsParams = z.object({ id: Id('mto') });

const DraftValueDto = z.object({
  value: z.string().nullable(),
  printed: z.string().nullable(),
  page: z.number().int().nullable(),
  source: z.string().nullable(),
  confidence: z.number().int(),
  problem: z.enum(DRAFT_PROBLEMS).nullable(),
});
export const DraftDto = z.object({
  number: DraftValueDto,
  issuedOn: DraftValueDto,
  validUntil: DraftValueDto,
  supplierGstin: DraftValueDto,
  supplierName: DraftValueDto,
  freightPaise: DraftValueDto,
  freightGstPaise: DraftValueDto,
  roundOffPaise: DraftValueDto,
  totalPaise: DraftValueDto,
  lines: z.array(
    z.object({
      lineNo: z.number().int().nullable(),
      page: z.number().int().nullable(),
      source: z.string().nullable(),
      confidence: z.number().int(),
      description: DraftValueDto,
      hsn: DraftValueDto,
      quantity: DraftValueDto,
      unit: DraftValueDto,
      unitPricePaise: DraftValueDto,
      taxablePaise: DraftValueDto,
      gstRateBps: DraftValueDto,
      gstPaise: DraftValueDto,
    }),
  ),
});
export const ExtractedDto = z.object({ extractionId: z.string(), draft: DraftDto });

const LineDto = z.object({
  lineNo: z.number().int().nullable(),
  description: z.string(),
  hsn: z.string().nullable(),
  quantity: z.string(),
  unit: z.string().nullable(),
  unitPricePaise: z.string().nullable(),
  taxablePaise: z.string(),
  gstRateBps: z.number().int(),
  gstPaise: z.string(),
});

export const SupplierDocumentDto = z.object({
  id: z.string(),
  kind: z.enum(DOCUMENT_KINDS),
  status: z.enum(DOCUMENT_STATUSES),
  recordedSide: z.enum(RECORDING_SIDES),
  orderId: z.string().nullable(),
  againstId: z.string().nullable(),
  number: z.string(),
  issuedOn: z.string(),
  validUntil: z.string().nullable(),
  supplierGstin: z.string().nullable(),
  supplierName: z.string().nullable(),
  lines: z.array(LineDto),
  freightPaise: z.string().nullable(),
  freightGstPaise: z.string().nullable(),
  roundOffPaise: z.string(),
  totalPaise: z.string(),
  fileId: z.string(),
  /** A short-lived link to the document's file, for whoever may see the order (I7). */
  fileUrl: z.string().nullable(),
  /** M7: the platform's issued invoice itself, or another tax invoice for the same supply. */
  reconciled: z.enum(['reconciled', 'conflict']).nullable(),
  /** M9: drafted by AI: the model, the prompt and the fields kept as drafted. */
  ai: z
    .object({ model: z.string(), promptVersion: z.string(), fieldsKept: z.array(z.string()) })
    .nullable(),
  /** M9: the reading's evidence: each value with its page and the words read. */
  evidence: DraftDto.nullable(),
  recordedAt: When,
  confirmedAt: When.nullable(),
  withdrawnAt: When.nullable(),
  withdrawReason: z.string().nullable(),
  version: z.number().int(),
});

const FindingDto = z.object({
  key: z.string(),
  code: z.enum(FINDING_CODES),
  set: z.enum(INVOICE_SETS).nullable(),
  lineNo: z.number().int().nullable(),
  documentId: z.string().nullable(),
  unit: z.enum(FIGURE_UNITS),
  expected: z.string(),
  actual: z.string(),
  difference: z.string(),
  tolerance: z.string(),
  /** M8: the supplier's other orders with the number: Ops and the supplier only (I7). */
  otherOrderIds: z.array(z.string()),
  /** What an override names: these figures (M11). */
  fingerprint: z.string(),
  firstSeen: When,
  blocks: z.boolean(),
  overridden: z.object({ side: z.enum(OVERRIDE_SIDES), at: When }).nullable(),
});

const OverrideDto = z.object({
  id: z.string(),
  findingKey: z.string(),
  code: z.string(),
  side: z.enum(OVERRIDE_SIDES),
  decidedAt: When,
  /** The reason: Ops and the business; not the supplier. */
  reason: z.string().nullable(),
});

export const MatchDto = z.object({
  orderId: z.string(),
  purchaseOrder: z
    .object({ id: z.string(), number: z.string().nullable(), revision: z.number().int() })
    .nullable(),
  status: z.enum(MATCH_STATUSES),
  remedy: z.enum(REMEDIES),
  /** The hold in force since the latest check (M10). */
  holdsPayout: z.boolean(),
  released: z.boolean(),
  checkedAt: When.nullable(),
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      description: z.string(),
      unit: z.string(),
      ordered: z.number().int(),
      unitPricePaise: z.string(),
      accepted: z.number().int(),
      held: z.number().int(),
      returned: z.number().int(),
      received: z.number().int(),
      issued: z.number().int().nullable(),
      supplier: z.number().int().nullable(),
    }),
  ),
  issued: z.array(
    z.object({
      id: z.string(),
      number: z.string(),
      kind: z.string(),
      totalPaise: z.string(),
      issuedAt: When,
      documentMediaId: z.string().nullable(),
    }),
  ),
  documents: z.array(SupplierDocumentDto),
  findings: z.array(FindingDto),
  overrides: z.array(OverrideDto),
  /** M11: the caller may override here. */
  mayOverride: z.boolean(),
});

const OpsMatchDto = MatchDto.extend({
  exceptionId: z.string().nullable(),
  overrides: z.array(OverrideDto.extend({ decidedBy: z.string() })),
});

const DocumentLineBody = z.object({
  lineNo: z.number().int().min(1).max(10_000).nullish(),
  description: z.string().trim().min(1).max(300),
  hsn: z.string().trim().max(8).nullish(),
  quantity: z.string().regex(/^\d{1,7}(\.\d{1,3})?$/),
  unit: z.string().trim().max(20).nullish(),
  unitPricePaise: Digits.nullish(),
  taxablePaise: Digits,
  gstRateBps: z.number().int().min(0).max(10_000),
  gstPaise: Digits,
});

export const DocumentBody = z.object({
  kind: z.enum(DOCUMENT_KINDS),
  number: z.string().trim().min(1).max(40),
  issuedOn: z.iso.date(),
  validUntil: z.iso.date().nullish(),
  supplierGstin: z.string().trim().max(15).nullish(),
  supplierName: z.string().trim().max(200).nullish(),
  /** A credit note's invoice among the order's captured ones. */
  againstId: Id('sdc').nullish(),
  lines: z.array(DocumentLineBody).min(1).max(100),
  freightPaise: Digits.nullish(),
  freightGstPaise: Digits.nullish(),
  roundOffPaise: Signed.nullish(),
  totalPaise: Digits,
  /** The document's file: the side's own `supplier_invoice` upload. */
  fileId: Id('med'),
  /** M9: the AI reading it was drafted from. */
  extractionId: Id('dex').nullish(),
});
export const ExtractBody = z.object({ fileId: Id('med'), kind: z.enum(DOCUMENT_KINDS) });
export const VersionBody = z.object({ version: z.number().int().min(1) });
export const WithdrawBody = VersionBody.extend({ reason: Reason });
const OverrideBody = z.object({
  findingKey: z.string().min(1).max(200),
  fingerprint: z.string().min(1).max(64),
  reason: Reason,
});

const iso = (d: Date | null) => d?.toISOString() ?? null;
const big = (n: bigint | null) => (n === null ? null : String(n));

const draftOut = (d: DocumentDraft): z.infer<typeof DraftDto> => d;

export const documentOut = (
  d: SupplierDocument,
  extra: { fileUrl: string | null; reconciled: 'reconciled' | 'conflict' | null },
): z.infer<typeof SupplierDocumentDto> => ({
  id: d.id,
  kind: d.kind,
  status: d.status,
  recordedSide: d.recordedSide,
  orderId: d.orderId,
  againstId: d.againstId,
  number: d.number,
  issuedOn: d.issuedOn,
  validUntil: d.validUntil,
  supplierGstin: d.supplierGstin,
  supplierName: d.supplierName,
  lines: d.lines,
  freightPaise: big(d.freightPaise),
  freightGstPaise: big(d.freightGstPaise),
  roundOffPaise: String(d.roundOffPaise),
  totalPaise: String(d.totalPaise),
  fileId: d.fileId,
  fileUrl: extra.fileUrl,
  reconciled: extra.reconciled,
  ai:
    d.extractionId && d.aiModel && d.aiPromptVersion
      ? { model: d.aiModel, promptVersion: d.aiPromptVersion, fieldsKept: d.aiFields ?? [] }
      : null,
  evidence: d.evidence ? draftOut(d.evidence) : null,
  recordedAt: d.recordedAt.toISOString(),
  confirmedAt: iso(d.confirmedAt),
  withdrawnAt: iso(d.withdrawnAt),
  withdrawReason: d.withdrawReason,
  version: d.version,
});

const findingOut = (f: StoredFinding): z.infer<typeof FindingDto> => ({
  key: f.key,
  code: f.code,
  set: f.set,
  lineNo: f.lineNo,
  documentId: f.documentId,
  unit: f.unit,
  expected: f.expected,
  actual: f.actual,
  difference: f.difference,
  tolerance: f.tolerance,
  otherOrderIds: f.otherOrderIds,
  fingerprint: f.fingerprint,
  firstSeen: f.firstSeen,
  blocks: f.blocks,
  overridden: f.overridden ? { side: f.overridden.side, at: f.overridden.at } : null,
});

const overrideOut = (o: MatchOverride, withReason: boolean): z.infer<typeof OverrideDto> => ({
  id: o.id,
  findingKey: o.findingKey,
  code: o.code,
  side: o.side,
  decidedAt: o.decidedAt.toISOString(),
  reason: withReason ? o.reason : null,
});

/** M13: the match as one party sees it. */
export function matchOut(
  v: MatchView,
  party: 'buyer' | 'supplier' | 'ops',
  mayOverride: boolean,
): z.infer<typeof MatchDto> {
  return {
    orderId: v.orderId,
    purchaseOrder: v.purchaseOrder,
    status: v.status,
    remedy: v.remedy,
    holdsPayout: v.holdsPayout,
    released: v.released,
    checkedAt: iso(v.checkedAt),
    lines: v.lines.map((l) => ({ ...l, unitPricePaise: String(l.unitPricePaise) })),
    issued: v.issued.map((i) => ({
      id: i.id,
      number: i.number,
      kind: i.kind,
      totalPaise: String(i.totalPaise),
      issuedAt: i.issuedAt.toISOString(),
      documentMediaId: i.documentMediaId,
    })),
    documents: v.documents.map((d) =>
      documentOut(d.document, { fileUrl: d.fileUrl, reconciled: d.reconciled }),
    ),
    findings: findingsFor(party, v.findings).map(findingOut),
    overrides: v.overrides.map((o) => overrideOut(o, party !== 'supplier')),
    mayOverride,
  };
}

export interface MatchingRouteDeps {
  orders: Orders;
  sellerOrders: SellerOrders;
  matching: InvoiceMatching;
  documents: SupplierDocuments;
  settings: SettingsReader;
  fileUrls(ids: readonly string[]): Promise<Map<string, { url: string | null }>>;
}

export function registerMatchingRoutes(app: ZodApp, deps: MatchingRouteDeps): void {
  const { orders, sellerOrders, matching, documents, settings } = deps;
  /** A person's documents, readings, checks and overrides an hour, in force at the request. */
  const rateLimit = {
    max: () => settings.at(MATCHING_WRITES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `matching:${principal.userId}` : request.ip;
    },
  };
  const notFound = () => new AppError('NOT_FOUND', 404, 'No such order.');
  const permissionsOf = (request: FastifyRequest) =>
    (request.principal as { permissions?: readonly string[] } | null)?.permissions ?? [];

  /** A marketplace order the business bought under a purchase order; another's looks absent. */
  async function businessOrder(orgId: string, orderId: string) {
    const order = await orders.ofKind(orderId, 'marketplace').catch(() => {
      throw notFound();
    });
    const po = await matching.purchaseOrderOf(order.id);
    if (!po || po.buyerOrgId !== orgId) throw notFound();
    return order;
  }
  const sellerOrder = (orgId: string, id: string) => sellerOrders.ofSeller(orgId, id);
  const opsOrder = (id: string) => orders.ofKind(id, 'marketplace');

  async function buyerView(request: FastifyRequest, orgId: string, orderId: string) {
    const order = await businessOrder(orgId, orderId);
    const view = await matching.view(order);
    const may =
      permissionsOf(request).includes('org:purchases:approve') &&
      matching.buyerMayOverride(orgId) &&
      view.findings.some((f) => f.overridden === null);
    return matchOut(view, 'buyer', may);
  }
  async function sellerView(orgId: string, id: string) {
    return matchOut(await matching.view(await sellerOrder(orgId, id)), 'supplier', false);
  }
  async function opsView(id: string): Promise<z.infer<typeof OpsMatchDto>> {
    const order = await opsOrder(id);
    const [view, exceptionId] = await Promise.all([
      matching.view(order),
      matching.exceptionOf(order.id),
    ]);
    return {
      ...matchOut(
        view,
        'ops',
        view.findings.some((f) => f.overridden === null),
      ),
      exceptionId,
      overrides: view.overrides.map((o) => ({ ...overrideOut(o, true), decidedBy: o.decidedBy })),
    };
  }

  /** A document as its side's routes answer it. */
  async function oneOut(doc: SupplierDocument) {
    const urls = await deps.fileUrls([doc.fileId]);
    return documentOut(doc, { fileUrl: urls.get(doc.fileId)?.url ?? null, reconciled: null });
  }

  /** After a document is confirmed or withdrawn, the order is matched again (M12). */
  async function rematch(place: DocumentPlace) {
    if (place.order) await matching.check(place.order, null).catch(() => undefined);
  }

  // ---- The business ----
  const buyerPlace = async (orgId: string, orderId: string) =>
    matching.placeOf(await businessOrder(orgId, orderId), 'buyer');

  app.get(
    '/v1/orgs/:orgId/matching/:orderId',
    {
      config: ORG_READ,
      schema: {
        operationId: 'orgOrderMatching',
        tags,
        params: BuyerParams,
        response: { 200: MatchDto },
      },
    },
    async (request) => buyerView(request, request.params.orgId, request.params.orderId),
  );
  app.post(
    '/v1/orgs/:orgId/matching/:orderId/documents/extract',
    {
      config: { ...ORG_RECEIVE, rateLimit },
      schema: {
        operationId: 'extractOrgOrderDocument',
        tags,
        params: BuyerParams,
        body: ExtractBody,
        /** 422 `FILE_INVALID`, `DOCUMENT_INVALID`. */
        response: { 200: aiAnswerSchema(ExtractedDto) },
      },
    },
    async (request) => {
      const place = await buyerPlace(request.params.orgId, request.params.orderId);
      return aiAnswer(await documents.extract(place, request.body, actorOf(request)));
    },
  );
  app.post(
    '/v1/orgs/:orgId/matching/:orderId/documents',
    {
      config: { ...ORG_RECEIVE, rateLimit },
      schema: {
        operationId: 'recordOrgOrderDocument',
        tags,
        params: BuyerParams,
        headers: IdempotencyHeaders,
        /**
         * 409 `DOCUMENT_EXISTS`; 422 `DOCUMENT_INVALID`, `DOCUMENT_TOTAL`, `FILE_INVALID`,
         * `EXTRACTION_UNKNOWN`.
         */
        body: DocumentBody,
        response: { 201: SupplierDocumentDto },
      },
    },
    async (request, reply) => {
      const place = await buyerPlace(request.params.orgId, request.params.orderId);
      const doc = await documents.record(
        place,
        request.body,
        idempotencyKeyOf(request),
        actorOf(request),
      );
      return reply.code(201).send(await oneOut(doc));
    },
  );
  app.post(
    '/v1/orgs/:orgId/matching/:orderId/documents/:documentId/confirm',
    {
      config: { ...ORG_RECEIVE, rateLimit },
      schema: {
        operationId: 'confirmOrgOrderDocument',
        tags,
        params: BuyerDocParams,
        body: VersionBody,
        /** 403 `SELF_CONFIRM`; 409 `DOCUMENT_CHANGED`, `DOCUMENT_NOT_DRAFT`. */
        response: { 200: SupplierDocumentDto },
      },
    },
    async (request) => {
      const place = await buyerPlace(request.params.orgId, request.params.orderId);
      const doc = await documents.confirm(
        place,
        request.params.documentId,
        request.body.version,
        actorOf(request),
      );
      await rematch(place);
      return oneOut(doc);
    },
  );
  app.post(
    '/v1/orgs/:orgId/matching/:orderId/documents/:documentId/withdraw',
    {
      config: { ...ORG_RECEIVE, rateLimit },
      schema: {
        operationId: 'withdrawOrgOrderDocument',
        tags,
        params: BuyerDocParams,
        body: WithdrawBody,
        /** 409 `DOCUMENT_CHANGED`, `DOCUMENT_WITHDRAWN`, `DOCUMENT_CREDITED`. */
        response: { 200: SupplierDocumentDto },
      },
    },
    async (request) => {
      const place = await buyerPlace(request.params.orgId, request.params.orderId);
      const doc = await documents.withdraw(
        place,
        request.params.documentId,
        request.body,
        actorOf(request),
      );
      await rematch(place);
      return oneOut(doc);
    },
  );
  app.post(
    '/v1/orgs/:orgId/matching/:orderId/overrides',
    {
      config: { ...ORG_APPROVE, rateLimit },
      schema: {
        operationId: 'overrideOrgOrderFinding',
        tags,
        params: BuyerParams,
        body: OverrideBody,
        /** 403 `OVERRIDE_NOT_ALLOWED`; 409 `FINDING_CHANGED`, `OVERRIDE_DECIDED`. */
        response: { 200: MatchDto },
      },
    },
    async (request) => {
      const { orgId, orderId } = request.params;
      const order = await businessOrder(orgId, orderId);
      if (!matching.buyerMayOverride(orgId)) {
        throw new AppError(
          'OVERRIDE_NOT_ALLOWED',
          403,
          'Your business leaves overrides to the platform’s team.',
        );
      }
      await matching.override(order, request.body, 'buyer', actorOf(request));
      return buyerView(request, orgId, orderId);
    },
  );

  // ---- A dealer's quotations (M9) ----
  const quotePlace = (orgId: string): DocumentPlace => ({
    side: 'buyer',
    orgId,
    buyerOrgId: orgId,
    sellerOrgId: null,
    order: null,
    lineNos: null,
  });
  app.get(
    '/v1/orgs/:orgId/quotations',
    {
      config: ORG_READ,
      schema: {
        operationId: 'orgQuotations',
        tags,
        params: OrgParams,
        response: { 200: z.object({ quotations: z.array(SupplierDocumentDto) }) },
      },
    },
    async (request) => {
      const place = quotePlace(request.params.orgId);
      const rows = await documents.list(place);
      const urls = await deps.fileUrls(rows.map((r) => r.fileId));
      return {
        quotations: rows.map((r) =>
          documentOut(r, { fileUrl: urls.get(r.fileId)?.url ?? null, reconciled: null }),
        ),
      };
    },
  );
  app.post(
    '/v1/orgs/:orgId/quotations/extract',
    {
      config: { ...ORG_PREPARE, rateLimit },
      schema: {
        operationId: 'extractOrgQuotation',
        tags,
        params: OrgParams,
        body: ExtractBody,
        response: { 200: aiAnswerSchema(ExtractedDto) },
      },
    },
    async (request) =>
      aiAnswer(
        await documents.extract(quotePlace(request.params.orgId), request.body, actorOf(request)),
      ),
  );
  app.post(
    '/v1/orgs/:orgId/quotations',
    {
      config: { ...ORG_PREPARE, rateLimit },
      schema: {
        operationId: 'recordOrgQuotation',
        tags,
        params: OrgParams,
        headers: IdempotencyHeaders,
        body: DocumentBody,
        response: { 201: SupplierDocumentDto },
      },
    },
    async (request, reply) => {
      const place = quotePlace(request.params.orgId);
      const doc = await documents.record(
        place,
        request.body,
        idempotencyKeyOf(request),
        actorOf(request),
      );
      return reply.code(201).send(await oneOut(doc));
    },
  );
  app.post(
    '/v1/orgs/:orgId/quotations/:documentId/confirm',
    {
      config: { ...ORG_PREPARE, rateLimit },
      schema: {
        operationId: 'confirmOrgQuotation',
        tags,
        params: QuoteParams,
        body: VersionBody,
        response: { 200: SupplierDocumentDto },
      },
    },
    async (request) => {
      const place = quotePlace(request.params.orgId);
      const doc = await documents.confirm(
        place,
        request.params.documentId,
        request.body.version,
        actorOf(request),
      );
      return oneOut(doc);
    },
  );
  app.post(
    '/v1/orgs/:orgId/quotations/:documentId/withdraw',
    {
      config: { ...ORG_PREPARE, rateLimit },
      schema: {
        operationId: 'withdrawOrgQuotation',
        tags,
        params: QuoteParams,
        body: WithdrawBody,
        response: { 200: SupplierDocumentDto },
      },
    },
    async (request) => {
      const place = quotePlace(request.params.orgId);
      const doc = await documents.withdraw(
        place,
        request.params.documentId,
        request.body,
        actorOf(request),
      );
      return oneOut(doc);
    },
  );

  // ---- The supplier ----
  const sellerPlace = async (orgId: string, id: string) =>
    matching.placeOf(await sellerOrder(orgId, id), 'supplier');

  app.get(
    '/v1/orgs/:orgId/seller-orders/:id/matching',
    {
      config: SELLER_READ,
      schema: {
        operationId: 'sellerOrderMatching',
        tags,
        params: SellerParams,
        response: { 200: MatchDto },
      },
    },
    async (request) => sellerView(request.params.orgId, request.params.id),
  );
  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/invoices/extract',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'extractSellerOrderInvoice',
        tags,
        params: SellerParams,
        body: ExtractBody,
        response: { 200: aiAnswerSchema(ExtractedDto) },
      },
    },
    async (request) => {
      const place = await sellerPlace(request.params.orgId, request.params.id);
      return aiAnswer(await documents.extract(place, request.body, actorOf(request)));
    },
  );
  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/invoices',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'recordSellerOrderInvoice',
        tags,
        params: SellerParams,
        headers: IdempotencyHeaders,
        body: DocumentBody.extend({ kind: z.enum(ORDER_DOCUMENT_KINDS) }),
        response: { 201: SupplierDocumentDto },
      },
    },
    async (request, reply) => {
      const place = await sellerPlace(request.params.orgId, request.params.id);
      const doc = await documents.record(
        place,
        request.body,
        idempotencyKeyOf(request),
        actorOf(request),
      );
      return reply.code(201).send(await oneOut(doc));
    },
  );
  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/invoices/:documentId/confirm',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'confirmSellerOrderInvoice',
        tags,
        params: SellerDocParams,
        body: VersionBody,
        response: { 200: SupplierDocumentDto },
      },
    },
    async (request) => {
      const place = await sellerPlace(request.params.orgId, request.params.id);
      const doc = await documents.confirm(
        place,
        request.params.documentId,
        request.body.version,
        actorOf(request),
      );
      await rematch(place);
      return oneOut(doc);
    },
  );
  app.post(
    '/v1/orgs/:orgId/seller-orders/:id/invoices/:documentId/withdraw',
    {
      config: { ...SELLER_MANAGE, rateLimit },
      schema: {
        operationId: 'withdrawSellerOrderInvoice',
        tags,
        params: SellerDocParams,
        body: WithdrawBody,
        response: { 200: SupplierDocumentDto },
      },
    },
    async (request) => {
      const place = await sellerPlace(request.params.orgId, request.params.id);
      const doc = await documents.withdraw(
        place,
        request.params.documentId,
        request.body,
        actorOf(request),
      );
      await rematch(place);
      return oneOut(doc);
    },
  );

  // ---- Ops ----
  app.get(
    '/admin/seller-orders/:id/matching',
    {
      config: READ,
      schema: {
        operationId: 'adminSellerOrderMatching',
        tags,
        params: OpsParams,
        response: { 200: OpsMatchDto },
      },
    },
    async (request) => opsView(request.params.id),
  );
  app.post(
    '/admin/seller-orders/:id/matching/check',
    {
      config: { ...MANAGE, rateLimit },
      schema: {
        operationId: 'adminCheckSellerOrderMatching',
        tags,
        params: OpsParams,
        response: { 200: OpsMatchDto },
      },
    },
    async (request) => {
      const order = await opsOrder(request.params.id);
      await matching.check(order, actorOf(request));
      return opsView(order.id);
    },
  );
  app.post(
    '/admin/seller-orders/:id/matching/overrides',
    {
      config: { ...CLAIMS, rateLimit },
      schema: {
        operationId: 'adminOverrideSellerOrderFinding',
        tags,
        params: OpsParams,
        body: OverrideBody,
        /** 409 `FINDING_CHANGED`, `OVERRIDE_DECIDED`. */
        response: { 200: OpsMatchDto },
      },
    },
    async (request) => {
      const order = await opsOrder(request.params.id);
      await matching.override(order, request.body, 'ops', actorOf(request));
      return opsView(order.id);
    },
  );
}
