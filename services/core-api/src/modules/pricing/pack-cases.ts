// A rule pack's golden cases on Pricing's engines (docs/design/configuration.md §5, §10 S5): GST on
// a goods line and on the platform's fees, TDS and TCS on a settlement, the e-way bill threshold by
// state and a code in the GST state list (adaptability.md §4.1), each computed with the pack's
// accepted rows laid over the register. Rule packs v2 (§4.5) add a line's levies from the rates
// per HSN (`levyLine`), each withholding head of a release (`withholding`) and the IRP's payload
// for a fixed invoice, built by the builder Payments registers with (`einvoicePayload`). Amounts
// are paise strings, as on the wire. Pure.
import { createHash } from 'node:crypto';
import {
  EInvoiceDataError,
  payloadFor,
  type EInvoiceDocument,
} from '@platform/contracts/einvoice-payload';
import { z } from 'zod';
import {
  caseInstant,
  FEE_SAC,
  type ActiveRow,
  type CaseRunner,
  type RowsReader,
  type SettingsReader,
} from '../settings';
import { pct, priceGoodsLine, releaseBreakdown, toWire } from './compute';
import {
  EINVOICE_APPLICABLE_FROM,
  EINVOICE_DOCUMENT_KINDS,
  EINVOICE_SCHEMA_VERSION,
} from './einvoice-settings';
import {
  ewayThresholdAt,
  feeGstBpsAt,
  GST_ALLOWED_RATES,
  headCitation,
  taxParamsAt,
} from './settings';
import { ewayBillRequired } from './eway';
import { gstStates, PLACE_KINDS } from './gst-states';
import { appliesToSupply, GST_LEVY, LEVY_COMPUTATIONS, type LevyCharge } from './levies';
import { codeChain, rateFor, type LevyRate } from './levy-rates';
import { leviesAt } from './levy-settings';
import { GST_RATE_KEY, gstRateScope, LEVY_RATE_KEY, tableScope } from './pack-families';
import { HEAD_REGIME, HEAD_RETURN } from './withholding';

const Paise = z
  .string()
  .regex(/^\d{1,15}$/)
  .transform(BigInt);
const At = z.string().min(1);

/**
 * A line's rate comes from the register for a code that has its rate there (the platform's fee
 * SAC: `tax.gst.fees_rate_bps`), so the case checks the pack's own row; for an HSN or SAC whose
 * rate lives in Pricing's rate table the case states the rate, and checks it against the rates
 * in force (`allowed`) and the split.
 */
const GstLine = z
  .object({
    at: At,
    unitPaise: Paise,
    quantity: z.number().int().min(1).max(100_000),
    code: z
      .string()
      .regex(/^[0-9]{4,8}$/)
      .optional(),
    gstRateBps: z.number().int().min(0).max(10_000).optional(),
    tierDiscountBps: z.number().int().min(0).max(10_000).default(0),
    interstate: z.boolean().default(false),
  })
  .refine((c) => (c.code === undefined) !== (c.gstRateBps === undefined), {
    message: 'give either code or gstRateBps',
  });

const FeeGst = z.object({ at: At, feePaise: Paise });

const Settlement = z.object({
  at: At,
  taxablePaise: Paise,
  /** The supplier's GST on it (registered); a registered supplier collects TCS. */
  supplyGstPaise: Paise.default(0n),
  registered: z.boolean().default(true),
  hasPan: z.boolean().default(true),
  individualOrHuf: z.boolean().default(false),
  grossThisYearPaise: Paise.default(0n),
  interstate: z.boolean().default(false),
});

const Eway = z.object({
  at: At,
  valuePaise: Paise,
  /** A state's two letters or GST code; null when unknown. */
  origin: z.string().max(10).nullable().default(null),
  destination: z.string().max(10).nullable().default(null),
});

/** A state by its GST code or an address's letters, in the list in force at `at`. */
const GstStateCase = z.object({ at: At, code: z.string().trim().min(1).max(10) });

