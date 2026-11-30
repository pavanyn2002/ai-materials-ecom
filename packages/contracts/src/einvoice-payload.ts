// The IRP's payload, built per schema version (docs/design/adaptability.md §4.4, §4.6): a new IRP
// schema is a release that adds a builder here, and a `tax.einvoice.schema_version` row that dates
// it. `EInvoiceDocument` is the document in the platform's terms; each builder turns it into the
// IRP's JSON. Pure: no clock, no database; the same document always builds the same payload.
//
// Shared (R3-19, §4.5): Payments builds what it registers with it (`einvoice/payload.ts` re-exports
// this module), and core-api's rule packs check their `einvoicePayload` golden cases with the very
// same builder, so a pack's expectation and the IRP's payload never come from two copies.

/** How a levy was computed: core-api's `pricing/levies.ts` and Payments' `invoices/levies.ts`. */
export type LevyComputation =
  'ad_valorem' | 'specific' | 'ad_valorem_plus_specific' | 'ad_valorem_or_specific_higher';

export const SCHEMA_VERSIONS = ['1.1'] as const;
export type SchemaVersion = (typeof SCHEMA_VERSIONS)[number];
export const isSchemaVersion = (value: string): value is SchemaVersion =>
  (SCHEMA_VERSIONS as readonly string[]).includes(value);

/** INV-01's supply types: B2B, to an SEZ with or without IGST, exports, deemed exports. */
export type SupplyType = 'B2B' | 'SEZWP' | 'SEZWOP' | 'EXPWP' | 'EXPWOP' | 'DEXP';
/** Invoice, credit note, debit note. */
export type DocType = 'INV' | 'CRN' | 'DBN';

/**
 * The document's data cannot make a payload the IRP would take (a missing PIN code, a levy the
 * schema has no column for): the document waits on Finance's queue with this code, unsent.
 */
export class EInvoiceDataError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly field?: string | undefined,
  ) {
    super(message);
    this.name = 'EInvoiceDataError';
  }
}

/** A supplier or recipient as the IRP takes them: a registration and its place of business. */
export interface EInvoiceParty {
  gstin: string;
  legalName: string;
  addr1: string;
  addr2?: string | undefined;
  location: string;
  /** Six digits. */
  pincode: string;
  /** The two-digit GST state code. */
  stateCode: string;
}

/** A levy besides GST on an item (R3-16), with how it was computed. */
export interface EInvoiceLevy {
  code: string;
  /** Where returns report it (`tax.levies.list`): decides its IRP column. */
  returnColumn: string;
  computation: LevyComputation;
  rateBps: number;
  amountPaise: bigint;
  /** What it was computed on; null on a credit note's share. */
  basePaise: bigint | null;
}

export interface EInvoiceItem {
  description: string;
  /** HSN for goods, SAC for services. */
  hsn: string;
  isService: boolean;
  /** A decimal string, up to three places; null for a service billed as one amount. */
  quantity: string | null;
  /** The GST unit quantity code; null for a service. */
  unit: string | null;
  discountPaise: bigint;
  /** After the discount. */
  taxablePaise: bigint;
  gstRateBps: number;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  levies: readonly EInvoiceLevy[];
}

/** A document in the platform's terms, ready for any schema version's builder. */
export interface EInvoiceDocument {
  supplyType: SupplyType;
  reverseCharge: boolean;
  docType: DocType;
  number: string;
  issuedAt: Date;
  seller: EInvoiceParty;
  buyer: EInvoiceParty;
  /** The place of supply's two-digit state code (96 outside India). */
  placeOfSupply: string;
  items: readonly EInvoiceItem[];
  totalPaise: bigint;
  /** A credit or debit note's invoice. */
  preceding?: { number: string; issuedAt: Date } | undefined;
  /**
   * FG-06: the e-commerce operator's GSTIN (`EcmGstin`) on a supplier's document the platform
   * issued for a supply made through it (CGST s.52); absent on the platform's own.
   */
  ecommerceGstin?: string | undefined;
}

