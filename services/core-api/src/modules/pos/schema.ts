// The POS's tables (docs/design/seller-pos.md §2): the seller's settings, its tablets, the series
// counters and the number blocks drawn from them (P1, P2), the bills synced from the tablets and
// the credit notes of counter returns. A bill's customer name, phone and legal name are personal
// data: never in audit rows or logs (Q8). Bills and returns are kept as issued (P10, a trigger).
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  BillFlag,
  BlockCloseReason,
  BlockStatus,
  CreditStatus,
  DeviceStatus,
  ReturnStatus,
  SeriesKind,
  SettleMethod,
  TenderMethod,
} from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

/** One bill line as issued; amounts in paise as strings (jsonb has no bigint). */
export interface StoredBillLine {
  lineNo: number;
  offerId: string;
  variantId: string;
  sku: string;
  description: string;
  hsn: string;
  unit: string;
  quantity: number;
  unitPricePaise: string;
  mrpPaise: string | null;
  gstRateBps: number;
  taxablePaise: string;
  cgstPaise: string;
  sgstPaise: string;
  totalPaise: string;
  /** Units the books did not have (P4); 0 normally. */
  short: number;
  /** Pricing's rate for the HSN at the bill's moment differed from the printed one. */
  rateDiffers: boolean;
}

export interface StoredTender {
  method: TenderMethod;
  amountPaise: string;
  receivedPaise: string | null;
  reference: string | null;
}

export interface StoredReturnLine {
  lineNo: number;
  quantity: number;
  taxablePaise: string;
  cgstPaise: string;
  sgstPaise: string;
  totalPaise: string;
  restock: boolean;
}

/** A seller's POS settings (one row, made on first save). */
export const posSettings = pgTable(
  'pos_settings',
  {
    sellerOrgId: text('seller_org_id').primaryKey(),
    prefix: text('prefix').notNull(),
    upiId: text('upi_id'),
    upiName: text('upi_name'),
    blockSize: integer('block_size').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check(
      'pos_settings_ck',
      sql`${t.prefix} ~ '^[A-Z][A-Z0-9]{0,2}$' and ${t.blockSize} between 10 and 500 and (${t.upiId} is null or ${t.upiId} ~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$') and (${t.upiId} is null) = (${t.upiName} is null)`,
    ),
  ],
);

/** A tablet registered to bill from one of the seller's locations. */
export const posDevices = pgTable(
  'pos_devices',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    locationId: text('location_id').notNull(),
    name: text('name').notNull(),
    status: text('status').$type<DeviceStatus>().notNull(),
    registeredBy: text('registered_by').notNull(),
    retiredBy: text('retired_by'),
    retiredAt: ts('retired_at'),
    lastSyncedAt: ts('last_synced_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('pos_devices_seller_idx').on(t.sellerOrgId, t.status),
    check(
      'pos_devices_ck',
      sql`${t.status} in ('active', 'retired') and char_length(${t.name}) between 1 and 60 and (${t.status} = 'retired') = (${t.retiredAt} is not null)`,
    ),
  ],
);

/** The next number of a seller's series in a financial year (P2), taken under its row lock. */
export const posSeries = pgTable(
  'pos_series',
  {
    sellerOrgId: text('seller_org_id').notNull(),
    financialYear: text('financial_year').notNull(),
    prefix: text('prefix').notNull(),
    kind: text('kind').$type<SeriesKind>().notNull(),
    nextNumber: integer('next_number').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sellerOrgId, t.financialYear, t.prefix, t.kind] }),
    check(
      'pos_series_ck',
      sql`${t.kind} in ('bill', 'credit_note') and ${t.nextNumber} between 1 and 1000000`,
    ),
  ],
);

/** A range of bill numbers a device uses in order (U8). */
export const posNumberBlocks = pgTable(
  'pos_number_blocks',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    deviceId: text('device_id')
      .notNull()
      .references(() => posDevices.id),
    financialYear: text('financial_year').notNull(),
    prefix: text('prefix').notNull(),
    firstNumber: integer('first_number').notNull(),
    lastNumber: integer('last_number').notNull(),
    status: text('status').$type<BlockStatus>().notNull(),
    /** The first number it will never use, when closed early; null otherwise. */
    voidedFrom: integer('voided_from'),
    closedReason: text('closed_reason').$type<BlockCloseReason>(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    closedAt: ts('closed_at'),
  },
  (t) => [
    uniqueIndex('pos_number_blocks_uq').on(t.sellerOrgId, t.financialYear, t.prefix, t.firstNumber),
    index('pos_number_blocks_device_idx').on(t.deviceId, t.status),
    check(
      'pos_number_blocks_ck',
      sql`${t.status} in ('open', 'closed') and ${t.firstNumber} between 1 and ${t.lastNumber} and ${t.lastNumber} <= 999999 and (${t.status} = 'closed') = (${t.closedAt} is not null) and (${t.status} = 'closed') = (${t.closedReason} is not null) and (${t.closedReason} is null or ${t.closedReason} in ('used', 'retired', 'closed')) and (${t.voidedFrom} is null or (${t.status} = 'closed' and ${t.voidedFrom} between ${t.firstNumber} and ${t.lastNumber}))`,
    ),
  ],
);