const parse = <T extends z.ZodType>(schema: T, input: Record<string, unknown>): z.output<T> => {
  const parsed = schema.safeParse(input);
  if (!parsed.success)
    throw new Error(
      `input ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  return parsed.data;
};

const wire = (value: unknown) => toWire(value) as Record<string, unknown>;

function gstLine(reader: SettingsReader, input: Record<string, unknown>) {
  const c = parse(GstLine, input);
  const at = caseInstant(c.at);
  let rate = c.gstRateBps;
  if (c.code !== undefined) {
    if (c.code !== reader.at(FEE_SAC, at)) {
      throw new Error(
        `input.code ${c.code} has no rate on the register; state its gstRateBps (Pricing's rate table holds it)`,
      );
    }
    rate = Number(feeGstBpsAt(reader, at));
  }
  const line = priceGoodsLine({
    unitPaise: c.unitPaise,
    quantity: c.quantity,
    gstRateBps: BigInt(rate!),
    tierDiscountBps: BigInt(c.tierDiscountBps),
    interstate: c.interstate,
  });
  return {
    rateBps: rate,
    allowed: reader.at(GST_ALLOWED_RATES, at).includes(rate!),
    ...wire(line),
  };
}

function feeGst(reader: SettingsReader, input: Record<string, unknown>) {
  const c = parse(FeeGst, input);
  return wire({ gstPaise: pct(c.feePaise, feeGstBpsAt(reader, caseInstant(c.at))) });
}

function settlement(reader: SettingsReader, input: Record<string, unknown>) {
  const c = parse(Settlement, input);
  const { breakdown } = releaseBreakdown({
    payeeRef: 'org_golden_case',
    payeeKind: 'seller',
    gstClassification: c.registered ? 'registered' : 'unregistered',
    taxablePaise: c.taxablePaise,
    supplyGstPaise: c.supplyGstPaise,
    commissionBps: 0n,
    interstate: c.interstate,
    tax: taxParamsAt(reader, caseInstant(c.at)),
    payee: {
      hasPan: c.hasPan,
      individualOrHuf: c.individualOrHuf,
      grossThisYearPaise: c.grossThisYearPaise,
    },
  });
  const tcs = breakdown.tcsCgstPaise + breakdown.tcsSgstPaise + breakdown.tcsIgstPaise;
  return wire({
    tdsPaise: breakdown.tdsPaise,
    exempt: breakdown.tdsExemptReason !== undefined,
    tcsPaise: tcs,
    tcsCgstPaise: breakdown.tcsCgstPaise,
    tcsSgstPaise: breakdown.tcsSgstPaise,
    tcsIgstPaise: breakdown.tcsIgstPaise,
    // Each head in force by its code (adaptability.md §4.3): a new head's case checks it here.
    withholdings: Object.fromEntries(
      (breakdown.withholdings ?? []).map((w) => [w.head, w.amountPaise]),
    ),
  });
}

function eway(reader: SettingsReader, input: Record<string, unknown>) {
  const c = parse(Eway, input);
  const threshold = ewayThresholdAt(reader, caseInstant(c.at), c.origin, c.destination);
  return wire({ thresholdPaise: threshold, required: ewayBillRequired(c.valuePaise, threshold) });
}

function gstState(reader: SettingsReader, input: Record<string, unknown>) {
  const c = parse(GstStateCase, input);
  const states = gstStates(reader, caseInstant(c.at));
  return {
    gstCode: states.gstCode(c.code) ?? null,
    name: states.name(c.code) ?? null,
    /** A new address, city or authorisation may name it. */
    inUse: states.inUse(c.code, PLACE_KINDS),
    retired: states.isRetired(c.code),
  };
}

/**
 * §4.5: a goods (or services) line of an HSN or SAC: its GST rate from `tax_rates` (the most
 * specific code with a row, 8 → 6 → 4), its levies besides GST from `tax_levy_rates` for each
 * levy in force, both with the pack's rows laid over them. `gstRateBps` states the rate only for
 * a code the table has none for.
 */
const LevyLineCase = z.object({
  at: At,
  hsn: z.string().regex(/^[0-9]{4,8}$/),
  supply: z.enum(['goods', 'services']).default('goods'),
  uqc: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  quantity: z.number().int().min(1).max(100_000),
  unitPaise: Paise,
  interstate: z.boolean().default(false),
  gstRateBps: z.number().int().min(0).max(10_000).optional(),
});

/** The newest of rows in force at `at`. */
const inForce = (rows: readonly ActiveRow[], at: Date) =>
  rows
    .filter((r) => r.validFrom.getTime() <= at.getTime())
    .sort((a, b) => b.validFrom.getTime() - a.validFrom.getTime());

/** `tax_levy_rates` rows (as a pack's register rows) in the shape Pricing looks a rate up in. */
const levyRatesOf = (rows: readonly ActiveRow[]): LevyRate[] =>
  rows.map((r) => {
    const scope = tableScope(r.scope);
    const value = r.value as { rateBps: number; specificPaise: number | null };
    return {
      id: r.id,
      levyCode: scope.levy ?? '',
      code: scope.code,
      rateBps: value.rateBps,
      specificPaise: value.specificPaise === null ? null : BigInt(value.specificPaise),
      uqc: scope.uqc,
      effectiveFrom: r.validFrom,
      citation: '',
      createdBy: '',
      createdAt: r.validFrom,
    };
  });

