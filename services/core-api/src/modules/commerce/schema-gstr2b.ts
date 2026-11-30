// GSTR-2B reconciliation (docs/design/gstr2b-reconciliation.md §3; FG-29): a business's imports of
// its GSTR-2B per tax period, each with the documents read from it, and the follow-ups noted
// beside the result's items. All three are kept as written (triggers, G2, G5): the newest import of
// a period counts, the newest follow-up of an item. Migration 0244.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { ParseWarning, SectionTotals } from './gstr2b-parse';
import type {
  FollowUpStatus,
  Gstr2bDocType,
  Gstr2bOutcome,
  Gstr2bSection,
  ItcAvailability,
} from './gstr2b-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

/** Section totals as kept (paise as digits, jsonb has no bigint). */
export type StoredSectionTotals = Partial<
  Record<Gstr2bSection, { [K in keyof SectionTotals]: K extends 'count' ? number : string }>
>;

/** G-I1 to G-I5: one import of a period's GSTR-2B. */
export const commerceGstr2bImports = pgTable(
  'commerce_gstr2b_imports',
  {
    id: text('id').primaryKey(),
    buyerOrgId: text('buyer_org_id').notNull(),
    period: text('period').notNull(),
    gstin: text('gstin').notNull(),
    format: text('format').$type<'json' | 'csv'>().notNull(),
    parserVersion: text('parser_version').notNull(),
    fileNames: text('file_names').array().notNull(),
    generatedOn: date('generated_on', { mode: 'string' }),
    entriesCount: integer('entries_count').notNull(),
    totals: jsonb('totals').$type<StoredSectionTotals>().notNull(),
    warnings: jsonb('warnings').$type<ParseWarning[]>().notNull(),
    warningsCount: integer('warnings_count').notNull(),
    importedBy: text('imported_by').notNull(),
    importedAt: ts('imported_at').notNull(),
    requestKey: text('request_key').notNull(),
    requestHash: text('request_hash').notNull(),
  },
  (t) => [
    index('commerce_gstr2b_imports_period_idx').on(t.buyerOrgId, t.period, t.importedAt),
    uniqueIndex('commerce_gstr2b_imports_key_uq').on(t.buyerOrgId, t.requestKey),
    check(
      'commerce_gstr2b_imports_ck',
      sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and ${t.gstin} ~ '^[0-9]{2}[A-Z0-9]{13}$' and ${t.format} in ('json', 'csv') and ${t.entriesCount} >= 0 and ${t.warningsCount} >= 0 and jsonb_typeof(${t.totals}) = 'object' and jsonb_typeof(${t.warnings}) = 'array' and cardinality(${t.fileNames}) between 1 and 6`,
    ),
  ],
);
export type Gstr2bImport = typeof commerceGstr2bImports.$inferSelect;

/** §3: one document of an import, as the file gave it. */
export const commerceGstr2bEntries = pgTable(
  'commerce_gstr2b_entries',
  {
    importId: text('import_id')
      .notNull()
      .references(() => commerceGstr2bImports.id),
    entryNo: integer('entry_no').notNull(),
    section: text('section').$type<Gstr2bSection>().notNull(),
    docType: text('doc_type').$type<Gstr2bDocType>().notNull(),
    supplierGstin: text('supplier_gstin').notNull(),
    supplierName: text('supplier_name'),
    number: text('number').notNull(),
    numberKey: text('number_key').notNull(),
    docDate: date('doc_date', { mode: 'string' }).notNull(),
    originalNumber: text('original_number'),
    originalDate: date('original_date', { mode: 'string' }),
    invoiceType: text('invoice_type'),
    placeOfSupply: text('place_of_supply'),
    reverseCharge: boolean('reverse_charge').notNull(),
    itcAvailability: text('itc_availability').$type<ItcAvailability>(),
    itcReason: text('itc_reason'),
    valuePaise: paise('value_paise').notNull(),
    taxablePaise: paise('taxable_paise').notNull(),
    igstPaise: paise('igst_paise').notNull(),
    cgstPaise: paise('cgst_paise').notNull(),
    sgstPaise: paise('sgst_paise').notNull(),
    cessPaise: paise('cess_paise').notNull(),
    supplierPeriod: text('supplier_period'),
    supplierFiledOn: date('supplier_filed_on', { mode: 'string' }),
    valueMismatch: boolean('value_mismatch').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.importId, t.entryNo] }),
    check(
      'commerce_gstr2b_entries_ck',
      sql`${t.entryNo} >= 1 and ${t.section} in ('b2b', 'b2ba', 'cdnr', 'cdnra') and ${t.docType} in ('invoice', 'credit_note', 'debit_note') and ${t.supplierGstin} ~ '^[0-9]{2}[A-Z0-9]{13}$' and char_length(${t.number}) between 1 and 40 and char_length(${t.numberKey}) between 1 and 80 and (${t.itcAvailability} is null or ${t.itcAvailability} in ('Y', 'N', 'T')) and ${t.taxablePaise} >= 0 and ${t.igstPaise} >= 0 and ${t.cgstPaise} >= 0 and ${t.sgstPaise} >= 0 and ${t.cessPaise} >= 0`,
    ),
  ],
);
export type Gstr2bEntryRow = typeof commerceGstr2bEntries.$inferSelect;

/** G-F1: a note beside a result's item; the newest per item counts. */
export const commerceGstr2bFollowUps = pgTable(
  'commerce_gstr2b_follow_ups',
  {
    id: text('id').primaryKey(),
    buyerOrgId: text('buyer_org_id').notNull(),
    period: text('period').notNull(),
    itemKey: text('item_key').notNull(),
    outcome: text('outcome').$type<Gstr2bOutcome>().notNull(),
    status: text('status').$type<FollowUpStatus>().notNull(),
    note: text('note'),
    decidedBy: text('decided_by').notNull(),
    decidedAt: ts('decided_at').notNull(),
    requestKey: text('request_key').notNull(),
    requestHash: text('request_hash').notNull(),
  },
  (t) => [
    index('commerce_gstr2b_follow_ups_item_idx').on(t.buyerOrgId, t.period, t.itemKey, t.decidedAt),
    uniqueIndex('commerce_gstr2b_follow_ups_key_uq').on(t.buyerOrgId, t.requestKey),
    check(
      'commerce_gstr2b_follow_ups_ck',
      sql`${t.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and char_length(${t.itemKey}) between 1 and 200 and ${t.outcome} in ('matched', 'mismatch', 'in_2b_only', 'in_books_only') and ${t.status} in ('followed_up', 'accepted') and (${t.note} is null or char_length(${t.note}) between 1 and 500)`,
    ),
  ],
);
export type Gstr2bFollowUp = typeof commerceGstr2bFollowUps.$inferSelect;