/** A counter bill as the tablet issued it, recorded once (P3). */
export const posBills = pgTable(
  'pos_bills',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    locationId: text('location_id').notNull(),
    deviceId: text('device_id')
      .notNull()
      .references(() => posDevices.id),
    blockId: text('block_id')
      .notNull()
      .references(() => posNumberBlocks.id),
    number: text('number').notNull(),
    financialYear: text('financial_year').notNull(),
    seq: integer('seq').notNull(),
    clientId: text('client_id').notNull(),
    billedAt: ts('billed_at').notNull(),
    billedBy: text('billed_by').notNull(),
    customerName: text('customer_name'),
    customerPhone: text('customer_phone'),
    customerGstin: text('customer_gstin'),
    customerLegalName: text('customer_legal_name'),
    /** The shop's GST state code (P6). */
    placeOfSupply: text('place_of_supply').notNull(),
    lines: jsonb('lines').$type<StoredBillLine[]>().notNull(),
    taxablePaise: paise('taxable_paise').notNull(),
    cgstPaise: paise('cgst_paise').notNull(),
    sgstPaise: paise('sgst_paise').notNull(),
    totalPaise: paise('total_paise').notNull(),
    tenders: jsonb('tenders').$type<StoredTender[]>().notNull(),
    creditPaise: paise('credit_paise').notNull(),
    creditOutstandingPaise: paise('credit_outstanding_paise').notNull(),
    creditStatus: text('credit_status').$type<CreditStatus>().notNull(),
    creditSettledAt: ts('credit_settled_at'),
    creditSettledBy: text('credit_settled_by'),
    creditSettledMethod: text('credit_settled_method').$type<SettleMethod>(),
    creditSettledReference: text('credit_settled_reference'),
    /** What the customer paid off the book when it was settled (0 when a return cleared it). */
    creditSettledPaise: paise('credit_settled_paise'),
    returnStatus: text('return_status').$type<ReturnStatus>().notNull(),
    flags: text('flags')
      .array()
      .$type<BillFlag[]>()
      .notNull()
      .default(sql`'{}'`),
    syncedBy: text('synced_by').notNull(),
    syncedAt: ts('synced_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('pos_bills_number_uq').on(t.sellerOrgId, t.number),
    uniqueIndex('pos_bills_client_uq').on(t.deviceId, t.clientId),
    index('pos_bills_billed_idx').on(t.sellerOrgId, t.billedAt),
    index('pos_bills_credit_idx').on(t.sellerOrgId, t.creditStatus),
    index('pos_bills_block_idx').on(t.blockId, t.seq),
    check(
      'pos_bills_ck',
      sql`jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) between 1 and 500 and jsonb_typeof(${t.tenders}) = 'array' and jsonb_array_length(${t.tenders}) between 1 and 4 and ${t.taxablePaise} > 0 and ${t.cgstPaise} >= 0 and ${t.sgstPaise} >= 0 and ${t.totalPaise} = ${t.taxablePaise} + ${t.cgstPaise} + ${t.sgstPaise} and ${t.creditPaise} between 0 and ${t.totalPaise} and ${t.creditOutstandingPaise} between 0 and ${t.creditPaise} and ${t.creditStatus} in ('none', 'open', 'settled') and (${t.creditStatus} = 'none') = (${t.creditPaise} = 0) and (${t.creditStatus} = 'open') = (${t.creditOutstandingPaise} > 0) and ${t.returnStatus} in ('none', 'part', 'full') and (${t.customerGstin} is null) = (${t.customerLegalName} is null) and (${t.creditPaise} = 0 or (${t.customerName} is not null and ${t.customerPhone} is not null)) and ${t.seq} between 1 and 999999`,
    ),
  ],
);

/** A counter return and its credit note (P8), numbered in the seller's credit-note series. */
export const posReturns = pgTable(
  'pos_returns',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    billId: text('bill_id')
      .notNull()
      .references(() => posBills.id),
    number: text('number').notNull(),
    financialYear: text('financial_year').notNull(),
    prefix: text('prefix').notNull(),
    seq: integer('seq').notNull(),
    clientId: text('client_id').notNull(),
    lines: jsonb('lines').$type<StoredReturnLine[]>().notNull(),
    taxablePaise: paise('taxable_paise').notNull(),
    cgstPaise: paise('cgst_paise').notNull(),
    sgstPaise: paise('sgst_paise').notNull(),
    totalPaise: paise('total_paise').notNull(),
    refundMethod: text('refund_method').$type<TenderMethod>().notNull(),
    reason: text('reason').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('pos_returns_number_uq').on(t.sellerOrgId, t.number),
    uniqueIndex('pos_returns_client_uq').on(t.billId, t.clientId),
    index('pos_returns_created_idx').on(t.sellerOrgId, t.createdAt),
    check(
      'pos_returns_ck',
      sql`jsonb_typeof(${t.lines}) = 'array' and jsonb_array_length(${t.lines}) >= 1 and ${t.totalPaise} > 0 and ${t.totalPaise} = ${t.taxablePaise} + ${t.cgstPaise} + ${t.sgstPaise} and ${t.cgstPaise} >= 0 and ${t.sgstPaise} >= 0 and ${t.refundMethod} in ('cash', 'upi', 'card', 'credit') and char_length(${t.reason}) between 3 and 200`,
    ),
  ],
);

export type PosSettings = typeof posSettings.$inferSelect;
export type PosDevice = typeof posDevices.$inferSelect;
export type PosBlock = typeof posNumberBlocks.$inferSelect;
export type PosBill = typeof posBills.$inferSelect;
export type PosReturn = typeof posReturns.$inferSelect;