function levyLine(
  reader: SettingsReader,
  input: Record<string, unknown>,
  rows: RowsReader = () => [],
) {
  const c = parse(LevyLineCase, input);
  const at = caseInstant(c.at);
  const codes = codeChain(c.hsn);
  const gstRows = inForce(rows(GST_RATE_KEY), at);
  const tableRate = codes
    .map((code) => gstRows.find((r) => r.scope === gstRateScope(code)))
    .find((r) => r !== undefined)?.value as { rateBps: number } | undefined;
  if (!tableRate && c.gstRateBps === undefined) {
    throw new Error(`${c.hsn} has no GST rate in Pricing's table or the pack; state gstRateBps`);
  }
  if (tableRate && c.gstRateBps !== undefined && tableRate.rateBps !== c.gstRateBps) {
    throw new Error(
      `input.gstRateBps ${c.gstRateBps} differs from the table's ${tableRate.rateBps}`,
    );
  }
  const rate = tableRate?.rateBps ?? c.gstRateBps!;
  const { levies, rowId } = leviesAt(reader, at);
  const rates = levyRatesOf(inForce(rows(LEVY_RATE_KEY), at));
  const charges: LevyCharge[] = [];
  for (const levy of levies.filter((l) => l.code !== GST_LEVY && appliesToSupply(l, c.supply))) {
    const row = rateFor(levy, rates, codes, c.uqc ?? null);
    if (row === undefined) continue;
    if (row === null) throw new Error(`${levy.code} has no rate for ${c.hsn} in this unit`);
    charges.push({
      code: levy.code,
      computation: levy.computation,
      base: levy.base,
      rateBps: BigInt(row.rateBps),
      specificPaise: row.specificPaise,
      uqc: row.uqc,
      rateId: row.id,
      settingRowId: rowId,
      label: levy.invoiceLabel,
      returnColumn: levy.returnColumn,
    });
  }
  const line = priceGoodsLine({
    unitPaise: c.unitPaise,
    quantity: c.quantity,
    gstRateBps: BigInt(rate),
    interstate: c.interstate,
    levies: charges,
    uqc: c.uqc,
  });
  return wire({
    gstRateBps: rate,
    allowed: reader.at(GST_ALLOWED_RATES, at).includes(rate),
    taxablePaise: line.taxablePaise,
    cgstPaise: line.cgstPaise,
    sgstPaise: line.sgstPaise,
    igstPaise: line.igstPaise,
    /** Each levy besides GST by its code; {} with GST alone. */
    levies: Object.fromEntries((line.levies ?? []).map((l) => [l.code, l.amountPaise])),
    levyPaise: line.levyPaise ?? 0n,
    totalPaise: line.totalPaise,
  });
}

/** §4.5: each head in force on a release, with what statements cite for it. */
const WithholdingCase = Settlement.extend({
  payeeKind: z.enum(['seller', 'vendor']).default('seller'),
});

function withholding(reader: SettingsReader, input: Record<string, unknown>) {
  const c = parse(WithholdingCase, input);
  const at = caseInstant(c.at);
  const tax = taxParamsAt(reader, at);
  const { breakdown } = releaseBreakdown({
    payeeRef: 'org_golden_case',
    payeeKind: c.payeeKind,
    gstClassification: c.registered ? 'registered' : 'unregistered',
    taxablePaise: c.taxablePaise,
    supplyGstPaise: c.supplyGstPaise,
    commissionBps: 0n,
    interstate: c.interstate,
    tax,
    payee: {
      hasPan: c.hasPan,
      individualOrHuf: c.individualOrHuf,
      grossThisYearPaise: c.grossThisYearPaise,
    },
  });
  const heads = Object.fromEntries(
    (tax.heads ?? []).map((h) => [
      h.code,
      {
        ...headCitation(reader, h.code, at),
        regime: reader.at(HEAD_REGIME, at, `head:${h.code}`),
        returnForm: reader.at(HEAD_RETURN, at, `head:${h.code}`),
      },
    ]),
  );
  return wire({
    withholdings: Object.fromEntries(
      (breakdown.withholdings ?? []).map((w) => [w.head, w.amountPaise]),
    ),
    /** The heads exempt on this release, with why. */
    exempt: Object.fromEntries(
      (breakdown.withholdings ?? [])
        .filter((w) => w.exemptReason !== undefined)
        .map((w) => [w.head, w.exemptReason]),
    ),
    heads,
  });
}

