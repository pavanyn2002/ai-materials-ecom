// A vendor's AI-drafted quote on one project (docs/design/ai-quote-drafts.md §2): the lines it
// edits until it sends them as a quote version, or discards them. The transcript is the vendor's
// own words and may name people: never logged or audited, and cleared once the draft is closed.
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { projects } from './schema';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export type QuoteDraftStatus = 'open' | 'sent' | 'discarded';

/** A line as the vendor edits it: a work item and a fixed quantity; its rate is the library's. */
export interface DraftLine {
  workItemId: string;
  quantity: string;
  description?: string | undefined;
  specs?: Partial<Record<'material' | 'brand' | 'finish', string>> | undefined;
}

export interface DraftSection {
  title: string;
  room?: string | undefined;
  lines: DraftLine[];
}

export interface DraftContent {
  sections: DraftSection[];
  notes?: string | undefined;
}

export type DroppedReason = 'work_item_unknown' | 'rate_unknown' | 'quantity_invalid';

/** A line of the model's answer the server left out (Q1, Q2), as the vendor is told. */
export interface DroppedLine {
  section: string;
  /** The id the model gave (`W3`), never resolved to anything. */
  workItem: string;
  description: string | null;
  reason: DroppedReason;
}

export type VoiceNoteOutcome = 'none' | 'transcribed' | 'unavailable' | 'failed';

/** What a draft was made from: counts only. */
export interface DraftInputs {
  photos: number;
  photosUsed: number;
  measurements: number;
  voiceNote: VoiceNoteOutcome;
}

export const projectQuoteDrafts = pgTable(
  'project_quote_drafts',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    vendorOrgId: text('vendor_org_id').notNull(),
    status: text('status').$type<QuoteDraftStatus>().notNull(),
    content: jsonb('content').$type<DraftContent>().notNull(),
    dropped: jsonb('dropped').$type<DroppedLine[]>().notNull(),
    inputs: jsonb('inputs').$type<DraftInputs>().notNull(),
    transcript: text('transcript'),
    /** The model's advice to the vendor (what to check); never part of the quote. */
    aiNotes: text('ai_notes'),
    /** The AI gateway call it began as, with its model and prompt version (R2 §5.1). */
    aiCallId: text('ai_call_id'),
    aiModel: text('ai_model'),
    aiPromptVersion: text('ai_prompt_version'),
    /** The quote version it became (`pqt_…`). */
    sentQuoteId: text('sent_quote_id'),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // §2: one open draft per project and organisation.
    uniqueIndex('project_quote_drafts_open_uq')
      .on(t.projectId, t.vendorOrgId)
      .where(sql`${t.status} = 'open'`),
    index('project_quote_drafts_project_idx').on(t.projectId, t.vendorOrgId, t.createdAt),
    uniqueIndex('project_quote_drafts_ai_call_uq')
      .on(t.aiCallId)
      .where(sql`${t.aiCallId} is not null`),
    check(
      'project_quote_drafts_ck',
      sql`${t.status} in ('open', 'sent', 'discarded') and ${t.version} >= 1
        and jsonb_typeof(${t.content}) = 'object'
        and jsonb_typeof(${t.dropped}) = 'array'
        and jsonb_typeof(${t.inputs}) = 'object'
        and (${t.status} = 'sent') = (${t.sentQuoteId} is not null)
        and (${t.status} = 'open' or ${t.transcript} is null)
        and (${t.transcript} is null or char_length(${t.transcript}) <= 4000)
        and (${t.aiNotes} is null or char_length(${t.aiNotes}) <= 1000)
        and (${t.aiCallId} is null) = (${t.aiModel} is null)
        and (${t.aiCallId} is null) = (${t.aiPromptVersion} is null)`,
    ),
  ],
);

export type QuoteDraft = typeof projectQuoteDrafts.$inferSelect;
