// Invoices, tax reports, payment links and the ledger export (docs/design/invoices-and-tax.md §4).
import { Paise, type ZodApp } from '@platform/http';
import { AppError, MoneyWire } from '@platform/kernel';
import { z } from 'zod';
import type { Invoice, InvoiceLine } from '../invoices/invoices';
import {
  LEVY_CODE,
  LEVY_COMPUTATIONS,
  levyAmountOf,
  lineLevyOf,
  MAX_LEVY_RATE_BPS,
  RETURN_COLUMN,
  type LevyAmount,
  type LineLevyJson,
} from '../invoices/levies';
import { istMonth, tdsQuarter } from '../invoices/reports';
import { HEAD_CODE, type Withholding } from '../releases/withholding';
import type { PaymentServices } from '../services';
import { actor, IdempotencyHeaders } from './dto';

const STAFF_OR_SERVICE = ['staff', 'service'] as const;
const Id = z.string().max(64);
const money = (paise: bigint) => ({ amountPaise: paise.toString(), currency: 'INR' as const });

/** A levy besides GST on a document (adaptability.md §4.2, R3-16), by code. */
const LevyDto = z.object({
  code: z.string(),
  /** How the invoice prints it. */
  label: z.string(),
  /** Where GSTR-1, GSTR-8 inputs and the Tally export report it. */
  returnColumn: z.string(),
  amount: MoneyWire,
});
/** A line's levy, with how it was computed; a credit note's share has no base. */
const LineLevyDto = LevyDto.extend({
  computation: z.enum(LEVY_COMPUTATIONS),
  rateBps: z.number().int(),
  specificPaise: z.string().nullable(),
  uqc: z.string().nullable(),
  base: MoneyWire.nullable(),
});
/** Levies by return column (R3-16). */
const ColumnDto = z.object({ returnColumn: z.string(), amount: MoneyWire });

const levyOut = (l: LevyAmount): z.infer<typeof LevyDto> => ({
  code: l.code,
  label: l.label,
  returnColumn: l.returnColumn,
  amount: money(l.amountPaise),
});
const lineLevyOut = (json: LineLevyJson): z.infer<typeof LineLevyDto> => {
  const l = lineLevyOf(json);
  return {
    ...levyOut(l),
    computation: l.computation,
    rateBps: l.rateBps,
    specificPaise: l.specificPaise === null ? null : l.specificPaise.toString(),
    uqc: l.uqc,
    base: l.basePaise === null ? null : money(l.basePaise),
  };
};
const columnsOut = (columns: readonly { returnColumn: string; amountPaise: bigint }[]) =>
  columns.map((c) => ({ returnColumn: c.returnColumn, amount: money(c.amountPaise) }));
/** Only with a levy, so a document without one answers as before (C10). */
const leviesPart = (levies: readonly LevyAmount[]) =>
  levies.length ? { levies: levies.map(levyOut) } : {};
const columnsPart = (columns: readonly { returnColumn: string; amountPaise: bigint }[]) =>
  columns.length ? { levies: columnsOut(columns) } : {};

const InvoiceLineDto = z.object({
  lineNo: z.number().int(),
  /** A credit note's line: the invoice line it credits. */
  originalLineNo: z.number().int().nullable(),
  description: z.string(),
  hsnCode: z.string(),
  quantity: z.string(),
  unit: z.string(),
  taxable: MoneyWire,
  /** The seller's own promotion's discount before GST, already out of `taxable` (S5). */
  discount: MoneyWire,
  gstRateBps: z.number().int(),
  cgst: MoneyWire,
  sgst: MoneyWire,
  igst: MoneyWire,
  /** Its levies besides GST and their sum (R3-16), in `total`; absent without one. */
  levy: MoneyWire.optional(),
  levies: z.array(LineLevyDto).optional(),
  total: MoneyWire,
});

/**
 * Where the invoice stands at the IRP (adaptability.md §4.4, R3-18); absent on an invoice that
 * needs no IRN. Recipients are shown only registered (and cancelled) ones.
 */
export const EInvoiceDto = z.object({
  status: z.enum(['pending', 'failed', 'registered', 'cancelled']),
  irn: z.string().nullable(),
  ackNo: z.string().nullable(),
  ackAt: z.iso.datetime().nullable(),
  /** The IRP's signed QR code (a JWT), printed as a QR image on the invoice. */
  signedQr: z.string().nullable(),
  cancelledAt: z.iso.datetime().nullable(),
});

export const einvoiceOut = (i: Invoice): z.infer<typeof EInvoiceDto> | undefined =>
  i.einvoiceStatus
    ? {
        status: i.einvoiceStatus,
        irn: i.irn,
        ackNo: i.irnAckNo,
        ackAt: i.irnAckAt?.toISOString() ?? null,
        signedQr: i.signedQr,
        cancelledAt: i.irnCancelledAt?.toISOString() ?? null,
      }
    : undefined;

export const InvoiceDto = z.object({
  id: z.string(),
  number: z.string(),
  kind: z.enum([
    'commission',
    'platform_fee',
    'service_9_5',
    'supply',
    'credit_note',
    'subscription',
    'platform_service',
    // FG-05: a supplier's debit note against its goods invoice (gst-documents.md §3).
    'debit_note',
  ]),
  issuerGstin: z.string(),
  /** The supplier's legal name on `supply` invoices; null where {Brand} issued it. */
  issuerName: z.string().nullable(),
  /** The supplier's registered business address (Rule 46); null where {Brand} issued it. */
  issuerAddress: z.string().nullable(),
  recipientKind: z.string(),
  recipientRef: z.string(),
  recipientGstin: z.string().nullable(),
  /** A business buyer's legal name and address (trade-accounts.md T3); null for a consumer. */
  recipientName: z.string().nullable(),
  recipientAddress: z.string().nullable(),
  placeOfSupply: z.string(),
  /** The SAC, or a goods invoice's first HSN (each line carries its own). */
  sacCode: z.string(),
  description: z.string(),
  taxable: MoneyWire,
  cgst: MoneyWire,
  sgst: MoneyWire,
  igst: MoneyWire,
  /** Its levies besides GST by code and their sum (R3-16), in `total`; absent without one. */
  levy: MoneyWire.optional(),
  levies: z.array(LevyDto).optional(),
  total: MoneyWire,
  holdId: z.string(),
  /** A credit or debit note's invoice. */
  originalInvoiceId: z.string().nullable(),
  issuedAt: z.iso.datetime(),
  /** The PDF in core-api's Documents & Media, once rendered. */
  documentMediaId: z.string().nullable(),
  /** Goods invoices and credit notes list their lines; other invoices have none. */
  lines: z.array(InvoiceLineDto),
  einvoice: EInvoiceDto.optional(),
});