/**
 * §4.5: an invoice in the platform's terms (`EInvoiceDocument`, paise as strings, instants with
 * their offset) and the IRP payload the version in force at the case's date builds for it. The
 * result is the payload's own sections (`TranDtls`, `ItemList`, `ValDtls` …), so a case expects
 * the fragment it checks, and its SHA-256; with whether e-invoicing applies in `state` and the
 * kinds e-invoiced then.
 */
const IrpParty = z
  .object({
    gstin: z.string().max(15),
    legalName: z.string().max(200),
    addr1: z.string().max(200),
    addr2: z.string().max(200).optional(),
    location: z.string().max(100),
    pincode: z.string().max(6),
    stateCode: z.string().regex(/^[0-9]{2}$/),
  })
  .strict();
const IrpLevy = z
  .object({
    code: z.string().max(40),
    returnColumn: z.string().max(40),
    computation: z.enum(LEVY_COMPUTATIONS),
    rateBps: z.number().int().min(0).max(1_000_000),
    amountPaise: Paise,
    basePaise: Paise.nullable().default(null),
  })
  .strict();
const IrpItem = z
  .object({
    description: z.string().max(300),
    hsn: z.string().max(8),
    isService: z.boolean(),
    quantity: z.string().max(12).nullable(),
    unit: z.string().max(8).nullable(),
    discountPaise: Paise.default(0n),
    taxablePaise: Paise,
    gstRateBps: z.number().int().min(0).max(10_000),
    cgstPaise: Paise.default(0n),
    sgstPaise: Paise.default(0n),
    igstPaise: Paise.default(0n),
    levies: z.array(IrpLevy).max(10).default([]),
  })
  .strict();
const Moment = z.iso.datetime({ offset: true });
const EInvoiceCase = z.object({
  at: At,
  state: z
    .string()
    .regex(/^[0-9]{2}$/)
    .optional(),
  document: z
    .object({
      supplyType: z.enum(['B2B', 'SEZWP', 'SEZWOP', 'EXPWP', 'EXPWOP', 'DEXP']).default('B2B'),
      reverseCharge: z.boolean().default(false),
      docType: z.enum(['INV', 'CRN', 'DBN']).default('INV'),
      number: z.string().max(16),
      issuedAt: Moment,
      seller: IrpParty,
      buyer: IrpParty,
      placeOfSupply: z.string().regex(/^[0-9]{2}$/),
      items: z.array(IrpItem).min(1).max(50),
      totalPaise: Paise,
      preceding: z
        .object({ number: z.string().max(16), issuedAt: Moment })
        .strict()
        .optional(),
    })
    .strict(),
});

function einvoicePayload(reader: SettingsReader, input: Record<string, unknown>) {
  const c = parse(EInvoiceCase, input);
  const at = caseInstant(c.at);
  const { preceding, issuedAt, ...rest } = c.document;
  const document: EInvoiceDocument = {
    ...rest,
    issuedAt: new Date(issuedAt),
    ...(preceding ? { preceding: { ...preceding, issuedAt: new Date(preceding.issuedAt) } } : {}),
  };
  let payload: ReturnType<typeof payloadFor>;
  try {
    payload = payloadFor(reader.at(EINVOICE_SCHEMA_VERSION, at), document);
  } catch (error) {
    if (error instanceof EInvoiceDataError)
      throw new Error(`${error.code}: ${error.message}`, { cause: error });
    throw error;
  }
  return {
    ...payload,
    sha256: createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex'),
    applicableFrom: reader.at(
      EINVOICE_APPLICABLE_FROM,
      at,
      c.state ? `state:${c.state}` : undefined,
    ),
    documentKinds: reader.at(EINVOICE_DOCUMENT_KINDS, at),
  };
}

const CHECKS: Record<
  string,
  (
    reader: SettingsReader,
    input: Record<string, unknown>,
    rows?: RowsReader,
  ) => Record<string, unknown>
> = {
  gstLine,
  feeGst,
  settlement,
  eway,
  gstState,
  levyLine,
  withholding,
  einvoicePayload,
};

/** Pricing's checks for a pack's golden cases; undefined for a check it does not know. */
export const taxCases: CaseRunner = (reader, check, input, rows) =>
  Object.hasOwn(CHECKS, check) ? CHECKS[check]!(reader, input, rows) : undefined;
