// Vendor-led project workspaces (docs/design/vendor-workspaces.md §2, TV-02). The client's name is
// the vendor's own record of its client (personal data, never logged); the contact is a keyed hash
// and a masked hint only (W4). The link's token is kept as its SHA-256 (W2).
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { WorkspaceSource } from './rules';
import type { ProjectRequest } from './schema';
import { projects } from './schema';
import type { WorkspaceStatus } from './workspace-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const projectWorkspaces = pgTable(
  'project_workspaces',
  {
    id: text('id').primaryKey(),
    vendorOrgId: text('vendor_org_id').notNull(),
    status: text('status').$type<WorkspaceStatus>().notNull(),
    serviceCode: text('service_code').notNull(),
    /** The request the project is made with when the client joins (projects.md Q3). */
    request: jsonb('request').$type<ProjectRequest>().notNull(),
    clientName: text('client_name').notNull(),
    contactKind: text('contact_kind').$type<'phone' | 'email'>().notNull(),
    contactHash: text('contact_hash').notNull(),
    contactHint: text('contact_hint').notNull(),
    escrow: boolean('escrow').notNull(),
    /** A toolkit quote the client accepted, when the workspace was made from one (V6). */
    toolkitQuoteId: text('own_quote_id'),
    /**
     * How the client came (public-directory.md D7, D8): the vendor's own (`vendor_brought`), or
     * an enquiry through the directory (`directory`), which the project made then carries.
     */
    source: text('source').$type<WorkspaceSource>().notNull().default('vendor_brought'),
    /** The directory enquiry it was started from (D7). */
    directoryEnquiryId: text('directory_enquiry_id'),
    tokenHash: text('token_hash'),
    tokenExpiresAt: ts('token_expires_at'),
    projectId: text('project_id').references(() => projects.id),
    joinedBy: text('joined_by'),
    joinedAt: ts('joined_at'),
    activatedBy: text('activated_by'),
    activatedAt: ts('activated_at'),
    withdrawnAt: ts('withdrawn_at'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    index('project_workspaces_vendor_idx').on(t.vendorOrgId, t.status),
    uniqueIndex('project_workspaces_token_uq').on(t.tokenHash),
    uniqueIndex('project_workspaces_project_uq').on(t.projectId),
    // D7: one live workspace per directory enquiry; a withdrawn one frees it.
    uniqueIndex('project_workspaces_enquiry_uq')
      .on(t.directoryEnquiryId)
      .where(sql`${t.status} <> 'withdrawn'`),
    check(
      'project_workspaces_source_ck',
      sql`${t.source} in ('vendor_brought', 'directory')
        and (${t.source} = 'directory') = (${t.directoryEnquiryId} is not null)`,
    ),
    check(
      'project_workspaces_status_ck',
      sql`${t.status} in ('invited', 'joined', 'active', 'withdrawn')`,
    ),
    check('project_workspaces_contact_ck', sql`${t.contactKind} in ('phone', 'email')`),
    check(
      'project_workspaces_joined_ck',
      sql`(${t.status} in ('joined', 'active')) = (${t.projectId} is not null)`,
    ),
    check(
      'project_workspaces_active_ck',
      sql`(${t.status} = 'active') = (${t.activatedAt} is not null)`,
    ),
    check('project_workspaces_name_ck', sql`char_length(${t.clientName}) between 1 and 120`),
  ],
);

export type ProjectWorkspace = typeof projectWorkspaces.$inferSelect;