const lineOut = (l: InvoiceLine): z.infer<typeof InvoiceLineDto> => ({
  lineNo: l.lineNo,
  originalLineNo: l.originalLineNo,
  description: l.description,
  hsnCode: l.hsnCode,
  quantity: l.quantity,
  unit: l.unit,
  taxable: money(l.taxablePaise),
  discount: money(l.discountPaise),
  gstRateBps: l.gstRateBps,
  cgst: money(l.cgstPaise),
  sgst: money(l.sgstPaise),
  igst: money(l.igstPaise),
  ...(l.levies.length ? { levy: money(l.levyPaise), levies: l.levies.map(lineLevyOut) } : {}),
  total: money(l.totalPaise),
});

export const invoiceOut = (
  i: Invoice,
  lines: readonly InvoiceLine[],
  mediaId: string | null,
): z.infer<typeof InvoiceDto> => ({
  id: i.id,
  number: i.number,
  kind: i.kind,
  issuerGstin: i.issuerGstin,
  issuerName: i.issuerName,
  issuerAddress: i.issuerAddress,
  recipientKind: i.recipientKind,
  recipientRef: i.recipientRef,
  recipientGstin: i.recipientGstin,
  recipientName: i.recipientName,
  recipientAddress: i.recipientAddress,
  placeOfSupply: i.placeOfSupply,
  sacCode: i.sacCode,
  description: i.description,
  taxable: money(i.taxablePaise),
  cgst: money(i.cgstPaise),
  sgst: money(i.sgstPaise),
  igst: money(i.igstPaise),
  ...(i.levies.length
    ? { levy: money(i.levyPaise), levies: i.levies.map((l) => levyOut(levyAmountOf(l))) }
    : {}),
  total: money(i.totalPaise),
  holdId: i.holdId,
  originalInvoiceId: i.originalInvoiceId,
  issuedAt: i.issuedAt.toISOString(),
  documentMediaId: mediaId,
  lines: lines.map(lineOut),
  // Only on an invoice that needs an IRN, so every other answers as before.
  ...(i.einvoiceStatus ? { einvoice: einvoiceOut(i) } : {}),
});

const Quantity = z.string().regex(/^\d{1,7}(\.\d{1,3})?$/, 'a quantity, up to three decimals');
const StateCode = z.string().regex(/^\d{2}$/);
const ISSUE = { auth: { permission: 'payments:invoice:issue', kinds: ['service'] } } as const;

/** A goods line's levy as Pricing computed it (R3-16): checked at its rate on its base. */
const LineLevyInput = z.object({
  code: z.string().regex(LEVY_CODE),
  label: z.string().trim().min(1).max(40),
  returnColumn: z.string().regex(RETURN_COLUMN),
  computation: z.enum(LEVY_COMPUTATIONS),
  rateBps: z.number().int().min(0).max(MAX_LEVY_RATE_BPS),
  specificPaise: Paise.nullable(),
  uqc: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  basePaise: Paise,
  amountPaise: Paise,
});
type LineLevyInputT = z.infer<typeof LineLevyInput>;
const lineLevyIn = (l: LineLevyInputT) => ({
  ...l,
  specificPaise: l.specificPaise === null ? null : BigInt(l.specificPaise),
  basePaise: BigInt(l.basePaise),
  amountPaise: BigInt(l.amountPaise),
});

/** Commerce's goods lines: the ledger checks each line's tax at its rate, never the rate. */
const Gstin = z.string().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/);
const GoodsInvoiceInput = z.object({
  payeeRef: z.string().startsWith('org_').max(64),
  supplier: z.object({
    gstin: Gstin,
    name: z.string().trim().min(1).max(200),
    address: z.string().trim().min(10).max(400),
  }),
  /** A business buyer (trade-accounts.md T3): its legal name, address and GSTIN when registered. */
  buyer: z
    .object({
      name: z.string().trim().min(1).max(200),
      gstin: Gstin.nullable(),
      address: z.string().trim().min(10).max(400).nullable(),
    })
    .optional(),
  placeOfSupply: StateCode,
  /**
   * FG-06 (seller-invoicing.md §3.3): the seller's documents need an IRN (core-api's answer from
   * its declared turnover); registered at the IRP when the buyer has a GSTIN. Not hashed: a replay
   * returns the invoice as first issued.
   */
  supplierEinvoicing: z.literal(true).optional(),
  lines: z
    .array(
      z.object({
        description: z.string().trim().min(1).max(300),
        hsnCode: z.string().regex(/^(\d{4}|\d{6}|\d{8})$/),
        quantity: Quantity,
        unit: z.string().regex(/^[A-Z]{3}$/, 'a GST unit quantity code'),
        taxablePaise: Paise,
        gstRateBps: z.number().int().min(0).max(10_000),
        gstPaise: Paise,
        /**
         * The seller's own promotion's discount before GST (seller-promotions.md S5), recorded on
         * the line; `taxablePaise` is already net of it.
         */
        discountPaise: Paise.optional(),
        /** Its levies besides GST (adaptability.md §4.2, R3-16); left out without one. */
        levies: z.array(LineLevyInput).max(20).optional(),
      }),
    )
    .min(1)
    .max(100),
});

