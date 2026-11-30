// Off-platform purchases over HTTP (docs/design/off-platform-purchases.md §4; FG-23). Every route
// is the session's active organisation's (`orgScoped`): its members read (`org:purchases:read`);
// those who prepare keep suppliers and drafts and ask for approval; those who place issue, cancel,
// close and record payments; receivers record receipts and the supplier's invoices; approvers
// override a finding. Another business's supplier, order, receipt or payment is absent (404). Ops
// read (`commerce:read`), never write. Nothing here moves money.
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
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
  type StoredFinding,
} from './invoice-match-rules';
import { OUTSIDE_WRITES } from './outside-purchase-settings';
import {
  DESCRIPTION_MAX,
  GST_RATE_MAX_BPS,
  LINES_CEILING,
  OUTSIDE_PO_STATUSES,
  PAYMENT_MODES,
  PAYMENT_NOTE_MAX,
  PAYMENT_STATUSES,
  QUANTITY_MAX,
  SUPPLIER_STATUSES,
  TDS_SECTIONS,
  TERMS_MAX,
} from './outside-purchase-rules';
import type { OutsidePurchases } from './outside-purchases';
import type { OutsideReceipts } from './outside-receipts';
import type { OutsideOrderView, OutsideSettlement } from './outside-settlement';
import type { OutsideSuppliers } from './outside-suppliers';
import { PRICE_UNITS } from './rules';
import {
  DocumentBody,
  documentOut,
  ExtractBody,
  ExtractedDto,
  SupplierDocumentDto,
  VersionBody,
  WithdrawBody,
} from './routes-matching';
import type {
  OutsidePayment,
  OutsidePurchaseOrder,
  OutsideReceipt,
  OutsideSupplier,
} from './schema-outside-purchases';
import type { SupplierDocuments } from './supplier-documents';

const ORG_READ = {
  auth: { permission: 'org:purchases:read', kinds: ['user'], orgScoped: true },
} as const;
const ORG_PREPARE = {
  auth: { permission: 'org:purchases:prepare', kinds: ['user'], orgScoped: true },
} as const;
const ORG_PLACE = {
  auth: { permission: 'org:purchases:place', kinds: ['user'], orgScoped: true },
} as const;
const ORG_RECEIVE = {
  auth: { permission: 'org:purchases:receive', kinds: ['user'], orgScoped: true },
} as const;
const ORG_APPROVE = {
  auth: { permission: 'org:purchases:approve', kinds: ['user'], orgScoped: true },
} as const;
const STAFF_READ = { auth: { permission: 'commerce:read', kinds: ['staff'] } } as const;
const tags = ['outside-purchases'];

const Digits = z.string().regex(/^(0|[1-9][0-9]{0,15})$/, 'whole paise as digits');
const OrgParams = z.object({ orgId: Id('org') });
const SupplierParams = OrgParams.extend({ supplierId: Id('osp') });
const PoParams = OrgParams.extend({ poId: Id('opo') });
const ReceiptParams = PoParams.extend({ receiptId: Id('ogr') });
const DocParams = PoParams.extend({ documentId: Id('sdc') });
const PaymentParams = PoParams.extend({ paymentId: Id('opy') });