interface IrpParty {
  Gstin: string;
  LglNm: string;
  Addr1: string;
  Addr2?: string;
  Loc: string;
  Pin: number;
  Stcd: string;
}

export interface IrpItemV11 {
  SlNo: string;
  PrdDesc: string;
  IsServc: 'Y' | 'N';
  HsnCd: string;
  Qty?: number;
  Unit?: string;
  UnitPrice: number;
  TotAmt: number;
  Discount: number;
  AssAmt: number;
  GstRt: number;
  IgstAmt: number;
  CgstAmt: number;
  SgstAmt: number;
  CesRt: number;
  CesAmt: number;
  CesNonAdvlAmt: number;
  StateCesRt: number;
  StateCesAmt: number;
  StateCesNonAdvlAmt: number;
  OthChrg: number;
  TotItemVal: number;
}

/** The IRP's INV-01 schema, version 1.1. */
export interface IrpPayloadV11 {
  Version: '1.1';
  TranDtls: {
    TaxSch: 'GST';
    SupTyp: SupplyType;
    RegRev: 'Y' | 'N';
    EcmGstin: string | null;
    IgstOnIntra: 'Y' | 'N';
  };
  DocDtls: { Typ: DocType; No: string; Dt: string };
  SellerDtls: IrpParty;
  BuyerDtls: IrpParty & { Pos: string };
  ItemList: IrpItemV11[];
  ValDtls: {
    AssVal: number;
    CgstVal: number;
    SgstVal: number;
    IgstVal: number;
    CesVal: number;
    StCesVal: number;
    Discount: number;
    OthChrg: number;
    RndOffAmt: number;
    TotInvVal: number;
  };
  RefDtls?: { PrecDocDtls: { InvNo: string; InvDt: string }[] };
}

export type IrpPayload = IrpPayloadV11;