const CreditNoteInput = z.object({
  reason: z.string().trim().min(3).max(200),
  lines: z
    .array(
      z.object({
        lineNo: z.number().int().min(1),
        quantity: Quantity,
        taxablePaise: Paise,
        gstPaise: Paise,
        /** The credited share of each of the line's levies, by code (R3-16). */
        levies: z
          .array(z.object({ code: z.string().regex(LEVY_CODE), amountPaise: Paise }))
          .max(20)
          .optional(),
      }),
    )
    .min(1)
    .max(100),
});

/**
 * FG-05 (gst-documents.md §3): a debit note's lines, each a line of the goods invoice with the
 * further taxable value and its GST at that line's rate; quantity "0" when only the price rose.
 */
const DebitNoteInput = z.object({
  reason: z.string().trim().min(3).max(200),
  lines: z
    .array(
      z.object({
        lineNo: z.number().int().min(1),
        quantity: Quantity,
        taxablePaise: Paise,
        gstPaise: Paise,
      }),
    )
    .min(1)
    .max(100),
});

/** A vendor's own invoice (toolkit.md §4): each line's GST is checked at its rate. */
const OwnInvoiceInput = z.object({
  subjectRef: z.string().regex(/^tki_[0-9A-HJKMNP-TV-Z]{26}$/),
  supplier: z.object({
    gstin: Gstin,
    name: z.string().trim().min(1).max(200),
    address: z.string().trim().min(10).max(400),
  }),
  buyer: z.object({
    name: z.string().trim().min(1).max(200),
    gstin: Gstin.nullable(),
    address: z.string().trim().min(3).max(400).nullable(),
  }),
  recipientRef: z.string().regex(/^tkc_[0-9A-HJKMNP-TV-Z]{26}$/),
  placeOfSupply: StateCode,
  prefix: z.string().regex(/^[A-Z][A-Z0-9]{0,2}$/),
  description: z.string().trim().min(1).max(300),
  lines: z
    .array(
      z.object({
        description: z.string().trim().min(1).max(300),
        code: z.string().regex(/^\d{4,8}$/),
        quantity: Quantity,
        unit: z.string().regex(/^[A-Z]{3}$/, 'a GST unit quantity code'),
        taxablePaise: Paise,
        gstRateBps: z.number().int().min(0).max(10_000),
        gstPaise: Paise,
      }),
    )
    .min(1)
    .max(100),
});

const IssuedDto = z.object({ invoice: InvoiceDto });