const SupplierBody = z.object({
  name: z.string().trim().min(1).max(200),
  gstin: z.string().trim().max(15).nullish(),
  pan: z.string().trim().max(10).nullish(),
  udyam: z.string().trim().max(19).nullish(),
  contactName: z.string().trim().max(120).nullish(),
  phone: z.string().trim().max(20).nullish(),
  email: z.string().trim().max(200).nullish(),
  addressLine: z.string().trim().max(300).nullish(),
  city: z.string().trim().min(1).max(100),
  stateCode: z.string().regex(/^[0-9]{2}$/),
  pincode: z.string().trim().max(6).nullish(),
});
const LineBody = z.object({
  variantId: Id('var').nullish(),
  description: z.string().trim().min(1).max(DESCRIPTION_MAX),
  hsn: z.string().trim().max(8).nullish(),
  unit: z.enum(PRICE_UNITS),
  quantity: z.number().int().min(1).max(QUANTITY_MAX),
  ratePaise: Digits,
  gstRateBps: z.number().int().min(0).max(GST_RATE_MAX_BPS),
  boqRowNo: z.number().int().min(1).nullish(),
});
const DraftBody = z.object({
  supplierId: Id('osp'),
  contextId: Id('pcx'),
  lines: z.array(LineBody).min(1).max(LINES_CEILING).optional(),
  /** O-P2: a BOQ's rows instead of typed lines. */
  fromBoq: z
    .object({
      boqId: Id('boq'),
      rowNos: z.array(z.number().int().min(1)).min(1).max(LINES_CEILING),
    })
    .optional(),
  freightPaise: Digits.optional(),
  freightGstRateBps: z.number().int().min(0).max(GST_RATE_MAX_BPS).optional(),
  wantedBy: z.iso.date().nullish(),
  termsNote: z.string().trim().max(TERMS_MAX).nullish(),
});
const ReviseBody = DraftBody.extend({ version: z.number().int().min(1) });
const AskBody = z.object({
  version: z.number().int().min(1),
  note: z.string().trim().max(300).optional(),
});
const ReasonBody = z.object({ version: z.number().int().min(1), reason: Reason });
const Qty = z.number().int().min(0).max(QUANTITY_MAX);
const ReceiptBody = z.object({
  receivedAt: When,
  deliveryNote: z.string().trim().max(60).nullish(),
  vehicleNumber: z.string().trim().max(20).nullish(),
  lines: z
    .array(
      z.object({
        lineNo: z.number().int().min(1),
        /** The quantity the delivery note says was sent; absent: what was counted. */
        delivered: Qty.nullish(),
        counted: Qty,
        accepted: Qty,
        damaged: Qty,
        rejected: Qty,
        batch: z.string().trim().max(60).nullish(),
        shade: z.string().trim().max(60).nullish(),
        calibre: z.string().trim().max(60).nullish(),
      }),
    )
    .min(1)
    .max(LINES_CEILING),
});
const CorrectionBody = ReceiptBody.extend({ reason: Reason });
const OverrideBody = z.object({
  findingKey: z.string().min(1).max(200),
  fingerprint: z.string().min(1).max(64),
  reason: Reason,
});
const PaymentBody = z.object({
  paidOn: z.iso.date(),
  amountPaise: Digits,
  mode: z.enum(PAYMENT_MODES),
  /** The UTR for a bank transfer or UPI; the cheque's number. */
  reference: z.string().trim().max(40).nullish(),
  tdsSection: z.enum(TDS_SECTIONS),
  tdsPaise: Digits,
  note: z.string().trim().max(PAYMENT_NOTE_MAX).nullish(),
});
const VoidBody = z.object({ reason: Reason });
const ListQuery = z.object({
  status: z.enum(OUTSIDE_PO_STATUSES).optional(),
  contextId: Id('pcx').optional(),
  supplierId: Id('osp').optional(),
});
const SupplierQuery = z.object({ archived: z.enum(['true', 'false']).optional() });

const iso = (d: Date | null) => d?.toISOString() ?? null;

