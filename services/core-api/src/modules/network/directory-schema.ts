// Enquiries sent to a vendor from its public profile (docs/design/public-directory.md §2, TV-04).
// The visitor's name, phone and email are personal data the vendor receives with their consent
// (D4): the phone and email sealed, the phone also as a keyed hash (one open enquiry per number,
// D5) and a masked hint for Ops; none of them is logged or put in audit rows or events.
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import type { EnquiryStatus } from './directory-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const networkDirectoryEnquiries = pgTable(
  'network_directory_enquiries',
  {
    id: text('id').primaryKey(),
    vendorOrgId: text('vendor_org_id').notNull(),
    status: text('status').$type<EnquiryStatus>().notNull(),
    name: text('name').notNull(),
    phoneEnc: text('phone_enc').notNull(),
    phoneHash: text('phone_hash').notNull(),
    phoneHint: text('phone_hint').notNull(),
    emailEnc: text('email_enc'),
    serviceCode: text('service_code'),
    pincode: text('pincode'),
    message: text('message'),
    /** When the visitor agreed to be contacted by the vendor, and the notice shown (D4). */
    contactConsentAt: ts('contact_consent_at').notNull(),
    contactNoticeVersion: text('contact_notice_version').notNull(),
    /** The workspace the vendor started from it (D7). */
    workspaceId: text('workspace_id'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    index('network_directory_enquiries_vendor_idx').on(t.vendorOrgId, t.status, t.createdAt),
    // D5: one open enquiry per vendor and number.
    uniqueIndex('network_directory_enquiries_open_uq')
      .on(t.vendorOrgId, t.phoneHash)
      .where(sql`${t.status} in ('new', 'contacted')`),
    check(
      'network_directory_enquiries_status_ck',
      sql`${t.status} in ('new', 'contacted', 'converted', 'closed')`,
    ),
    check(
      'network_directory_enquiries_converted_ck',
      sql`(${t.status} = 'converted') = (${t.workspaceId} is not null)`,
    ),
    check('network_directory_enquiries_name_ck', sql`char_length(${t.name}) between 2 and 120`),
    check(
      'network_directory_enquiries_message_ck',
      sql`${t.message} is null or char_length(${t.message}) <= 2000`,
    ),
  ],
);

export type DirectoryEnquiry = typeof networkDirectoryEnquiries.$inferSelect;
