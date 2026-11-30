// Custom fields' answers (docs/design/adaptability.md §6.1.3; TP-20): one row
// each time a field's value on a record is set or cleared, written in the same transaction as the
// value. The newest row of a field is the revision its answer was given under (the pin); the rows
// together are the field's history, shown to the record's customer and to Ops. A row keeps the value
// only for a field holding no personal data (§6.1.1's audit rule); erasure and a deleted field's purge
// may later clear it. Never otherwise changed or deleted (migration 0156's trigger).
import { sql } from 'drizzle-orm';
import { check, customType, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import type { PersonalData } from './field-kind';

/** jsonb as the driver parses it (see schema.ts). */
const jsonValue = customType<{ data: unknown; driverData: unknown }>({
  dataType: () => 'jsonb',
  toDriver: (value) => JSON.stringify(value),
});

/** Who gave an answer. */
export const ANSWER_BY = ['customer', 'vendor', 'staff', 'system'] as const;
export type AnswerBy = (typeof ANSWER_BY)[number];

/** What happened to the value. */
export const ANSWER_CHANGE = ['set', 'cleared'] as const;
export type AnswerChange = (typeof ANSWER_CHANGE)[number];

export const customFieldAnswers = pgTable(
  'custom_field_answers',
  {
    id: text('id').primaryKey(),
    /** The record type (a table in src/custom-records.ts) and the record's id. */
    recordType: text('record_type').notNull(),
    recordId: text('record_id').notNull(),
    /** The field's name within its record type. */
    field: text('field').notNull(),
    /** The definition's revision the answer was given under (`config_items`). */
    itemId: text('item_id').notNull(),
    revision: integer('revision').notNull(),
    change: text('change').$type<AnswerChange>().notNull(),
    /** The value, for a field holding no personal data that was set; null otherwise. */
    value: jsonValue('value'),
    /** The field's tag when the answer was given. */
    personalData: text('personal_data').$type<PersonalData>().notNull(),
    byKind: text('by_kind').$type<AnswerBy>().notNull(),
    /** The person (a user or staff id); null for the system. */
    byId: text('by_id'),
    at: timestamp('at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('custom_field_answers_record_idx').on(t.recordType, t.recordId, t.field, t.at),
    check(
      'custom_field_answers_ck',
      sql`${t.recordType} ~ '^[a-z][a-z0-9_]{1,39}$'
        and ${t.field} ~ '^[a-z][a-z0-9_]{1,31}$'
        and ${t.revision} >= 1
        and ${t.change} in ('set', 'cleared')
        and ${t.personalData} in ('none', 'direct', 'sensitive')
        and ${t.byKind} in ('customer', 'vendor', 'staff', 'system')
        and (${t.byId} is null or char_length(${t.byId}) between 1 and 64)
        and (${t.value} is null or (${t.change} = 'set' and ${t.personalData} = 'none'))
        and (${t.value} is null or octet_length(${t.value}::text) <= 16384)`,
    ),
  ],
);

export type CustomFieldAnswer = typeof customFieldAnswers.$inferSelect;