const SupplierDto = z.object({
  id: z.string(),
  name: z.string(),
  gstin: z.string().nullable(),
  pan: z.string().nullable(),
  udyam: z.string().nullable(),
  contactName: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  addressLine: z.string().nullable(),
  city: z.string(),
  stateCode: z.string(),
  pincode: z.string().nullable(),
  status: z.enum(SUPPLIER_STATUSES),
  version: z.number().int(),
});
const OutsideLineDto = z.object({
  lineNo: z.number().int(),
  variantId: z.string().nullable(),
  itemKey: z.string(),
  description: z.string(),
  hsn: z.string().nullable(),
  unit: z.enum(PRICE_UNITS),
  quantity: z.number().int(),
  ratePaise: z.string(),
  taxablePaise: z.string(),
  gstRateBps: z.number().int(),
  gstPaise: z.string(),
  totalPaise: z.string(),
  boqRowNo: z.number().int().nullable(),
});
const OrderDto = z.object({
  id: z.string(),
  number: z.string().nullable(),
  status: z.enum(OUTSIDE_PO_STATUSES),
  supplierId: z.string(),
  supplierName: z.string(),
  contextId: z.string(),
  siteName: z.string(),
  boqId: z.string().nullable(),
  lines: z.array(OutsideLineDto),
  freightPaise: z.string(),
  freightGstRateBps: z.number().int(),
  freightGstPaise: z.string(),
  taxablePaise: z.string(),
  gstPaise: z.string(),
  totalPaise: z.string(),
  wantedBy: z.string().nullable(),
  termsNote: z.string().nullable(),
  approvalId: z.string().nullable(),
  issuedAt: When.nullable(),
  closedAt: When.nullable(),
  closeReason: z.string().nullable(),
  cancelledAt: When.nullable(),
  cancelReason: z.string().nullable(),
  createdAt: When,
  updatedAt: When,
  version: z.number().int(),
});
const ReceiptLineDto = z.object({
  lineNo: z.number().int(),
  shipped: z.number().int(),
  counted: z.number().int(),
  accepted: z.number().int(),
  damaged: z.number().int(),
  rejected: z.number().int(),
  short: z.number().int(),
  excess: z.number().int(),
  batch: z.string().nullable(),
  shade: z.string().nullable(),
  calibre: z.string().nullable(),
});
const ReceiptDto = z.object({
  id: z.string(),
  rootId: z.string(),
  version: z.number().int(),
  supersedesId: z.string().nullable(),
  /** Whether this version is the one in force (no later correction replaced it). */
  current: z.boolean(),
  receivedAt: When,
  recordedAt: When,
  deliveryNote: z.string().nullable(),
  vehicleNumber: z.string().nullable(),
  lines: z.array(ReceiptLineDto),
  correctionReason: z.string().nullable(),
});
const PaymentDto = z.object({
  id: z.string(),
  paidOn: z.string(),
  amountPaise: z.string(),
  mode: z.enum(PAYMENT_MODES),
  reference: z.string().nullable(),
  tdsSection: z.enum(TDS_SECTIONS),
  tdsPaise: z.string(),
  note: z.string().nullable(),
  status: z.enum(PAYMENT_STATUSES),
  recordedAt: When,
  voidedAt: When.nullable(),
  voidReason: z.string().nullable(),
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
  fingerprint: z.string(),
  blocks: z.boolean(),
  overridden: z.boolean(),
});
const OrderViewDto = z.object({
  order: OrderDto,
  supplier: SupplierDto,
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      ordered: z.number().int(),
      counted: z.number().int(),
      accepted: z.number().int(),
      damaged: z.number().int(),
      rejected: z.number().int(),
      open: z.number().int(),
    }),
  ),
  receipts: z.array(ReceiptDto),
  documents: z.array(SupplierDocumentDto),
  match: z.object({
    status: z.enum(MATCH_STATUSES),
    blocking: z.boolean(),
    findings: z.array(FindingDto),
    overrides: z.array(
      z.object({
        id: z.string(),
        findingKey: z.string(),
        code: z.string(),
        reason: z.string(),
        decidedAt: When,
      }),
    ),
  }),
  payments: z.array(PaymentDto),
  invoicedPaise: z.string(),
  settledPaise: z.string(),
  owedPaise: z.string(),
  tds: z.object({
    section: z.string(),
    thresholdPaise: z.string(),
    rateBps: z.number().int(),
    hasPan: z.boolean(),
    yearToDatePaise: z.string(),
    suggestedPaise: z.string(),
  }),
  /** What the reader may do here. */
  may: z.object({
    prepare: z.boolean(),
    place: z.boolean(),
    receive: z.boolean(),
    approve: z.boolean(),
  }),
});

export const supplierOut = (x: OutsideSupplier): z.infer<typeof SupplierDto> => ({
  id: x.id,
  name: x.name,
  gstin: x.gstin,
  pan: x.pan,
  udyam: x.udyam,
  contactName: x.contactName,
  phone: x.phone,
  email: x.email,
  addressLine: x.addressLine,
  city: x.city,
  stateCode: x.stateCode,
  pincode: x.pincode,
  status: x.status,
  version: x.version,
});

const orderOut = (
  x: OutsidePurchaseOrder,
  names: { supplier: string; site: string },
): z.infer<typeof OrderDto> => ({
  id: x.id,
  number: x.number,
  status: x.status,
  supplierId: x.supplierId,
  supplierName: names.supplier,
  contextId: x.procurementContextId,
  siteName: names.site,
  boqId: x.boqImportId,
  lines: x.lines,
  freightPaise: String(x.freightPaise),
  freightGstRateBps: x.freightGstRateBps,
  freightGstPaise: String(x.freightGstPaise),
  taxablePaise: String(x.taxablePaise),
  gstPaise: String(x.gstPaise),
  totalPaise: String(x.totalPaise),
  wantedBy: x.wantedBy,
  termsNote: x.termsNote,
  approvalId: x.approvalId,
  issuedAt: iso(x.issuedAt),
  closedAt: iso(x.closedAt),
  closeReason: x.closeReason,
  cancelledAt: iso(x.cancelledAt),
  cancelReason: x.cancelReason,
  createdAt: x.createdAt.toISOString(),
  updatedAt: x.updatedAt.toISOString(),
  version: x.version,
});

