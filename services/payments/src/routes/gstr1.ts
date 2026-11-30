// The platform's GSTR-1 input (docs/design/gst-documents.md §5): Finance staff only, like the
// other returns (they name recipients' and suppliers' GSTINs). Read only.
import type { ZodApp } from '@platform/http';
import { MoneyWire } from '@platform/kernel';
import { z } from 'zod';
import type { Gstr1Registration, Gstr1Report } from '../invoices/gstr1';
import type { Amounts } from '../invoices/gstr1-rules';
import type { PaymentServices } from '../services';

const TAX = { auth: { permission: 'payments:tax:read', kinds: ['staff'] } } as const;
const Gstin = z.string().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/);
const money = (paise: bigint) => ({ amountPaise: paise.toString(), currency: 'INR' as const });

const AmountsDto = {
  taxable: MoneyWire,
  igst: MoneyWire,
  cgst: MoneyWire,
  sgst: MoneyWire,
  /** Levies besides GST, in the return's cess column (CA to confirm). */
  cess: MoneyWire,
  /** Taxable value, taxes and cess. */
  value: MoneyWire,
};
const amountsOut = (a: Amounts) => ({
  taxable: money(a.taxablePaise),
  igst: money(a.igstPaise),
  cgst: money(a.cgstPaise),
  sgst: money(a.sgstPaise),
  cess: money(a.cessPaise),
  value: money(a.valuePaise),
});

const Day = z.string().describe('An IST day, YYYY-MM-DD');
const Rate = z.number().int().describe('The GST rate in basis points, derived from the document');
const ReverseCharge = z.enum(['N', 'Y']).describe('Whether tax is payable on reverse charge');
const NoteType = z.enum(['C', 'D']).describe('C: credit note; D: debit note');

const NoteDto = z.object({
  recipientGstin: z.string().nullable(),
  noteType: NoteType,
  number: z.string(),
  issuedOn: Day,
  originalNumber: z.string().nullable(),
  originalIssuedOn: Day.nullable(),
  placeOfSupply: z.string(),
  reverseCharge: ReverseCharge,
  rateBps: Rate,
  ...AmountsDto,
});

const RegistrationDto = z.object({
  gstin: z.string(),
  stateCode: z.string(),
  /** Table 4A: invoices to registered recipients. */
  b2b: z.array(
    z.object({
      recipientGstin: z.string(),
      number: z.string(),
      issuedOn: Day,
      placeOfSupply: z.string(),
      reverseCharge: ReverseCharge,
      rateBps: Rate,
      kind: z.string().describe('The invoice kind (commission, platform_fee, ...)'),
      ...AmountsDto,
    }),
  ),
  /** Table 5: inter-state invoices to unregistered recipients above the threshold. */
  b2cl: z.array(
    z.object({
      number: z.string(),
      issuedOn: Day,
      placeOfSupply: z.string(),
      rateBps: Rate,
      ...AmountsDto,
    }),
  ),
  /** Table 7: other B2C supplies by place of supply and rate, notes netted. */
  b2cs: z.array(
    z.object({
      supplyType: z.enum(['intra', 'inter']).describe('Intra- or inter-state'),
      placeOfSupply: z.string(),
      rateBps: Rate,
      ...AmountsDto,
    }),
  ),
  /** Table 9B: credit and debit notes, to registered (cdnr) and against B2CL (cdnur). */
  cdnr: z.array(NoteDto),
  cdnur: z.array(NoteDto),
  /** Table 12: by HSN or SAC and rate, B2B and B2C apart. */
  hsn: z.array(
    z.object({
      section: z.enum(['b2b', 'b2c']).describe('Supplies to registered or unregistered'),
      code: z.string(),
      rateBps: Rate,
      documents: z.number().int(),
      ...AmountsDto,
    }),
  ),
  /** Table 13: the documents issued in each series. */
  docs: z.array(
    z.object({
      nature: z
        .enum(['invoices', 'credit_notes', 'debit_notes'])
        .describe('The nature of the documents'),
      series: z.string(),
      from: z.string(),
      to: z.string(),
      total: z.number().int(),
      cancelled: z.number().int(),
      net: z.number().int(),
    }),
  ),
  totals: z.object({ documents: z.number().int(), ...AmountsDto }),
});

