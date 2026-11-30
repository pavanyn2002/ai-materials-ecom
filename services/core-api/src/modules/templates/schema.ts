// Templates tables. core-api has one schema (`core_api`); module tables keep their own names and
// only this module touches them (lint-enforced, ADR-0007).
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { TemplateType } from './types';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const templates = pgTable(
  'templates',
  {
    id: text('id').primaryKey(),
    type: text('type').$type<TemplateType>().notNull(),
    /** Stable machine key, e.g. `otp.login`; unique per owner. */
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    ownerKind: text('owner_kind').$type<'platform' | 'org' | 'user'>().notNull(),
    /** Empty for platform templates, so the unique index works without NULL semantics. */
    ownerId: text('owner_id').notNull(),
    latestVersion: integer('latest_version').notNull(),
    publishedVersion: integer('published_version'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    /**
     * A platform template Ops offer on the Pro plan only (pro-subscription.md §1): usable and
     * copied by Pro businesses; locked for the rest. Meaningless on an organisation's own.
     */
    advanced: boolean('advanced').notNull().default(false),
  },
  (t) => [uniqueIndex('templates_owner_key_uq').on(t.ownerKind, t.ownerId, t.key)],
);

/** A template version's states: a draft until published, then frozen (R3-42 types responses from it). */
export const TEMPLATE_VERSION_STATUSES = ['draft', 'published'] as const;
export type TemplateVersionStatus = (typeof TEMPLATE_VERSION_STATUSES)[number];

export const templateVersions = pgTable(
  'template_versions',
  {
    id: text('id').primaryKey(),
    templateId: text('template_id')
      .notNull()
      .references(() => templates.id),
    version: integer('version').notNull(),
    content: jsonb('content').$type<Record<string, unknown>>().notNull(),
    variablesSchema: jsonb('variables_schema').$type<Record<string, unknown>>().notNull(),
    /** Published versions never change. */
    status: text('status').$type<TemplateVersionStatus>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    publishedAt: ts('published_at'),
  },
  (t) => [uniqueIndex('template_versions_template_version_uq').on(t.templateId, t.version)],
);