const receiptOut = (x: OutsideReceipt, all: readonly OutsideReceipt[]) => ({
  id: x.id,
  rootId: x.rootId,
  version: x.version,
  supersedesId: x.supersedesId,
  current: !all.some((r) => r.supersedesId === x.id),
  receivedAt: x.receivedAt.toISOString(),
  recordedAt: x.recordedAt.toISOString(),
  deliveryNote: x.deliveryNote,
  vehicleNumber: x.vehicleNumber,
  lines: x.lines.map((l) => ({
    lineNo: l.lineNo,
    shipped: l.shipped,
    counted: l.counted,
    accepted: l.accepted,
    damaged: l.damaged,
    rejected: l.rejected,
    short: l.short,
    excess: l.excess,
    batch: l.batch,
    shade: l.shade,
    calibre: l.calibre,
  })),
  correctionReason: x.correctionReason,
});

export const paymentOut = (x: OutsidePayment): z.infer<typeof PaymentDto> => ({
  id: x.id,
  paidOn: x.paidOn,
  amountPaise: String(x.amountPaise),
  mode: x.mode,
  reference: x.reference,
  tdsSection: x.tdsSection,
  tdsPaise: String(x.tdsPaise),
  note: x.note,
  status: x.status,
  recordedAt: x.recordedAt.toISOString(),
  voidedAt: iso(x.voidedAt),
  voidReason: x.voidReason,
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
  fingerprint: f.fingerprint,
  blocks: f.blocks,
  overridden: f.overridden !== null,
});

export interface OutsideRouteDeps {
  suppliers: OutsideSuppliers;
  orders: OutsidePurchases;
  receipts: OutsideReceipts;
  settlement: OutsideSettlement;
  documents: SupplierDocuments;
  settings: SettingsReader;
  fileUrls(ids: readonly string[]): Promise<Map<string, { url: string | null }>>;
}