export function registerInvoiceRoutes(app: ZodApp, services: PaymentServices): void {
  app.get(
    '/v1/invoices',
    {
      config: { auth: { permission: 'payments:invoice:read', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'listInvoices',
        tags: ['invoices'],
        querystring: z.object({
          recipientRef: Id.optional(),
          holdId: Id.optional(),
          payeeRef: Id.optional(),
          /** These invoices, comma-separated (trade-extras.md E2: a business's statement). */
          ids: z
            .string()
            .transform((s) => [...new Set(s.split(',').filter(Boolean))])
            .pipe(z.array(Id).min(1).max(200))
            .optional(),
          /** Issued at or after this time (a statement's month, with `ids`). */
          issuedFrom: z.iso.datetime().optional(),
          /** Issued before this time. */
          issuedTo: z.iso.datetime().optional(),
          /** The platform's own invoices under this registration (cities.md C5). */
          platformGstin: Gstin.optional(),
        }),
        response: { 200: z.object({ invoices: z.array(InvoiceDto) }) },
      },
    },
    async (request) => {
      const { issuedFrom, issuedTo, ...filter } = request.query;
      const found = await services.invoices.list({
        ...filter,
        issuedFrom: issuedFrom ? new Date(issuedFrom) : undefined,
        issuedTo: issuedTo ? new Date(issuedTo) : undefined,
      });
      return {
        invoices: found.map(({ invoice, mediaId, lines }) => invoiceOut(invoice, lines, mediaId)),
      };
    },
  );

  app.post(
    '/v1/holds/:holdId/supply-invoice',
    {
      config: ISSUE,
      schema: {
        operationId: 'issueGoodsInvoice',
        tags: ['invoices'],
        params: z.object({ holdId: Id }),
        body: GoodsInvoiceInput,
        response: { 200: IssuedDto, 201: IssuedDto },
      },
    },
    async (request, reply) => {
      const { lines, ...rest } = request.body;
      const issued = await services.goods.issueGoods(
        request.params.holdId,
        {
          ...rest,
          lines: lines.map(({ discountPaise, levies, ...l }) => ({
            ...l,
            taxablePaise: BigInt(l.taxablePaise),
            gstPaise: BigInt(l.gstPaise),
            ...(discountPaise ? { discountPaise: BigInt(discountPaise) } : {}),
            // Only with a levy, so a request without one hashes as before (R3-16).
            ...(levies?.length ? { levies: levies.map(lineLevyIn) } : {}),
          })),
        },
        actor(request),
      );
      return reply
        .code(issued.replayed ? 200 : 201)
        .send({ invoice: invoiceOut(issued.invoice, issued.lines, null) });
    },
  );

  app.post(
    '/v1/invoices/:invoiceId/credit-notes',
    {
      config: ISSUE,
      schema: {
        operationId: 'issueCreditNote',
        tags: ['invoices'],
        params: z.object({ invoiceId: Id }),
        headers: IdempotencyHeaders,
        body: CreditNoteInput,
        response: { 200: IssuedDto, 201: IssuedDto },
      },
    },
    async (request, reply) => {
      const issued = await services.goods.creditNote(
        request.params.invoiceId,
        {
          reason: request.body.reason,
          lines: request.body.lines.map(({ levies, ...l }) => ({
            ...l,
            taxablePaise: BigInt(l.taxablePaise),
            gstPaise: BigInt(l.gstPaise),
            ...(levies?.length
              ? {
                  levies: levies.map((v) => ({ code: v.code, amountPaise: BigInt(v.amountPaise) })),
                }
              : {}),
          })),
        },
        request.headers['idempotency-key'],
        actor(request),
      );
      return reply
        .code(issued.replayed ? 200 : 201)
        .send({ invoice: invoiceOut(issued.invoice, issued.lines, null) });
    },
  );

  app.post(
    '/v1/invoices/:invoiceId/debit-notes',
    {
      config: ISSUE,
      schema: {
        operationId: 'issueDebitNote',
        tags: ['invoices'],
        params: z.object({ invoiceId: Id }),
        headers: IdempotencyHeaders,
        body: DebitNoteInput,
        response: { 200: IssuedDto, 201: IssuedDto },
      },
    },
    async (request, reply) => {
      const issued = await services.goods.debitNote(
        request.params.invoiceId,
        {
          reason: request.body.reason,
          lines: request.body.lines.map((l) => ({
            ...l,
            taxablePaise: BigInt(l.taxablePaise),
            gstPaise: BigInt(l.gstPaise),
          })),
        },
        request.headers['idempotency-key'],
        actor(request),
      );
      return reply
        .code(issued.replayed ? 200 : 201)
        .send({ invoice: invoiceOut(issued.invoice, issued.lines, null) });
    },
  );

  // A vendor's own invoices for its off-platform clients (docs/design/toolkit.md K3, K4, §4):
  // issued on its behalf in its own series, outside any hold, once per subject.
  app.post(
    '/v1/parties/:partyRef/invoices',
    {
      config: ISSUE,
      schema: {
        operationId: 'issuePartyInvoice',
        tags: ['invoices'],
        params: z.object({ partyRef: z.string().startsWith('org_').max(64) }),
        body: OwnInvoiceInput,
        response: { 200: IssuedDto, 201: IssuedDto },
      },
    },
    async (request, reply) => {
      const { lines, ...rest } = request.body;
      const issued = await services.own.issue(
        request.params.partyRef,
        {
          ...rest,
          lines: lines.map((l) => ({
            ...l,
            taxablePaise: BigInt(l.taxablePaise),
            gstPaise: BigInt(l.gstPaise),
          })),
        },
        actor(request),
      );
      return reply
        .code(issued.replayed ? 200 : 201)
        .send({ invoice: invoiceOut(issued.invoice, issued.lines, null) });
    },
  );

  app.post(
    '/v1/parties/:partyRef/invoices/:invoiceId/cancel',
    {
      config: ISSUE,
      schema: {
        operationId: 'cancelPartyInvoice',
        tags: ['invoices'],
        params: z.object({ partyRef: z.string().startsWith('org_').max(64), invoiceId: Id }),
        body: z.object({ reason: z.string().trim().min(3).max(200) }),
        response: { 200: IssuedDto, 201: IssuedDto },
      },
    },
    async (request, reply) => {
      const issued = await services.own.cancel(
        request.params.partyRef,
        request.params.invoiceId,
        request.body.reason,
        actor(request),
      );
      return reply
        .code(issued.replayed ? 200 : 201)
        .send({ invoice: invoiceOut(issued.invoice, issued.lines, null) });
    },
  );

  // The returns name suppliers' GSTINs and deductees' full PANs: Finance staff only (SVC-13).
  // Services read a payee's totals through the tax summary (`payments:tax:summary`).
  const TAX = { auth: { permission: 'payments:tax:read', kinds: ['staff'] } } as const;
  const Reconciliation = {
    reconciled: z.boolean(),
  };

  app.get(
    '/v1/tax/gstr8',
    {
      config: TAX,
      schema: {
        operationId: 'getGstr8Input',
        tags: ['tax'],
        querystring: z.object({
          month: z.string().regex(/^\d{4}-\d{2}$/),
          /** One state's return (cities.md C6): suppliers registered in that state only. */
          state: z
            .string()
            .regex(/^\d{2}$/)
            .optional(),
        }),
        response: {
          200: z.object({
            month: z.string(),
            /** The state asked for; null for the month in all. */
            stateCode: z.string().nullable(),
            suppliers: z.array(
              z.object({
                gstin: z.string(),
                /** The supplier's state: whose return it is in. */
                stateCode: z.string(),
                partyRef: z.string(),
                taxable: MoneyWire,
                tcsCgst: MoneyWire,
                tcsSgst: MoneyWire,
                tcsIgst: MoneyWire,
                /** Its supplies' levies besides GST by return column (R3-16); absent without. */
                levies: z.array(ColumnDto).optional(),
              }),
            ),
            /** Each state's return: the platform's registration there and its totals. */
            states: z.array(
              z.object({
                stateCode: z.string(),
                /** The platform's GSTIN in the state; null when it is not registered there. */
                platformGstin: z.string().nullable(),
                suppliers: z.number().int(),
                taxable: MoneyWire,
                reportedTcs: MoneyWire,
                postedTcs: MoneyWire,
                ...Reconciliation,
              }),
            ),
            reportedTcs: MoneyWire,
            postedTcs: MoneyWire,
            ...Reconciliation,
          }),
        },
      },
    },
    async (request) => {
      const r = await services.taxReports.gstr8(request.query.month, request.query.state);
      return {
        month: r.month,
        stateCode: r.stateCode,
        states: r.states.map((s) => ({
          stateCode: s.stateCode,
          platformGstin: s.platformGstin,
          suppliers: s.suppliers,
          taxable: money(s.taxablePaise),
          reportedTcs: money(s.reportedTcsPaise),
          postedTcs: money(s.postedTcsPaise),
          reconciled: s.reconciled,
        })),
        suppliers: r.suppliers.map((s) => ({
          gstin: s.gstin,
          stateCode: s.stateCode,
          partyRef: s.partyRef,
          taxable: money(s.taxablePaise),
          tcsCgst: money(s.tcsCgstPaise),
          tcsSgst: money(s.tcsSgstPaise),
          tcsIgst: money(s.tcsIgstPaise),
          ...('levies' in s ? columnsPart(s.levies) : {}),
        })),
        reportedTcs: money(r.reportedTcsPaise),
        postedTcs: money(r.postedTcsPaise),
        reconciled: r.reconciled,
      };
    },
  );

  // Levies besides GST in a month (adaptability.md §4.2, R3-16): by code and return column,
  // {Brand}'s own reconciled with its levy_payable postings, suppliers' on their behalf beside.
  app.get(
    '/v1/tax/levies',
    {
      config: TAX,
      schema: {
        operationId: 'getLeviesInput',
        tags: ['tax'],
        querystring: z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
        response: {
          200: z.object({
            month: z.string(),
            levies: z.array(
              z.object({
                code: z.string(),
                label: z.string(),
                returnColumn: z.string(),
                /** What {Brand}'s own invoices charged (s.9(5) supplies) and what it posted. */
                reported: MoneyWire,
                posted: MoneyWire,
                ...Reconciliation,
                /** What suppliers' invoices issued on their behalf charged, net of credit notes. */
                suppliers: MoneyWire,
              }),
            ),
            reported: MoneyWire,
            posted: MoneyWire,
            ...Reconciliation,
          }),
        },
      },
    },
    async (request) => {
      const r = await services.taxReports.levies(request.query.month);
      return {
        month: r.month,
        levies: r.levies.map((l) => ({
          code: l.code,
          label: l.label,
          returnColumn: l.returnColumn,
          reported: money(l.reportedPaise),
          posted: money(l.postedPaise),
          reconciled: l.reconciled,
          suppliers: money(l.suppliersPaise),
        })),
        reported: money(r.reportedPaise),
        posted: money(r.postedPaise),
        reconciled: r.reconciled,
      };
    },
  );

  app.get(
    '/v1/tax/tds-194o',
    {
      config: TAX,
      schema: {
        operationId: 'getTds194oInput',
        tags: ['tax'],
        querystring: z.object({
          fy: z.string().regex(/^\d{4}-\d{2}$/),
          quarter: z.coerce.number().int().min(1).max(4),
        }),
        response: {
          200: z.object({
            financialYear: z.string(),
            quarter: z.number().int(),
            payees: z.array(
              z.object({
                partyRef: z.string(),
                /** The deductee's PAN for the return, opened from its seal for this report. */
                pan: z.string(),
                gross: MoneyWire,
                tds: MoneyWire,
                exemptReleases: z.number().int(),
              }),
            ),
            reportedTds: MoneyWire,
            postedTds: MoneyWire,
            ...Reconciliation,
          }),
        },
      },
    },
    async (request) => {
      const r = await services.taxReports.tds194o(request.query.fy, request.query.quarter);
      return {
        financialYear: r.financialYear,
        quarter: r.quarter,
        payees: r.payees.map((p) => ({
          partyRef: p.partyRef,
          pan: p.pan,
          gross: money(p.grossPaise),
          tds: money(p.tdsPaise),
          exemptReleases: p.exemptReleases,
        })),
        reportedTds: money(r.reportedTdsPaise),
        postedTds: money(r.postedTdsPaise),
        reconciled: r.reconciled,
      };
    },
  );

  // Every withholding head's return input (adaptability.md §4.3): a month (a GST head's) or a
  // financial year's quarter (an income-tax head's), per head and payee, each head reconciled.
  app.get(
    '/v1/tax/withholdings',
    {
      config: TAX,
      schema: {
        operationId: 'getWithholdingsInput',
        tags: ['tax'],
        /** A month, or a financial year and a quarter. */
        querystring: z.object({
          month: z
            .string()
            .regex(/^\d{4}-\d{2}$/)
            .optional(),
          fy: z
            .string()
            .regex(/^\d{4}-\d{2}$/)
            .optional(),
          quarter: z.coerce.number().int().min(1).max(4).optional(),
          /** One head only. */
          head: z.string().regex(HEAD_CODE).optional(),
        }),
        response: {
          200: z.object({
            from: z.iso.datetime(),
            to: z.iso.datetime(),
            heads: z.array(
              z.object({
                head: z.string(),
                payees: z.array(
                  z.object({
                    partyRef: z.string(),
                    gstin: z.string().nullable(),
                    releases: z.number().int(),
                    gross: MoneyWire,
                    base: MoneyWire,
                    withheld: MoneyWire,
                    cgst: MoneyWire,
                    sgst: MoneyWire,
                    igst: MoneyWire,
                    exemptReleases: z.number().int(),
                  }),
                ),
                reported: MoneyWire,
                posted: MoneyWire,
                ...Reconciliation,
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const { month, fy, quarter, head } = request.query;
      const byQuarter = fy !== undefined && quarter !== undefined;
      if ((month !== undefined) === byQuarter) {
        throw new AppError(
          'PERIOD_INVALID',
          422,
          'Give a month, or a financial year and a quarter.',
        );
      }
      const period = month ? istMonth(month) : tdsQuarter(fy!, quarter!);
      const r = await services.taxReports.withholdings(period.from, period.to, head);
      return {
        from: period.from.toISOString(),
        to: period.to.toISOString(),
        heads: r.heads.map((h) => ({
          head: h.head,
          payees: h.payees.map((p) => ({
            partyRef: p.partyRef,
            gstin: p.gstin,
            releases: p.releases,
            gross: money(p.grossPaise),
            base: money(p.basePaise),
            withheld: money(p.withheldPaise),
            cgst: money(p.cgstPaise),
            sgst: money(p.sgstPaise),
            igst: money(p.igstPaise),
            exemptReleases: p.exemptReleases,
          })),
          reported: money(h.reportedPaise),
          posted: money(h.postedPaise),
          reconciled: h.reconciled,
        })),
      };
    },
  );

  // TC-07: each labour levy accumulated in a financial year's quarter, per payee, reconciled with
  // its postings: Finance's input for remitting it to the welfare board (not a remittance itself).
  app.get(
    '/v1/tax/labour-levies',
    {
      config: TAX,
      schema: {
        operationId: 'getLabourLeviesInput',
        tags: ['tax'],
        querystring: z.object({
          fy: z.string().regex(/^\d{4}-\d{2}$/),
          quarter: z.coerce.number().int().min(1).max(4),
        }),
        response: {
          200: z.object({
            from: z.iso.datetime(),
            to: z.iso.datetime(),
            levies: z.array(
              z.object({
                head: z.string(),
                payees: z.array(
                  z.object({
                    partyRef: z.string(),
                    releases: z.number().int(),
                    base: MoneyWire,
                    amount: MoneyWire,
                  }),
                ),
                /** Deducted from the vendors' payouts, and borne by the platform itself. */
                vendorBorne: MoneyWire,
                platformBorne: MoneyWire,
                reported: MoneyWire,
                posted: MoneyWire,
                ...Reconciliation,
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const period = tdsQuarter(request.query.fy, request.query.quarter);
      const r = await services.taxReports.labourLevies(period.from, period.to);
      return {
        from: period.from.toISOString(),
        to: period.to.toISOString(),
        levies: r.levies.map((l) => ({
          head: l.head,
          payees: l.payees.map((p) => ({
            partyRef: p.partyRef,
            releases: p.releases,
            base: money(p.basePaise),
            amount: money(p.amountPaise),
          })),
          vendorBorne: money(l.vendorBornePaise),
          platformBorne: money(l.platformBornePaise),
          reported: money(l.reportedPaise),
          posted: money(l.postedPaise),
          reconciled: l.reconciled,
        })),
      };
    },
  );

  app.get(
    '/v1/ledger/export',
    {
      config: { auth: { permission: 'ledger:export', kinds: ['staff'] } },
      schema: {
        operationId: 'exportLedger',
        tags: ['ledger'],
        querystring: z.object({ from: z.iso.datetime(), to: z.iso.datetime() }),
        response: { 200: z.string().describe('CSV, one line per posting') },
      },
    },
    async (request, reply) => {
      const csv = await services.taxReports.exportCsv(
        new Date(request.query.from),
        new Date(request.query.to),
      );
      return reply
        .type('text/csv; charset=utf-8')
        .header('content-disposition', 'attachment; filename="ledger.csv"')
        .serializer((payload) => String(payload))
        .send(csv);
    },
  );

  const LinkDto = z.object({
    id: z.string(),
    payeeRef: z.string(),
    amount: MoneyWire,
    purposeRef: z.string(),
    description: z.string(),
    status: z.enum(['created', 'paid']),
    shortUrl: z.string(),
    expiresAt: z.iso.datetime(),
    holdId: z.string().nullable(),
  });
  const linkOut = (l: Awaited<ReturnType<PaymentServices['links']['get']>>) => ({
    id: l.id,
    payeeRef: l.payeeRef,
    amount: money(l.amountPaise),
    purposeRef: l.purposeRef,
    description: l.description,
    status: l.status,
    shortUrl: l.shortUrl,
    expiresAt: l.expiresAt.toISOString(),
    holdId: l.holdId,
  });

  app.post(
    '/v1/payment-links',
    {
      config: { auth: { permission: 'payments:link:create', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'createPaymentLink',
        tags: ['payment-links'],
        body: z.object({
          payeeRef: z.string().startsWith('org_').max(64),
          amountPaise: z.string().regex(/^[1-9]\d{0,12}$/),
          purposeRef: z.string().min(1).max(64),
          description: z.string().trim().min(3).max(200),
          /** 1 to 30; `payments.links.default_days` (7) when left out (configuration.md S3). */
          expiresInDays: z.number().int().min(1).max(30).optional(),
        }),
        response: { 201: LinkDto },
      },
    },
    async (request, reply) => {
      const link = await services.links.create(
        { ...request.body, amountPaise: BigInt(request.body.amountPaise) },
        actor(request),
      );
      return reply.code(201).send(linkOut(link));
    },
  );

  app.get(
    '/v1/payment-links',
    {
      config: { auth: { permission: 'payments:link:create', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'listPaymentLinks',
        tags: ['payment-links'],
        querystring: z.object({ payeeRef: z.string().startsWith('org_').max(64) }),
        response: { 200: z.object({ links: z.array(LinkDto) }) },
      },
    },
    async (request) => ({
      links: (await services.links.listFor(request.query.payeeRef)).map(linkOut),
    }),
  );

  const StatementMoney = {
    gross: MoneyWire,
    commission: MoneyWire,
    commissionGst: MoneyWire,
    tds: MoneyWire,
    tcs: MoneyWire,
    net: MoneyWire,
  };
  /** A head's amount on a release (adaptability.md §4.3); `tds` and `tcs` are ECOM_TDS and GST_TCS. */
  const WithholdingDto = z.object({
    head: z.string(),
    base: MoneyWire,
    /** The rate applied; null on a release priced before heads. */
    rateBps: z.number().int().nullable(),
    amount: MoneyWire,
    cgst: MoneyWire.nullable(),
    sgst: MoneyWire.nullable(),
    igst: MoneyWire.nullable(),
    exemptReason: z.string().nullable(),
  });
  const withholdingOut = (w: Withholding): z.infer<typeof WithholdingDto> => ({
    head: w.head,
    base: money(w.basePaise),
    rateBps: w.rateBps === undefined ? null : Number(w.rateBps),
    amount: money(w.amountPaise),
    cgst: w.cgstPaise === undefined ? null : money(w.cgstPaise),
    sgst: w.sgstPaise === undefined ? null : money(w.sgstPaise),
    igst: w.igstPaise === undefined ? null : money(w.igstPaise),
    exemptReason: w.exemptReason ?? null,
  });
  app.get(
    '/v1/parties/:partyRef/statement',
    {
      config: { auth: { permission: 'payments:payee:read', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'getPayeeStatement',
        tags: ['releases'],
        params: z.object({ partyRef: Id }),
        querystring: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }),
        response: {
          200: z.object({
            partyRef: z.string(),
            month: z.string(),
            releases: z.array(
              z.object({
                holdId: z.string(),
                purpose: z.string(),
                purposeRef: z.string(),
                releasedAt: z.iso.datetime(),
                /** A part release's number on its hold (money-edges.md M1); null for the rest. */
                part: z.number().int().nullable(),
                ...StatementMoney,
                supplyTaxable: MoneyWire,
                tcsCgst: MoneyWire,
                tcsSgst: MoneyWire,
                tcsIgst: MoneyWire,
                tdsExemptReason: z.string().nullable(),
                /** The platform's fee from the same hold (a seller order's freight), with its GST. */
                platformFee: MoneyWire,
                platformFeeGst: MoneyWire,
                platformFeeDescription: z.string().nullable(),
                withholdings: z.array(WithholdingDto),
                /** The supply's levies besides GST by code (R3-16); absent without one. */
                levies: z.array(LevyDto).optional(),
              }),
            ),
            payouts: z.array(
              z.object({
                id: z.string(),
                holdId: z.string(),
                amount: MoneyWire,
                status: z.enum(['pending', 'instructed', 'settled', 'failed']),
                transferRef: z.string().nullable(),
                /** The bank's reference (UTR) of the credit, where reported (M3). */
                utr: z.string().nullable(),
                createdAt: z.iso.datetime(),
                settledAt: z.iso.datetime().nullable(),
              }),
            ),
            /** M2: refunds the payee owed back, taken from the month's payouts. */
            setOffs: z.array(
              z.object({
                setOffId: z.string(),
                holdId: z.string(),
                recoveredFromHoldId: z.string(),
                reason: z.string(),
                amount: MoneyWire,
                recoveredAt: z.iso.datetime(),
              }),
            ),
            totals: z.object({
              ...StatementMoney,
              /** The platform's fees with their GST, released beside the payee's money. */
              platformFee: MoneyWire,
              /** The month's amount by withholding head. */
              withholdings: z.array(z.object({ head: z.string(), amount: MoneyWire })),
              /** The month's levies besides GST by code (R3-16); absent without one. */
              levies: z.array(LevyDto).optional(),
              paidOut: MoneyWire,
              inTransit: MoneyWire,
              failed: MoneyWire,
              /** M2: what the month's payouts gave up to refunds owed back. */
              setOff: MoneyWire,
            }),
          }),
        },
      },
    },
    async (request) => {
      const s = await services.statements.statement(request.params.partyRef, request.query.month);
      return {
        partyRef: s.partyRef,
        month: s.month,
        releases: s.releases.map((r) => ({
          holdId: r.holdId,
          purpose: r.purpose,
          purposeRef: r.purposeRef,
          releasedAt: r.releasedAt.toISOString(),
          part: r.part,
          gross: money(r.grossPaise),
          commission: money(r.commissionPaise),
          commissionGst: money(r.commissionGstPaise),
          tds: money(r.tdsPaise),
          tcs: money(r.tcsPaise),
          net: money(r.netPaise),
          supplyTaxable: money(r.supplyTaxablePaise),
          tcsCgst: money(r.tcsCgstPaise),
          tcsSgst: money(r.tcsSgstPaise),
          tcsIgst: money(r.tcsIgstPaise),
          tdsExemptReason: r.tdsExemptReason,
          platformFee: money(r.platformFeePaise),
          platformFeeGst: money(r.platformFeeGstPaise),
          platformFeeDescription: r.platformFeeDescription,
          withholdings: r.withholdings.map(withholdingOut),
          ...leviesPart(r.levies),
        })),
        payouts: s.payouts.map((p) => ({
          id: p.id,
          holdId: p.holdId,
          amount: money(p.amountPaise),
          status: p.status,
          transferRef: p.transferRef,
          utr: p.utr,
          createdAt: p.createdAt.toISOString(),
          settledAt: p.settledAt?.toISOString() ?? null,
        })),
        setOffs: s.setOffs.map((o) => ({
          setOffId: o.setOffId,
          holdId: o.holdId,
          recoveredFromHoldId: o.recoveredFromHoldId,
          reason: o.reason,
          amount: money(o.amountPaise),
          recoveredAt: o.recoveredAt.toISOString(),
        })),
        totals: {
          gross: money(s.totals.grossPaise),
          commission: money(s.totals.commissionPaise),
          commissionGst: money(s.totals.commissionGstPaise),
          tds: money(s.totals.tdsPaise),
          tcs: money(s.totals.tcsPaise),
          platformFee: money(s.totals.platformFeePaise),
          withholdings: s.totals.withholdings.map((w) => ({
            head: w.head,
            amount: money(w.amountPaise),
          })),
          ...leviesPart(s.totals.levies),
          net: money(s.totals.netPaise),
          paidOut: money(s.totals.paidOutPaise),
          inTransit: money(s.totals.inTransitPaise),
          failed: money(s.totals.failedPaise),
          setOff: money(s.totals.setOffPaise),
        },
      };
    },
  );

  const GstMoney = { taxable: MoneyWire, cgst: MoneyWire, sgst: MoneyWire, igst: MoneyWire };
  // A seller's GST month (seller-hub.md §9 Q9): its GSTR-1 inputs and the TCS collected from it.
  app.get(
    '/v1/parties/:partyRef/gst-report',
    {
      config: { auth: { permission: 'payments:payee:read', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'getPayeeGstReport',
        tags: ['tax'],
        params: z.object({ partyRef: Id }),
        querystring: z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
        response: {
          200: z.object({
            partyRef: z.string(),
            month: z.string(),
            gstins: z.array(z.string()),
            documents: z.array(
              z.object({
                id: z.string(),
                number: z.string(),
                /** FG-05: a debit note adds to the month, as a credit note takes off it. */
                kind: z.enum(['supply', 'credit_note', 'debit_note']),
                issuedAt: z.iso.datetime(),
                issuerGstin: z.string(),
                /** A business buyer's GSTIN (B2B); null for a consumer (B2C). */
                recipientGstin: z.string().nullable(),
                placeOfSupply: z.string(),
                /** A credit or debit note's invoice (the name is kept for compatibility). */
                creditsNumber: z.string().nullable(),
                ...GstMoney,
                /** Its levies besides GST by code, each in its column (R3-16); absent without. */
                levies: z.array(LevyDto).optional(),
                total: MoneyWire,
                lines: z.array(
                  z.object({
                    lineNo: z.number().int(),
                    description: z.string(),
                    hsnCode: z.string(),
                    quantity: z.string(),
                    unit: z.string(),
                    gstRateBps: z.number().int(),
                    ...GstMoney,
                    levies: z.array(LevyDto).optional(),
                    total: MoneyWire,
                  }),
                ),
              }),
            ),
            hsnSummary: z.array(
              z.object({
                hsnCode: z.string(),
                unit: z.string(),
                gstRateBps: z.number().int(),
                /** Net of credit notes, a decimal string. */
                quantity: z.string(),
                ...GstMoney,
                /** Levies besides GST by return column, net (R3-16); absent without. */
                levies: z.array(ColumnDto).optional(),
              }),
            ),
            tcs: z.array(
              z.object({
                holdId: z.string(),
                gstin: z.string(),
                releasedAt: z.iso.datetime(),
                taxable: MoneyWire,
                tcsCgst: MoneyWire,
                tcsSgst: MoneyWire,
                tcsIgst: MoneyWire,
                /** The released supply's levies besides GST (R3-16); absent without one. */
                levies: z.array(LevyDto).optional(),
              }),
            ),
            commissionInvoices: z.array(
              z.object({
                id: z.string(),
                number: z.string(),
                issuedAt: z.iso.datetime(),
                ...GstMoney,
                total: MoneyWire,
              }),
            ),
            totals: z.object({
              taxable: MoneyWire,
              tax: MoneyWire,
              tcs: MoneyWire,
              commissionGst: MoneyWire,
              /** Levies besides GST by return column, net of credit notes (R3-16). */
              levies: z.array(ColumnDto).optional(),
            }),
          }),
        },
      },
    },
    async (request) => {
      const r = await services.payeeGst.report(request.params.partyRef, request.query.month);
      const gst = (x: {
        taxablePaise: bigint;
        cgstPaise: bigint;
        sgstPaise: bigint;
        igstPaise: bigint;
      }) => ({
        taxable: money(x.taxablePaise),
        cgst: money(x.cgstPaise),
        sgst: money(x.sgstPaise),
        igst: money(x.igstPaise),
      });
      return {
        partyRef: r.partyRef,
        month: r.month,
        gstins: r.gstins,
        documents: r.documents.map((d) => ({
          id: d.id,
          number: d.number,
          kind: d.kind,
          issuedAt: d.issuedAt.toISOString(),
          issuerGstin: d.issuerGstin,
          recipientGstin: d.recipientGstin,
          placeOfSupply: d.placeOfSupply,
          creditsNumber: d.creditsNumber,
          ...gst(d),
          ...leviesPart(d.levies),
          total: money(d.totalPaise),
          lines: d.lines.map((l) => ({
            lineNo: l.lineNo,
            description: l.description,
            hsnCode: l.hsnCode,
            quantity: l.quantity,
            unit: l.unit,
            gstRateBps: l.gstRateBps,
            ...gst(l),
            ...leviesPart(l.levies),
            total: money(l.totalPaise),
          })),
        })),
        hsnSummary: r.hsnSummary.map((h) => ({
          hsnCode: h.hsnCode,
          unit: h.unit,
          gstRateBps: h.gstRateBps,
          quantity: h.quantity,
          ...gst(h),
          ...columnsPart(h.levies),
        })),
        tcs: r.tcs.map((t) => ({
          holdId: t.holdId,
          gstin: t.gstin,
          releasedAt: t.releasedAt.toISOString(),
          taxable: money(t.taxablePaise),
          tcsCgst: money(t.tcsCgstPaise),
          tcsSgst: money(t.tcsSgstPaise),
          tcsIgst: money(t.tcsIgstPaise),
          ...leviesPart(t.levies),
        })),
        commissionInvoices: r.commissionInvoices.map((i) => ({
          id: i.id,
          number: i.number,
          issuedAt: i.issuedAt.toISOString(),
          ...gst(i),
          total: money(i.totalPaise),
        })),
        totals: {
          taxable: money(r.totals.taxablePaise),
          tax: money(r.totals.taxPaise),
          tcs: money(r.totals.tcsPaise),
          commissionGst: money(r.totals.commissionGstPaise),
          ...columnsPart(r.totals.levies),
        },
      };
    },
  );

  app.get(
    '/v1/payment-links/:linkId',
    {
      config: { auth: { permission: 'payments:link:create', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'getPaymentLink',
        tags: ['payment-links'],
        params: z.object({ linkId: Id }),
        response: { 200: LinkDto },
      },
    },
    async (request) => linkOut(await services.links.get(request.params.linkId)),
  );
}
