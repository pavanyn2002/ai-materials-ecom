// The POS's wire shapes (docs/design/seller-pos.md §4): money as paise strings, ids prefixed.
// A bill's customer fields go only to the seller's own members (Q8).
import { Paise, SignedPaise } from '@platform/http';
import { z } from 'zod';
import type { BlockView } from './devices';
import type { PosItem, PosLocation, PosSeller } from './ports';
import type { DayEnd, GstRows } from './report-rules';
import {
  billNumber,
  BLOCK_STATUSES,
  BILL_FLAGS,
  CREDIT_STATUSES,
  DEVICE_STATUSES,
  BILL_LINES_CEILING,
  MAX_SYNC_BILLS,
  RETURN_STATUSES,
  SETTLE_METHODS,
  TENDER_METHODS,
} from './rules';
import type { PosBill, PosDevice, PosReturn } from './schema';
import type { SettingsInput } from './devices';

export const Id = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-9A-HJKMNP-TV-Z]{26}$`));
const When = z.iso.datetime();
/** Paise in, as digits; at most ₹10 lakh crore. */
const PaiseIn = z
  .string()
  .regex(/^\d{1,15}$/)
  .transform((v) => BigInt(v));
const iso = (d: Date | null) => d?.toISOString() ?? null;
const s = (v: bigint) => v.toString();

export const OrgParams = z.object({ orgId: Id('org') });
export const DeviceParams = OrgParams.extend({ deviceId: Id('pdv') });
export const BlockParams = OrgParams.extend({ blockId: Id('pnb') });
export const BillParams = OrgParams.extend({ billId: Id('pbl') });
export const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const SettingsDto = z.object({
  prefix: z.string(),
  upiId: z.string().nullable(),
  upiName: z.string().nullable(),
  blockSize: z.number().int(),
});
export const SettingsBody = z.object({
  prefix: z.string().trim().min(1).max(3),
  upiId: z.string().trim().max(330).nullable(),
  upiName: z.string().trim().max(60).nullable(),
  blockSize: z.number().int(),
});

const HeadingDto = z.object({
  legalName: z.string(),
  gstin: z.string(),
  gstStateCode: z.string(),
  registeredAddress: z.string().nullable(),
});

export const BlockDto = z.object({
  id: z.string(),
  deviceId: z.string(),
  financialYear: z.string(),
  prefix: z.string(),
  firstNumber: z.number().int(),
  lastNumber: z.number().int(),
  /** The block's first and last numbers as printed. */
  first: z.string(),
  last: z.string(),
  status: z.enum(BLOCK_STATUSES),
  voidedFrom: z.number().int().nullable(),
  /** The highest number synced into it so far, and how many are in. */
  highestSynced: z.number().int().nullable(),
  synced: z.number().int(),
  createdAt: When,
});

export const LocationDto = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  city: z.string(),
  pincode: z.string(),
  stateCode: z.string(),
});

export const DeviceDto = z.object({
  id: z.string(),
  locationId: z.string(),
  name: z.string(),
  status: z.enum(DEVICE_STATUSES),
  lastSyncedAt: When.nullable(),
  retiredAt: When.nullable(),
  createdAt: When,
  blocks: z.array(BlockDto),
});

export const PosDto = z.object({
  settings: SettingsDto,
  /** The bill's heading: the seller's legal name and GSTIN; null until it is a GST party. */
  heading: HeadingDto.nullable(),
  devices: z.array(DeviceDto),
});

export const DeviceDetailDto = DeviceDto.extend({ location: LocationDto.nullable() });

export const ItemDto = z.object({
  offerId: z.string(),
  variantId: z.string(),
  sku: z.string(),
  gtin: z.string().nullable(),
  title: z.string(),
  description: z.string(),
  hsn: z.string(),
  unit: z.string(),
  pricePaise: Paise,
  mrpPaise: Paise.nullable(),
  gstRateBps: z.number().int().nullable(),
  onSale: z.boolean(),
  stockTracked: z.boolean(),
  available: z.number().int().nullable(),
});

const CustomerBody = z.object({
  name: z.string().trim().max(80).nullish(),
  phone: z.string().trim().max(10).nullish(),
  gstin: z.string().trim().toUpperCase().max(15).nullish(),
  legalName: z.string().trim().max(120).nullish(),
});

const TenderBody = z.object({
  method: z.enum(TENDER_METHODS),
  amountPaise: PaiseIn,
  receivedPaise: PaiseIn.nullish(),
  reference: z.string().trim().max(40).nullish(),
});

export const BillBody = z.object({
  clientId: z.uuid(),
  number: z.string().max(20),
  billedAt: When.transform((v) => new Date(v)),
  lines: z
    .array(
      z.object({
        offerId: Id('cpi'),
        quantity: z.number().int(),
        unitPricePaise: PaiseIn,
        gstRateBps: z.number().int(),
        mrpPaise: PaiseIn.nullable(),
      }),
    )
    .min(1)
    .max(BILL_LINES_CEILING),
  customer: CustomerBody.default({}),
  tenders: z.array(TenderBody).min(1).max(4),
  totals: z.object({
    taxablePaise: PaiseIn,
    cgstPaise: PaiseIn,
    sgstPaise: PaiseIn,
    totalPaise: PaiseIn,
  }),
});
export const SyncBody = z.object({ bills: z.array(BillBody).min(1).max(MAX_SYNC_BILLS) });

export const SyncResultDto = z.object({
  clientId: z.string(),
  number: z.string(),
  outcome: z.enum(['recorded', 'replayed', 'refused']),
  billId: z.string().nullable(),
  code: z.string().nullable(),
  message: z.string().nullable(),
});

const LineDto = z.object({
  lineNo: z.number().int(),
  offerId: z.string(),
  variantId: z.string(),
  sku: z.string(),
  description: z.string(),
  hsn: z.string(),
  unit: z.string(),
  quantity: z.number().int(),
  unitPricePaise: Paise,
  mrpPaise: Paise.nullable(),
  gstRateBps: z.number().int(),
  taxablePaise: Paise,
  cgstPaise: Paise,
  sgstPaise: Paise,
  totalPaise: Paise,
  short: z.number().int(),
  rateDiffers: z.boolean(),
});

export const ReturnDto = z.object({
  id: z.string(),
  billId: z.string(),
  number: z.string(),
  lines: z.array(
    z.object({
      lineNo: z.number().int(),
      quantity: z.number().int(),
      taxablePaise: Paise,
      cgstPaise: Paise,
      sgstPaise: Paise,
      totalPaise: Paise,
      restock: z.boolean(),
    }),
  ),
  taxablePaise: Paise,
  cgstPaise: Paise,
  sgstPaise: Paise,
  totalPaise: Paise,
  refundMethod: z.enum(TENDER_METHODS),
  reason: z.string(),
  createdAt: When,
});

export const BillDto = z.object({
  id: z.string(),
  number: z.string(),
  locationId: z.string(),
  deviceId: z.string(),
  billedAt: When,
  customer: z.object({
    name: z.string().nullable(),
    phone: z.string().nullable(),
    gstin: z.string().nullable(),
    legalName: z.string().nullable(),
  }),
  placeOfSupply: z.string(),
  lines: z.array(LineDto),
  taxablePaise: Paise,
  cgstPaise: Paise,
  sgstPaise: Paise,
  totalPaise: Paise,
  tenders: z.array(
    z.object({
      method: z.enum(TENDER_METHODS),
      amountPaise: Paise,
      receivedPaise: Paise.nullable(),
      reference: z.string().nullable(),
    }),
  ),
  credit: z.object({
    amountPaise: Paise,
    outstandingPaise: Paise,
    status: z.enum(CREDIT_STATUSES),
    settledAt: When.nullable(),
    settledMethod: z.enum(SETTLE_METHODS).nullable(),
  }),
  returnStatus: z.enum(RETURN_STATUSES),
  flags: z.array(z.enum(BILL_FLAGS)),
  syncedAt: When,
});

export const BillDetailDto = BillDto.extend({ returns: z.array(ReturnDto) });

export const ReturnBody = z.object({
  clientId: z.uuid(),
  lines: z
    .array(
      z.object({
        lineNo: z.number().int().min(1),
        quantity: z.number().int(),
        restock: z.boolean(),
      }),
    )
    .min(1)
    .max(BILL_LINES_CEILING),
  refundMethod: z.enum(TENDER_METHODS),
  reason: z.string(),
});

export const SettleBody = z.object({
  method: z.enum(SETTLE_METHODS),
  reference: z.string().trim().max(40).nullish(),
});

const MethodAmount = z.object({ method: z.string(), amountPaise: Paise });

export const DayEndDto = z.object({
  date: z.string(),
  bills: z.object({
    count: z.number().int(),
    first: z.string().nullable(),
    last: z.string().nullable(),
  }),
  taxablePaise: Paise,
  cgstPaise: Paise,
  sgstPaise: Paise,
  totalPaise: Paise,
  tenders: z.array(MethodAmount),
  returns: z.object({ count: z.number().int(), totalPaise: Paise, refunds: z.array(MethodAmount) }),
  creditGivenPaise: Paise,
  creditSettled: z.array(MethodAmount),
  cashInDrawerPaise: SignedPaise,
  items: z.array(
    z.object({
      sku: z.string(),
      description: z.string(),
      unit: z.string(),
      quantity: z.number().int(),
      totalPaise: Paise,
    }),
  ),
  flagged: z.array(
    z.object({ billId: z.string(), number: z.string(), flags: z.array(z.string()) }),
  ),
  unsynced: z.array(z.object({ deviceId: z.string(), numbers: z.array(z.string()) })),
});

/** GSTR-1 rows net a period's returns against its bills, so a row may be negative. */
const RateDto = {
  rateBps: z.number().int(),
  taxablePaise: SignedPaise,
  cgstPaise: SignedPaise,
  sgstPaise: SignedPaise,
};

export const GstReportDto = z.object({
  month: z.string(),
  b2b: z.array(
    z.object({
      gstin: z.string(),
      legalName: z.string(),
      number: z.string(),
      date: z.string(),
      valuePaise: SignedPaise,
      placeOfSupply: z.string(),
      ...RateDto,
    }),
  ),
  b2cs: z.array(z.object({ placeOfSupply: z.string(), ...RateDto })),
  creditNotes: z.array(
    z.object({
      gstin: z.string(),
      legalName: z.string(),
      number: z.string(),
      date: z.string(),
      billNumber: z.string(),
      billDate: z.string(),
      valuePaise: SignedPaise,
      placeOfSupply: z.string(),
      ...RateDto,
    }),
  ),
  hsn: z.array(
    z.object({
      hsn: z.string(),
      unit: z.string(),
      quantity: z.number().int(),
      totalPaise: SignedPaise,
      ...RateDto,
    }),
  ),
  documents: z.array(
    z.object({
      kind: z.enum(['bill', 'credit_note']),
      from: z.string(),
      to: z.string(),
      total: z.number().int(),
      cancelled: z.number().int(),
      missing: z.number().int(),
    }),
  ),
  taxablePaise: SignedPaise,
  cgstPaise: SignedPaise,
  sgstPaise: SignedPaise,
});

export const settingsOut = (v: SettingsInput) => v;

export const headingOut = (seller: PosSeller | undefined) => seller ?? null;

export const blockOut = (b: BlockView): z.infer<typeof BlockDto> => ({
  id: b.id,
  deviceId: b.deviceId,
  financialYear: b.financialYear,
  prefix: b.prefix,
  firstNumber: b.firstNumber,
  lastNumber: b.lastNumber,
  first: billNumber(b.prefix, b.financialYear, b.firstNumber),
  last: billNumber(b.prefix, b.financialYear, b.lastNumber),
  status: b.status,
  voidedFrom: b.voidedFrom,
  highestSynced: b.highestSynced,
  synced: b.synced,
  createdAt: b.createdAt.toISOString(),
});

export const deviceOut = (
  d: PosDevice,
  blocks: readonly BlockView[],
): z.infer<typeof DeviceDto> => ({
  id: d.id,
  locationId: d.locationId,
  name: d.name,
  status: d.status,
  lastSyncedAt: iso(d.lastSyncedAt),
  retiredAt: iso(d.retiredAt),
  createdAt: d.createdAt.toISOString(),
  blocks: blocks.map(blockOut),
});

export const locationOut = (l: PosLocation | undefined): z.infer<typeof LocationDto> | null =>
  l
    ? {
        id: l.id,
        code: l.code,
        name: l.name,
        line1: l.line1,
        line2: l.line2,
        city: l.city,
        pincode: l.pincode,
        stateCode: l.stateCode,
      }
    : null;

export const itemOut = (i: PosItem): z.infer<typeof ItemDto> => ({
  offerId: i.offerId,
  variantId: i.variantId,
  sku: i.sku,
  gtin: i.gtin,
  title: i.title,
  description: i.description,
  hsn: i.hsn,
  unit: i.unit,
  pricePaise: s(i.pricePaise),
  mrpPaise: i.mrpPaise === null ? null : s(i.mrpPaise),
  gstRateBps: i.gstRateBps,
  onSale: i.onSale,
  stockTracked: i.stockTracked,
  available: i.available,
});

export const returnOut = (r: PosReturn): z.infer<typeof ReturnDto> => ({
  id: r.id,
  billId: r.billId,
  number: r.number,
  lines: r.lines,
  taxablePaise: s(r.taxablePaise),
  cgstPaise: s(r.cgstPaise),
  sgstPaise: s(r.sgstPaise),
  totalPaise: s(r.totalPaise),
  refundMethod: r.refundMethod,
  reason: r.reason,
  createdAt: r.createdAt.toISOString(),
});

export const billOut = (b: PosBill): z.infer<typeof BillDto> => ({
  id: b.id,
  number: b.number,
  locationId: b.locationId,
  deviceId: b.deviceId,
  billedAt: b.billedAt.toISOString(),
  customer: {
    name: b.customerName,
    phone: b.customerPhone,
    gstin: b.customerGstin,
    legalName: b.customerLegalName,
  },
  placeOfSupply: b.placeOfSupply,
  lines: b.lines,
  taxablePaise: s(b.taxablePaise),
  cgstPaise: s(b.cgstPaise),
  sgstPaise: s(b.sgstPaise),
  totalPaise: s(b.totalPaise),
  tenders: b.tenders,
  credit: {
    amountPaise: s(b.creditPaise),
    outstandingPaise: s(b.creditOutstandingPaise),
    status: b.creditStatus,
    settledAt: iso(b.creditSettledAt),
    settledMethod: b.creditSettledMethod,
  },
  returnStatus: b.returnStatus,
  flags: b.flags,
  syncedAt: b.syncedAt.toISOString(),
});

/** Bigints as paise strings, recursively, for the reports' rows. */
function wire<T>(value: T): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(wire);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, wire(v)]));
  }
  return value;
}

export const dayEndOut = (d: DayEnd) => wire(d) as z.infer<typeof DayEndDto>;
export const gstOut = (g: GstRows) => wire(g) as z.infer<typeof GstReportDto>;