const IST_OFFSET_MS = 330 * 60_000;
/** `dd/mm/yyyy` of the instant's IST day: the IRP's date format. */
export function irpDate(at: Date): string {
  const [y, m, d] = new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

/** The Indian financial year (`2026-27`) of a `dd/mm/yyyy` date. */
export function financialYearOfIrpDate(date: string): string {
  const [, m, y] = date.split('/').map(Number) as [number, number, number];
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
/** Paise as rupees with two decimals, exactly (an integer over 100 prints as its decimal). */
function rupees(paise: bigint, field: string): number {
  if (paise > MAX_SAFE || paise < -MAX_SAFE) {
    throw new EInvoiceDataError('EINVOICE_AMOUNT_TOO_LARGE', 'An amount is too large.', field);
  }
  return Number(paise) / 100;
}
const percent = (bps: number) => bps / 100;
/** Half up, as Money.percentage: `base × bps / 10,000`. */
const pctOf = (base: bigint, bps: number) => (base * BigInt(bps) + 5_000n) / 10_000n;

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** INV-01: 1 to 16 characters, not starting with 0, `/` or `-`. */
const DOC_NUMBER = /^[A-Z1-9][A-Z0-9/-]{0,15}$/i;
const HSN = /^(\d{4}|\d{6}|\d{8})$/;
const PIN = /^[1-9]\d{5}$/;
const QUANTITY = /^\d{1,7}(\.\d{1,3})?$/;

/** Each levy's return column and its IRP columns (`Ces…`, `StateCes…`). */
const LEVY_COLUMNS: Readonly<Record<string, 'Ces' | 'StateCes'>> = {
  cess: 'Ces',
  compensation_cess: 'Ces',
  state_cess: 'StateCes',
};

interface CessPart {
  rateBps: number;
  advPaise: bigint;
  nonAdvPaise: bigint;
}
const NO_CESS: CessPart = { rateBps: 0, advPaise: 0n, nonAdvPaise: 0n };

/** A levy's ad valorem part (at its rate) and its specific part (an amount, no rate). */
function splitLevy(levy: EInvoiceLevy, field: string): CessPart {
  const unmapped = () =>
    new EInvoiceDataError(
      'EINVOICE_LEVY_UNMAPPED',
      `The levy ${levy.code} has no base, so its ad valorem part cannot be told apart.`,
      field,
    );
  switch (levy.computation) {
    case 'ad_valorem':
      return { rateBps: levy.rateBps, advPaise: levy.amountPaise, nonAdvPaise: 0n };
    case 'specific':
      return { rateBps: 0, advPaise: 0n, nonAdvPaise: levy.amountPaise };
    case 'ad_valorem_plus_specific': {
      if (levy.basePaise === null) throw unmapped();
      const adv = pctOf(levy.basePaise, levy.rateBps);
      if (adv > levy.amountPaise) throw unmapped();
      return { rateBps: levy.rateBps, advPaise: adv, nonAdvPaise: levy.amountPaise - adv };
    }
    case 'ad_valorem_or_specific_higher': {
      if (levy.basePaise === null) throw unmapped();
      return pctOf(levy.basePaise, levy.rateBps) === levy.amountPaise
        ? { rateBps: levy.rateBps, advPaise: levy.amountPaise, nonAdvPaise: 0n }
        : { rateBps: 0, advPaise: 0n, nonAdvPaise: levy.amountPaise };
    }
  }
}

/** An item's levies in the IRP's two cess column sets; a levy of another column is refused. */
function cessOf(levies: readonly EInvoiceLevy[], field: string) {
  const out = { Ces: NO_CESS, StateCes: NO_CESS };
  for (const levy of levies) {
    const target = LEVY_COLUMNS[levy.returnColumn];
    if (!target) {
      throw new EInvoiceDataError(
        'EINVOICE_LEVY_UNMAPPED',
        `The levy ${levy.code} is reported as ${levy.returnColumn}, which the IRP schema has no column for.`,
        field,
      );
    }
    const part = splitLevy(levy, field);
    const seen = out[target];
    out[target] = {
      rateBps: seen.rateBps + part.rateBps,
      advPaise: seen.advPaise + part.advPaise,
      nonAdvPaise: seen.nonAdvPaise + part.nonAdvPaise,
    };
  }
  return out;
}

/** Free text within the IRP's lengths: cut to the most, refused below the least. */
function textIn(value: string, min: number, max: number, field: string): string {
  const text = value.replace(/\s+/g, ' ').trim().slice(0, max).trim();
  if (text.length < min) {
    throw new EInvoiceDataError(
      'EINVOICE_FIELD_INVALID',
      `${field} needs ${min} to ${max} characters.`,
      field,
    );
  }
  return text;
}

function partyV11(party: EInvoiceParty, field: string): IrpParty {
  if (!GSTIN.test(party.gstin) && !(field === 'BuyerDtls' && party.gstin === 'URP')) {
    throw new EInvoiceDataError('EINVOICE_FIELD_INVALID', `${field} has no valid GSTIN.`, field);
  }
  if (!PIN.test(party.pincode)) {
    throw new EInvoiceDataError(
      'EINVOICE_ADDRESS_INCOMPLETE',
      `${field} has no valid PIN code.`,
      `${field}.Pin`,
    );
  }
  const addr2 = party.addr2 ? party.addr2.replace(/\s+/g, ' ').trim().slice(0, 100) : '';
  return {
    Gstin: party.gstin,
    LglNm: textIn(party.legalName, 3, 100, `${field}.LglNm`),
    Addr1: textIn(party.addr1, 1, 100, `${field}.Addr1`),
    ...(addr2.length >= 3 ? { Addr2: addr2 } : {}),
    Loc: textIn(party.location, 3, 50, `${field}.Loc`),
    Pin: Number(party.pincode),
    Stcd: party.stateCode,
  };
}

/** Thousandths of a unit, from a quantity of up to three decimals. */
function thousandths(quantity: string): bigint {
  const [whole, fraction = ''] = quantity.split('.');
  return BigInt(whole!) * 1000n + BigInt(fraction.padEnd(3, '0'));
}

function itemV11(item: EInvoiceItem, i: number): { json: IrpItemV11; totalPaise: bigint } {
  const field = `ItemList.${i}`;
  if (!HSN.test(item.hsn)) {
    throw new EInvoiceDataError(
      'EINVOICE_FIELD_INVALID',
      `Item ${i + 1}'s HSN is not 4, 6 or 8 digits.`,
      `${field}.HsnCd`,
    );
  }
  const grossPaise = item.taxablePaise + item.discountPaise;
  const cess = cessOf(item.levies, `${field}.levies`);
  const totalPaise =
    item.taxablePaise +
    item.cgstPaise +
    item.sgstPaise +
    item.igstPaise +
    cess.Ces.advPaise +
    cess.Ces.nonAdvPaise +
    cess.StateCes.advPaise +
    cess.StateCes.nonAdvPaise;
  let quantity: { Qty?: number; Unit?: string } = {};
  // A quantity's unit price in thousandths of a rupee, half up (the IRP's three decimals).
  let unitPrice = rupees(grossPaise, `${field}.UnitPrice`);
  if (item.quantity !== null) {
    if (!QUANTITY.test(item.quantity) || thousandths(item.quantity) === 0n) {
      throw new EInvoiceDataError(
        'EINVOICE_FIELD_INVALID',
        `Item ${i + 1} has no quantity.`,
        `${field}.Qty`,
      );
    }
    const qty = thousandths(item.quantity);
    const milli = (grossPaise * 10_000n * 2n + qty) / (2n * qty);
    unitPrice = Number(milli) / 1000;
    quantity = { Qty: Number(item.quantity), ...(item.unit ? { Unit: item.unit } : {}) };
  }
  return {
    totalPaise,
    json: {
      SlNo: String(i + 1),
      PrdDesc: textIn(item.description, 3, 300, `${field}.PrdDesc`),
      IsServc: item.isService ? 'Y' : 'N',
      HsnCd: item.hsn,
      ...quantity,
      UnitPrice: unitPrice,
      TotAmt: rupees(grossPaise, `${field}.TotAmt`),
      Discount: rupees(item.discountPaise, `${field}.Discount`),
      AssAmt: rupees(item.taxablePaise, `${field}.AssAmt`),
      GstRt: percent(item.gstRateBps),
      IgstAmt: rupees(item.igstPaise, `${field}.IgstAmt`),
      CgstAmt: rupees(item.cgstPaise, `${field}.CgstAmt`),
      SgstAmt: rupees(item.sgstPaise, `${field}.SgstAmt`),
      CesRt: percent(cess.Ces.rateBps),
      CesAmt: rupees(cess.Ces.advPaise, `${field}.CesAmt`),
      CesNonAdvlAmt: rupees(cess.Ces.nonAdvPaise, `${field}.CesNonAdvlAmt`),
      StateCesRt: percent(cess.StateCes.rateBps),
      StateCesAmt: rupees(cess.StateCes.advPaise, `${field}.StateCesAmt`),
      StateCesNonAdvlAmt: rupees(cess.StateCes.nonAdvPaise, `${field}.StateCesNonAdvlAmt`),
      OthChrg: 0,
      TotItemVal: rupees(totalPaise, `${field}.TotItemVal`),
    },
  };
}

const sum = (values: readonly bigint[]) => values.reduce((a, b) => a + b, 0n);

/** INV-01 v1.1 (the IRP's e-invoice schema in force since 2020). */
export function buildInvV11(doc: EInvoiceDocument): IrpPayloadV11 {
  if (!DOC_NUMBER.test(doc.number)) {
    throw new EInvoiceDataError(
      'EINVOICE_FIELD_INVALID',
      `The number ${doc.number} is not one the IRP takes (1 to 16 characters, not starting with 0, / or -).`,
      'DocDtls.No',
    );
  }
  if (doc.items.length === 0 || doc.items.length > 1000) {
    throw new EInvoiceDataError(
      'EINVOICE_FIELD_INVALID',
      'A document has 1 to 1000 items.',
      'ItemList',
    );
  }
  const items = doc.items.map(itemV11);
  const itemsTotal = sum(items.map((i) => i.totalPaise));
  if (itemsTotal !== doc.totalPaise) {
    throw new EInvoiceDataError(
      'EINVOICE_TOTALS_DIFFER',
      `The items add up to ${itemsTotal} paise, the document to ${doc.totalPaise}.`,
      'ValDtls.TotInvVal',
    );
  }
  const intraIgst =
    doc.placeOfSupply === doc.seller.stateCode && doc.items.some((i) => i.igstPaise > 0n);
  const cess = doc.items.map((item, i) => cessOf(item.levies, `ItemList.${i}.levies`));
  return {
    Version: '1.1',
    TranDtls: {
      TaxSch: 'GST',
      SupTyp: doc.supplyType,
      RegRev: doc.reverseCharge ? 'Y' : 'N',
      EcmGstin: doc.ecommerceGstin ?? null,
      IgstOnIntra: intraIgst ? 'Y' : 'N',
    },
    DocDtls: { Typ: doc.docType, No: doc.number, Dt: irpDate(doc.issuedAt) },
    SellerDtls: partyV11(doc.seller, 'SellerDtls'),
    BuyerDtls: { ...partyV11(doc.buyer, 'BuyerDtls'), Pos: doc.placeOfSupply },
    ItemList: items.map((i) => i.json),
    ValDtls: {
      AssVal: rupees(sum(doc.items.map((i) => i.taxablePaise)), 'ValDtls.AssVal'),
      CgstVal: rupees(sum(doc.items.map((i) => i.cgstPaise)), 'ValDtls.CgstVal'),
      SgstVal: rupees(sum(doc.items.map((i) => i.sgstPaise)), 'ValDtls.SgstVal'),
      IgstVal: rupees(sum(doc.items.map((i) => i.igstPaise)), 'ValDtls.IgstVal'),
      CesVal: rupees(sum(cess.map((c) => c.Ces.advPaise + c.Ces.nonAdvPaise)), 'ValDtls.CesVal'),
      StCesVal: rupees(
        sum(cess.map((c) => c.StateCes.advPaise + c.StateCes.nonAdvPaise)),
        'ValDtls.StCesVal',
      ),
      Discount: 0,
      OthChrg: 0,
      RndOffAmt: 0,
      TotInvVal: rupees(doc.totalPaise, 'ValDtls.TotInvVal'),
    },
    ...(doc.preceding
      ? {
          RefDtls: {
            PrecDocDtls: [{ InvNo: doc.preceding.number, InvDt: irpDate(doc.preceding.issuedAt) }],
          },
        }
      : {}),
  };
}

/**
 * The builders by IRP schema version (§4.4: `buildInvPayload['1.1'](document)`); the version in
 * force is `tax.einvoice.schema_version` at the document's date.
 */
export const buildInvPayload: Readonly<
  Record<SchemaVersion, (doc: EInvoiceDocument) => IrpPayload>
> = { '1.1': buildInvV11 };

/** The payload under the version in force; a version this release has no builder for waits. */
export function payloadFor(version: string, doc: EInvoiceDocument): IrpPayload {
  if (!isSchemaVersion(version)) {
    throw new EInvoiceDataError(
      'EINVOICE_SCHEMA_UNKNOWN',
      `The IRP schema ${version} in force has no payload builder in this release.`,
    );
  }
  return buildInvPayload[version](doc);
}