export function registerOutsidePurchaseRoutes(app: ZodApp, deps: OutsideRouteDeps): void {
  const { suppliers, orders, receipts, settlement, documents, settings } = deps;
  const rateLimit = {
    max: () => settings.at(OUTSIDE_WRITES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `outside:${principal.userId}` : request.ip;
    },
  };
  const permissionsOf = (request: FastifyRequest) =>
    (request.principal as { permissions?: readonly string[] } | null)?.permissions ?? [];
  const keyOf = (request: FastifyRequest) => {
    const key = idempotencyKeyOf(request);
    if (!key) {
      throw new AppError(
        'IDEMPOTENCY_KEY_REQUIRED',
        422,
        'Send an Idempotency-Key header: a retry must not record this twice.',
      );
    }
    return key;
  };

  async function viewOut(
    view: OutsideOrderView,
    may: z.infer<typeof OrderViewDto>['may'],
  ): Promise<z.infer<typeof OrderViewDto>> {
    const urls = await deps.fileUrls(view.documents.map((doc) => doc.fileId));
    return {
      order: orderOut(view.order, { supplier: view.supplier.name, site: view.siteName }),
      supplier: supplierOut(view.supplier),
      lines: view.totals.map((t) => ({
        lineNo: t.lineNo,
        ordered: t.ordered,
        counted: t.counted,
        accepted: t.accepted,
        damaged: t.damaged,
        rejected: t.rejected,
        open: t.open,
      })),
      receipts: view.receipts.map((r) => receiptOut(r, view.receipts)),
      documents: view.documents.map((doc) =>
        documentOut(doc, { fileUrl: urls.get(doc.fileId)?.url ?? null, reconciled: null }),
      ),
      match: {
        status: view.match.status,
        blocking: view.match.blocking,
        findings: view.match.findings.map(findingOut),
        overrides: view.match.overrides.map((o) => ({
          id: o.id,
          findingKey: o.findingKey,
          code: o.code,
          reason: o.reason,
          decidedAt: o.decidedAt.toISOString(),
        })),
      },
      payments: view.payments.map(paymentOut),
      invoicedPaise: String(view.invoicedPaise),
      settledPaise: String(view.settledPaise),
      owedPaise: String(view.owedPaise),
      tds: {
        section: view.tds.section,
        thresholdPaise: String(view.tds.thresholdPaise),
        rateBps: view.tds.rateBps,
        hasPan: view.tds.hasPan,
        yearToDatePaise: String(view.tds.yearToDatePaise),
        suggestedPaise: String(view.tds.suggestedPaise),
      },
      may,
    };
  }

  const mayOf = (request: FastifyRequest) => {
    const has = permissionsOf(request);
    return {
      prepare: has.includes('org:purchases:prepare'),
      place: has.includes('org:purchases:place'),
      receive: has.includes('org:purchases:receive'),
      approve: has.includes('org:purchases:approve'),
    };
  };
  const NONE = { prepare: false, place: false, receive: false, approve: false };

  async function listOut(orgId: string, rows: readonly OutsidePurchaseOrder[]) {
    const names = await orders.namesFor(orgId, rows);
    return rows.map((r) =>
      orderOut(r, {
        supplier: names.suppliers.get(r.supplierId)?.name ?? '',
        site: names.sites.get(r.procurementContextId) ?? '',
      }),
    );
  }

  async function orderView(request: FastifyRequest, orgId: string, poId: string) {
    return viewOut(await settlement.view(orgId, poId), mayOf(request));
  }

  // ---- Suppliers (O-S1) ----
  app.get(
    '/v1/orgs/:orgId/outside-suppliers',
    {
      config: ORG_READ,
      schema: {
        operationId: 'outsideSuppliers',
        tags,
        params: OrgParams,
        querystring: SupplierQuery,
        response: { 200: z.object({ suppliers: z.array(SupplierDto) }) },
      },
    },
    async (request) => ({
      suppliers: (
        await suppliers.list(request.params.orgId, request.query.archived === 'true')
      ).map(supplierOut),
    }),
  );
  app.post(
    '/v1/orgs/:orgId/outside-suppliers',
    {
      config: { ...ORG_PREPARE, rateLimit },
      schema: {
        operationId: 'addOutsideSupplier',
        tags,
        params: OrgParams,
        /** 422 `SUPPLIER_INVALID`; 409 `SUPPLIER_EXISTS`, `SUPPLIER_LIMIT`, `OUTSIDE_PURCHASES_OFF`. */
        body: SupplierBody,
        response: { 201: SupplierDto },
      },
    },
    async (request, reply) => {
      const row = await suppliers.create(request.params.orgId, request.body, actorOf(request));
      return reply.code(201).send(supplierOut(row));
    },
  );
  app.put(
    '/v1/orgs/:orgId/outside-suppliers/:supplierId',
    {
      config: { ...ORG_PREPARE, rateLimit },
      schema: {
        operationId: 'changeOutsideSupplier',
        tags,
        params: SupplierParams,
        /** 409 `SUPPLIER_CHANGED`, `SUPPLIER_EXISTS`, `SUPPLIER_ARCHIVED`. */
        body: SupplierBody.extend({ version: z.number().int().min(1) }),
        response: { 200: SupplierDto },
      },
    },
    async (request) =>
      supplierOut(
        await suppliers.update(
          request.params.orgId,
          request.params.supplierId,
          request.body,
          actorOf(request),
        ),
      ),
  );
  app.post(
    '/v1/orgs/:orgId/outside-suppliers/:supplierId/archive',
    {
      config: { ...ORG_PREPARE, rateLimit },
      schema: {
        operationId: 'archiveOutsideSupplier',
        tags,
        params: SupplierParams,
        /** 409 `SUPPLIER_IN_USE`, `SUPPLIER_CHANGED`. */
        body: VersionBody,
        response: { 200: SupplierDto },
      },
    },
    async (request) =>
      supplierOut(
        await suppliers.archive(
          request.params.orgId,
          request.params.supplierId,
          request.body.version,
          actorOf(request),
        ),
      ),
  );

  // ---- Orders (O-P1 to O-P5) ----
  app.get(
    '/v1/orgs/:orgId/outside-purchase-orders',
    {
      config: ORG_READ,
      schema: {
        operationId: 'outsidePurchaseOrders',
        tags,
        params: OrgParams,
        querystring: ListQuery,
        response: { 200: z.object({ orders: z.array(OrderDto) }) },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      return { orders: await listOut(orgId, await orders.list(orgId, request.query)) };
    },
  );
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders',
    {
      config: { ...ORG_PREPARE, rateLimit },
      schema: {
        operationId: 'draftOutsidePurchaseOrder',
        tags,
        params: OrgParams,
        headers: IdempotencyHeaders,
        /** 422 `OUTSIDE_PO_INVALID`, `SITE_CLOSED`; 409 `IDEMPOTENCY_MISMATCH`, `SUPPLIER_ARCHIVED`. */
        body: DraftBody,
        response: { 201: OrderViewDto },
      },
    },
    async (request, reply) => {
      const { orgId } = request.params;
      const row = await orders.draft(orgId, request.body, keyOf(request), actorOf(request));
      return reply.code(201).send(await orderView(request, orgId, row.id));
    },
  );
  app.get(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId',
    {
      config: ORG_READ,
      schema: {
        operationId: 'outsidePurchaseOrder',
        tags,
        params: PoParams,
        response: { 200: OrderViewDto },
      },
    },
    async (request) => orderView(request, request.params.orgId, request.params.poId),
  );
  app.put(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId',
    {
      config: { ...ORG_PREPARE, rateLimit },
      schema: {
        operationId: 'reviseOutsidePurchaseOrder',
        tags,
        params: PoParams,
        /** 409 `OUTSIDE_PO_CHANGED`, `OUTSIDE_PO_NOT_DRAFT`; 422 `OUTSIDE_PO_INVALID`. */
        body: ReviseBody,
        response: { 200: OrderViewDto },
      },
    },
    async (request) => {
      const { orgId, poId } = request.params;
      await orders.revise(orgId, poId, request.body, actorOf(request));
      return orderView(request, orgId, poId);
    },
  );
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId/approval',
    {
      config: { ...ORG_PREPARE, rateLimit },
      schema: {
        operationId: 'askOutsidePurchaseApproval',
        tags,
        params: PoParams,
        /** 409 `PURCHASE_APPROVAL_NOT_NEEDED`, `PURCHASE_APPROVAL_LIMIT`, `OUTSIDE_PO_CHANGED`. */
        body: AskBody,
        response: {
          200: z.object({
            approvalId: z.string(),
            status: z.string().describe('The request’s state: pending, approved, …'),
          }),
        },
      },
    },
    async (request) => {
      const { orgId, poId } = request.params;
      const row = await orders.askApproval(
        orgId,
        poId,
        request.body.version,
        request.body.note,
        actorOf(request),
      );
      return { approvalId: row.id, status: row.status };
    },
  );
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId/issue',
    {
      config: { ...ORG_PLACE, rateLimit },
      schema: {
        operationId: 'issueOutsidePurchaseOrder',
        tags,
        params: PoParams,
        /**
         * 409 `PURCHASE_APPROVAL_REQUIRED`, `_PENDING`, `_STALE`, `_REVOKED`, `BUDGET_EXCEEDED`,
         * `OUTSIDE_PO_CHANGED`, `OUTSIDE_PO_NOT_DRAFT`; 422 `OUTSIDE_PO_INVALID`, `SITE_CLOSED`.
         */
        body: VersionBody,
        response: { 200: OrderViewDto },
      },
    },
    async (request) => {
      const { orgId, poId } = request.params;
      await orders.issue(orgId, poId, request.body.version, actorOf(request));
      return orderView(request, orgId, poId);
    },
  );
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId/cancel',
    {
      config: { ...ORG_PLACE, rateLimit },
      schema: {
        operationId: 'cancelOutsidePurchaseOrder',
        tags,
        params: PoParams,
        /** 409 `OUTSIDE_RECEIVED`, `OUTSIDE_PAID`, `OUTSIDE_PO_CHANGED`, `OUTSIDE_PO_CLOSED`. */
        body: ReasonBody,
        response: { 200: OrderViewDto },
      },
    },
    async (request) => {
      const { orgId, poId } = request.params;
      const { version, reason } = request.body;
      await orders.cancel(orgId, poId, version, reason, actorOf(request));
      return orderView(request, orgId, poId);
    },
  );
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId/close',
    {
      config: { ...ORG_PLACE, rateLimit },
      schema: {
        operationId: 'closeOutsidePurchaseOrder',
        tags,
        params: PoParams,
        /** 409 `OUTSIDE_NOTHING_RECEIVED`, `OUTSIDE_PO_NOT_ISSUED`, `OUTSIDE_PO_CHANGED`. */
        body: ReasonBody,
        response: { 200: OrderViewDto },
      },
    },
    async (request) => {
      const { orgId, poId } = request.params;
      const { version, reason } = request.body;
      await orders.close(orgId, poId, version, reason, actorOf(request));
      return orderView(request, orgId, poId);
    },
  );

  // ---- Receipts (O-R1, O-R2) ----
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId/receipts',
    {
      config: { ...ORG_RECEIVE, rateLimit },
      schema: {
        operationId: 'recordOutsideReceipt',
        tags,
        params: PoParams,
        headers: IdempotencyHeaders,
        /**
         * 409 `OUTSIDE_PO_NOT_ISSUED`, `SITE_STOCK_IN_USE`, `IDEMPOTENCY_MISMATCH`; 422
         * `RECEIPT_INVALID`, `OVER_ORDERED`, `RECEIVED_AT_INVALID`, `IDEMPOTENCY_KEY_REQUIRED`.
         */
        body: ReceiptBody,
        response: { 201: OrderViewDto },
      },
    },
    async (request, reply) => {
      const { orgId, poId } = request.params;
      await receipts.record(orgId, poId, request.body, keyOf(request), actorOf(request));
      return reply.code(201).send(await orderView(request, orgId, poId));
    },
  );
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId/receipts/:receiptId/corrections',
    {
      config: { ...ORG_RECEIVE, rateLimit },
      schema: {
        operationId: 'correctOutsideReceipt',
        tags,
        params: ReceiptParams,
        headers: IdempotencyHeaders,
        /** 409 `RECEIPT_SUPERSEDED`, `RECEIPT_VERSIONS`, `SITE_STOCK_IN_USE`. */
        body: CorrectionBody,
        response: { 201: OrderViewDto },
      },
    },
    async (request, reply) => {
      const { orgId, poId, receiptId } = request.params;
      await receipts.correct(
        orgId,
        poId,
        receiptId,
        request.body,
        keyOf(request),
        actorOf(request),
      );
      return reply.code(201).send(await orderView(request, orgId, poId));
    },
  );

  // ---- The supplier's documents (O-I1) and the match (O-I2, O-I3) ----
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId/documents/extract',
    {
      config: { ...ORG_RECEIVE, rateLimit },
      schema: {
        operationId: 'extractOutsideDocument',
        tags,
        params: PoParams,
        body: ExtractBody,
        /** 422 `FILE_INVALID`, `DOCUMENT_INVALID`; 409 `PHOTO_NOT_READY`. */
        response: { 200: aiAnswerSchema(ExtractedDto) },
      },
    },
    async (request) => {
      const place = await settlement.place(request.params.orgId, request.params.poId);
      return aiAnswer(await documents.extract(place, request.body, actorOf(request)));
    },
  );
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId/documents',
    {
      config: { ...ORG_RECEIVE, rateLimit },
      schema: {
        operationId: 'recordOutsideDocument',
        tags,
        params: PoParams,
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
      const doc = await settlement.record(
        request.params.orgId,
        request.params.poId,
        request.body,
        idempotencyKeyOf(request),
        actorOf(request),
      );
      const urls = await deps.fileUrls([doc.fileId]);
      return reply
        .code(201)
        .send(documentOut(doc, { fileUrl: urls.get(doc.fileId)?.url ?? null, reconciled: null }));
    },
  );
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId/documents/:documentId/confirm',
    {
      config: { ...ORG_RECEIVE, rateLimit },
      schema: {
        operationId: 'confirmOutsideDocument',
        tags,
        params: DocParams,
        /** 403 `SELF_CONFIRM`; 409 `DOCUMENT_CHANGED`, `DOCUMENT_NOT_DRAFT`. */
        body: VersionBody,
        response: { 200: SupplierDocumentDto },
      },
    },
    async (request) => {
      const place = await settlement.place(request.params.orgId, request.params.poId);
      const doc = await documents.confirm(
        place,
        request.params.documentId,
        request.body.version,
        actorOf(request),
      );
      const urls = await deps.fileUrls([doc.fileId]);
      return documentOut(doc, { fileUrl: urls.get(doc.fileId)?.url ?? null, reconciled: null });
    },
  );
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId/documents/:documentId/withdraw',
    {
      config: { ...ORG_RECEIVE, rateLimit },
      schema: {
        operationId: 'withdrawOutsideDocument',
        tags,
        params: DocParams,
        /** 409 `DOCUMENT_CHANGED`, `DOCUMENT_WITHDRAWN`, `DOCUMENT_CREDITED`, `OUTSIDE_PAID_BEYOND`. */
        body: WithdrawBody,
        response: { 200: SupplierDocumentDto },
      },
    },
    async (request) => {
      const place = await settlement.place(request.params.orgId, request.params.poId);
      await settlement.assertWithdrawable(
        request.params.orgId,
        request.params.poId,
        request.params.documentId,
      );
      const doc = await documents.withdraw(
        place,
        request.params.documentId,
        request.body,
        actorOf(request),
      );
      const urls = await deps.fileUrls([doc.fileId]);
      return documentOut(doc, { fileUrl: urls.get(doc.fileId)?.url ?? null, reconciled: null });
    },
  );
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId/overrides',
    {
      config: { ...ORG_APPROVE, rateLimit },
      schema: {
        operationId: 'overrideOutsideFinding',
        tags,
        params: PoParams,
        /** 409 `FINDING_CHANGED`, `OVERRIDE_DECIDED`. */
        body: OverrideBody,
        response: { 200: OrderViewDto },
      },
    },
    async (request) => {
      const { orgId, poId } = request.params;
      await settlement.override(orgId, poId, request.body, actorOf(request));
      return orderView(request, orgId, poId);
    },
  );

  // ---- Payments (O-M1 to O-M3) ----
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId/payments',
    {
      config: { ...ORG_PLACE, rateLimit },
      schema: {
        operationId: 'recordOutsidePayment',
        tags,
        params: PoParams,
        headers: IdempotencyHeaders,
        /**
         * 409 `PAYMENT_BEYOND_OWED`, `MATCH_FINDINGS_OPEN`, `OUTSIDE_PO_NOT_ISSUED`,
         * `IDEMPOTENCY_MISMATCH`; 422 `PAYMENT_INVALID`, `IDEMPOTENCY_KEY_REQUIRED`.
         */
        body: PaymentBody,
        response: {
          201: z.object({
            payment: PaymentDto,
            /** `cash_over_limit`: a day's cash to the supplier past the limit (s.40A(3)). */
            warnings: z.array(z.enum(['cash_over_limit'])),
          }),
        },
      },
    },
    async (request, reply) => {
      const { orgId, poId } = request.params;
      const made = await settlement.pay(
        orgId,
        poId,
        request.body,
        keyOf(request),
        actorOf(request),
      );
      return reply.code(201).send({
        payment: paymentOut(made.payment),
        warnings: made.warnings as 'cash_over_limit'[],
      });
    },
  );
  app.post(
    '/v1/orgs/:orgId/outside-purchase-orders/:poId/payments/:paymentId/void',
    {
      config: { ...ORG_PLACE, rateLimit },
      schema: {
        operationId: 'voidOutsidePayment',
        tags,
        params: PaymentParams,
        body: VoidBody,
        response: { 200: PaymentDto },
      },
    },
    async (request) => {
      const { orgId, poId, paymentId } = request.params;
      return paymentOut(
        await settlement.voidPayment(orgId, poId, paymentId, request.body.reason, actorOf(request)),
      );
    },
  );

  // ---- Ops, read only (O-V2) ----
  app.get(
    '/admin/orgs/:orgId/outside-purchase-orders',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'opsOutsidePurchaseOrders',
        tags,
        params: OrgParams,
        querystring: ListQuery,
        response: { 200: z.object({ orders: z.array(OrderDto) }) },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      return { orders: await listOut(orgId, await orders.list(orgId, request.query)) };
    },
  );
  app.get(
    '/admin/orgs/:orgId/outside-purchase-orders/:poId',
    {
      config: STAFF_READ,
      schema: {
        operationId: 'opsOutsidePurchaseOrder',
        tags,
        params: PoParams,
        response: { 200: OrderViewDto },
      },
    },
    async (request) =>
      viewOut(await settlement.view(request.params.orgId, request.params.poId), NONE),
  );
}
