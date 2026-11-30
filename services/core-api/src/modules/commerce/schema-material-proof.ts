// Proof of material authenticity (docs/design/material-proof.md §2; TP-06): the test
// certificates a seller attaches to an order, each one file of its own, and the buying side's
// checks of them, kept as written (a trigger). No personal data beyond the ids of who acted and a
// checker's note about the goods. Migration 0221.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { CertificateKind, CheckerKind, CheckOutcome } from './material-proof-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const commerceMaterialCertificates = pgTable(
  'commerce_material_certificates',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    /** The order lines it covers (P1). */
    lineNos: integer('line_nos').array().notNull(),
    kind: text('kind').$type<CertificateKind>().notNull(),
    issuer: text('issuer').notNull(),
    number: text('number').notNull(),
    /** Batch, heat or lot number; for cement, the week of manufacture. */
    batch: text('batch').notNull(),
    /** `YYYY-MM-DD`; null when the document gives none. */
    issuedOn: date('issued_on'),
    /** A `material_certificate` upload of the seller's own organisation; one per certificate. */
    fileId: text('file_id').notNull(),
    requestKey: text('request_key').notNull(),
    requestHash: text('request_hash').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    withdrawnAt: ts('withdrawn_at'),
    withdrawnBy: text('withdrawn_by'),
    withdrawReason: text('withdraw_reason'),
  },
  (t) => [
    index('commerce_material_certificates_order_idx').on(t.orderId),
    uniqueIndex('commerce_material_certificates_file_uq').on(t.fileId),
    uniqueIndex('commerce_material_certificates_key_uq').on(t.sellerOrgId, t.requestKey),
    check(
      'commerce_material_certificates_ck',
      sql`${t.kind} in ('mill_test', 'cement_test', 'lab_report', 'bis_licence', 'maker_certificate')
        and cardinality(${t.lineNos}) between 1 and 100
        and char_length(${t.issuer}) between 2 and 120
        and char_length(${t.number}) between 1 and 60
        and char_length(${t.batch}) between 1 and 60
        and ((${t.withdrawnAt} is null) = (${t.withdrawnBy} is null)
          and (${t.withdrawnAt} is null) = (${t.withdrawReason} is null))`,
    ),
  ],
);
export type MaterialCertificate = typeof commerceMaterialCertificates.$inferSelect;

export const commerceCertificateChecks = pgTable(
  'commerce_certificate_checks',
  {
    id: text('id').primaryKey(),
    certificateId: text('certificate_id')
      .notNull()
      .references(() => commerceMaterialCertificates.id),
    orderId: text('order_id').notNull(),
    outcome: text('outcome').$type<CheckOutcome>().notNull(),
    /** The batch read on the goods; null when not read. */
    batchSeen: text('batch_seen'),
    documentSeen: boolean('document_seen').notNull(),
    /** The brand or ISI marking seen on the goods. */
    markingSeen: boolean('marking_seen').notNull(),
    note: text('note'),
    checkerKind: text('checker_kind').$type<CheckerKind>().notNull(),
    /** The business that checked; null for a person's own order. */
    checkerOrgId: text('checker_org_id'),
    checkedBy: text('checked_by').notNull(),
    checkedAt: ts('checked_at').notNull(),
    requestKey: text('request_key').notNull(),
    requestHash: text('request_hash').notNull(),
  },
  (t) => [
    index('commerce_certificate_checks_certificate_idx').on(t.certificateId, t.checkedAt),
    uniqueIndex('commerce_certificate_checks_key_uq').on(t.checkedBy, t.requestKey),
    check(
      'commerce_certificate_checks_ck',
      sql`${t.outcome} in ('matches', 'mismatch')
        and (${t.checkerKind} = 'customer') = (${t.checkerOrgId} is null)
        and ${t.checkerKind} in ('customer', 'business')
        and (${t.batchSeen} is null or char_length(${t.batchSeen}) between 1 and 60)
        and (${t.note} is null or char_length(${t.note}) between 1 and 500)
        and (${t.outcome} = 'matches' or ${t.note} is not null)`,
    ),
  ],
);
export type CertificateCheck = typeof commerceCertificateChecks.$inferSelect;