const Gstr1Dto = z.object({
  month: z.string(),
  /** The registration asked for; null for every registration. */
  gstin: z.string().nullable(),
  b2clThreshold: MoneyWire,
  registrations: z.array(RegistrationDto),
  /** Table 14: supplies made through the platform, by supplier GSTIN, notes netted. */
  table14: z.array(
    z.object({
      supplierGstin: z.string(),
      stateCode: z.string(),
      documents: z.number().int(),
      ...AmountsDto,
    }),
  ),
  /** Table 15: s.9(5) supplies the platform pays tax on. */
  table15: z.array(
    z.object({
      section: z.enum(['b2b', 'b2c']).describe('To a registered recipient, or summed B2C'),
      /** The supplier's GSTIN; null for an unregistered one (every s.9(5) supplier today). */
      supplierGstin: z.string().nullable(),
      recipientGstin: z.string().nullable(),
      number: z.string().nullable(),
      issuedOn: Day.nullable(),
      placeOfSupply: z.string(),
      rateBps: Rate,
      ...AmountsDto,
    }),
  ),
  /** The platform's documents still waiting for an IRN (or refused): in no table yet. */
  awaitingIrn: z.number().int(),
});

const registrationOut = (r: Gstr1Registration): z.infer<typeof RegistrationDto> => ({
  gstin: r.gstin,
  stateCode: r.stateCode,
  b2b: r.b2b.map((row) => ({
    recipientGstin: row.recipientGstin,
    number: row.number,
    issuedOn: row.issuedOn,
    placeOfSupply: row.placeOfSupply,
    // None of the platform's own supplies is under reverse charge (s.9(3), 9(4)).
    reverseCharge: 'N' as const,
    rateBps: row.rateBps,
    kind: row.kind,
    ...amountsOut(row),
  })),
  b2cl: r.b2cl.map((row) => ({
    number: row.number,
    issuedOn: row.issuedOn,
    placeOfSupply: row.placeOfSupply,
    rateBps: row.rateBps,
    ...amountsOut(row),
  })),
  b2cs: r.b2cs.map((row) => ({
    supplyType: row.supplyType,
    placeOfSupply: row.placeOfSupply,
    rateBps: row.rateBps,
    ...amountsOut(row),
  })),
  cdnr: r.cdnr.map(noteOut),
  cdnur: r.cdnur.map(noteOut),
  hsn: r.hsn.map((row) => ({
    section: row.section,
    code: row.code,
    rateBps: row.rateBps,
    documents: row.documents,
    ...amountsOut(row),
  })),
  docs: r.docs,
  totals: { documents: r.totals.documents, ...amountsOut(r.totals) },
});

function noteOut(row: Gstr1Registration['cdnr'][number]): z.infer<typeof NoteDto> {
  return {
    recipientGstin: row.recipientGstin,
    noteType: row.noteType,
    number: row.number,
    issuedOn: row.issuedOn,
    originalNumber: row.originalNumber,
    originalIssuedOn: row.originalIssuedOn,
    placeOfSupply: row.placeOfSupply,
    reverseCharge: 'N',
    rateBps: row.rateBps,
    ...amountsOut(row),
  };
}

const reportOut = (r: Gstr1Report): z.infer<typeof Gstr1Dto> => ({
  month: r.month,
  gstin: r.gstin,
  b2clThreshold: money(r.b2clThresholdPaise),
  registrations: r.registrations.map(registrationOut),
  table14: r.table14.map((row) => ({
    supplierGstin: row.supplierGstin,
    stateCode: row.stateCode,
    documents: row.documents,
    ...amountsOut(row),
  })),
  table15: r.table15.map((row) => ({
    section: row.section,
    supplierGstin: row.supplierGstin,
    recipientGstin: row.recipientGstin,
    number: row.number,
    issuedOn: row.issuedOn,
    placeOfSupply: row.placeOfSupply,
    rateBps: row.rateBps,
    ...amountsOut(row),
  })),
  awaitingIrn: r.awaitingIrn,
});

export function registerGstr1Routes(app: ZodApp, services: PaymentServices): void {
  app.get(
    '/v1/tax/gstr1',
    {
      config: TAX,
      schema: {
        operationId: 'getGstr1Input',
        tags: ['tax'],
        querystring: z.object({
          month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
          /** One of the platform's registrations; every one without. */
          gstin: Gstin.optional(),
        }),
        response: { 200: Gstr1Dto },
      },
    },
    async (request) =>
      reportOut(await services.gstr1.report(request.query.month, request.query.gstin)),
  );
}
