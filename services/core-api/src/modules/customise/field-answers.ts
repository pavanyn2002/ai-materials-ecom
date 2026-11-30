// Custom fields' order, answers and their history (docs/design/adaptability.md §6.1.3; TP-20):
// fields in their display order; the rows an answer leaves (the revision it was
// given under, who gave it and when, and its value only where the audit would keep it); when the
// customer may still change their answers; and the history and pins as each reader may see them.
// Pure.
import type { CustomFieldValue } from '@platform/contracts';
import type { AnswerBy, AnswerChange } from './answer-schema';
import { DEFAULT_POSITION, type CustomRecordType, type PersonalData } from './field-kind';
import { valueProblem, type FieldDef } from './field-values';

/**
 * A field's place: its `position` (bodies activated before TP-20 have none: the default), then its
 * key, so equal positions keep one stable order.
 */
export const positionOf = (def: FieldDef): number =>
  (def.body as { position?: number }).position ?? DEFAULT_POSITION;

export const byPosition = (a: FieldDef, b: FieldDef): number =>
  positionOf(a) - positionOf(b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** Fields in their display order (a new list). */
export const inDisplayOrder = (defs: readonly FieldDef[]): FieldDef[] => [...defs].sort(byPosition);

/**
 * G8: whether the record's customer may still change their answers in this state (a project
 * before its contract, a quick job before its professional accepts it); records without a
 * cut-off take changes in any state.
 */
export const customerMayEdit = (record: CustomRecordType, state: string): boolean => {
  const states = record.customerEditStates ?? null;
  return states === null || states.includes(state);
};

/** One answer as stored (`custom_field_answers`), before its id is given. */
export interface AnswerRow {
  recordType: string;
  recordId: string;
  field: string;
  itemId: string;
  revision: number;
  change: AnswerChange;
  value: unknown;
  personalData: PersonalData;
  byKind: AnswerBy;
  byId: string | null;
  at: Date;
}

/**
 * The rows a write leaves: one per field it changed, pinned to the revision in force, with the
 * value only where §6.1.1's audit keeps it (a field holding no personal data), so the history
 * never holds what erasure must reach.
 */
export function answerRows(input: {
  recordType: string;
  recordId: string;
  changed: readonly FieldDef[];
  next: Readonly<Record<string, unknown>>;
  by: AnswerBy;
  byId: string | null;
  at: Date;
}): AnswerRow[] {
  return input.changed.map((def) => {
    const value = input.next[def.field];
    const change: AnswerChange = value === undefined || value === null ? 'cleared' : 'set';
    return {
      recordType: input.recordType,
      recordId: input.recordId,
      field: def.field,
      itemId: def.itemId,
      revision: def.revision,
      change,
      value: change === 'set' && def.body.personalData === 'none' ? value : null,
      personalData: def.body.personalData,
      byKind: input.by,
      byId: input.byId,
      at: input.at,
    };
  });
}

/** A stored answer row as the readers' rules take it. */
export interface StoredAnswer {
  field: string;
  itemId: string;
  revision: number;
  change: AnswerChange;
  value: unknown;
  byKind: AnswerBy;
  byId: string | null;
  at: Date;
}

/** One change in a record's answers, as its reader sees it. */
export interface HistoryEntry {
  field: string;
  /** The field's label now. */
  label: string;
  itemId: string;
  revision: number;
  at: string;
  by: AnswerBy;
  /** Who, by id: for staff only; a customer or vendor never sees a person's id. */
  byId: string | null;
  change: AnswerChange;
  /** The value set, where the field holds no personal data (now and when it was given). */
  value: CustomFieldValue;
  /** A value was set but is not shown: the field holds personal data, so only "changed" is kept. */
  redacted: boolean;
}

/**
 * The history a reader sees (G8): only changes to fields they read on the record now; a value only
 * while the field in force holds no personal data and the value still fits it (a field raised to
 * personal since, or changed in type after a deletion, shows "changed"); a person's id only for
 * staff.
 */
export function historyFor(
  rows: readonly StoredAnswer[],
  readable: readonly FieldDef[],
  reader: 'staff' | 'party',
): HistoryEntry[] {
  const byField = new Map(readable.map((d) => [d.field, d]));
  return rows.flatMap((row) => {
    const def = byField.get(row.field);
    if (!def) return [];
    const shown =
      row.change === 'set' &&
      def.body.personalData === 'none' &&
      row.value !== null &&
      row.value !== undefined &&
      valueProblem(def.body, row.value) === null;
    return [
      {
        field: row.field,
        label: def.body.label,
        itemId: row.itemId,
        revision: row.revision,
        at: row.at.toISOString(),
        by: row.byKind,
        byId: reader === 'staff' ? row.byId : null,
        change: row.change,
        value: shown ? (row.value as CustomFieldValue) : null,
        redacted: row.change === 'set' && !shown,
      },
    ];
  });
}

/** The revision an answer was given under, for Ops (G6). */
export interface AnsweredUnder {
  itemId: string;
  revision: number;
  at: string;
  /** The definition changed since the answer was given (a newer revision is in force). */
  editedSince: boolean;
  /** The field's label when the answer was given, when it differs from today's. */
  labelThen: string | null;
}

/**
 * G6: each answered field's pin (its newest answer row), for the fields the staff member reads that
 * hold a value; `labelAt` reads the answered revision's label from the register's history.
 */
export function answeredUnder(
  latest: readonly StoredAnswer[],
  readable: readonly FieldDef[],
  values: Readonly<Record<string, unknown>>,
  labelAt: (def: FieldDef, pin: StoredAnswer) => string | null,
): Record<string, AnsweredUnder> {
  const pins = new Map(latest.map((r) => [r.field, r]));
  const out: Record<string, AnsweredUnder> = {};
  for (const def of readable) {
    const pin = pins.get(def.field);
    if (!pin || values[def.field] === undefined) continue;
    const editedSince = pin.itemId !== def.itemId || pin.revision !== def.revision;
    const then = editedSince ? labelAt(def, pin) : null;
    out[def.field] = {
      itemId: pin.itemId,
      revision: pin.revision,
      at: pin.at.toISOString(),
      editedSince,
      labelThen: then !== null && then !== def.body.label ? then : null,
    };
  }
  return out;
}
