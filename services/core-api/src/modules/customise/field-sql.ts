// Custom fields in SQL (docs/design/adaptability.md §6.1, CD-1): the expressions a filter and its
// index share, so the planner matches them; the index names the activation job keeps; and the
// filter conditions. Names come from the registry and from field names checked against FIELD_NAME
// here, never from a request unchecked.
import { createHash } from 'node:crypto';
import type { CustomFieldValue } from '@platform/contracts';
import { sql, type SQL } from 'drizzle-orm';
import { FIELD_NAME, type CustomFieldBody, type FieldType } from './field-kind';

/** How a field is indexed: an expression index on its text or its number, or the GIN alone. */
export type IndexShape = 'text' | 'number' | 'gin' | null;

const NUMBER_TYPES: readonly FieldType[] = ['integer', 'decimal', 'money'];

export function indexShape(type: FieldType): IndexShape {
  if (NUMBER_TYPES.includes(type)) return 'number';
  if (type === 'multiselect') return 'gin';
  if (type === 'long_text' || type === 'attachment') return null;
  return 'text';
}

const checked = (field: string): string => {
  if (!FIELD_NAME.test(field)) throw new Error(`not a field name: ${field}`);
  return field;
};

/**
 * The expression an index is built on and a filter compares, as SQL text. A number is read only
 * where the stored value is a JSON number, so a value a retired field of another type left behind
 * never breaks the index.
 */
export function expressionText(field: string, shape: 'text' | 'number'): string {
  const f = checked(field);
  return shape === 'number'
    ? `(case when jsonb_typeof("custom" -> '${f}') = 'number' then ("custom" ->> '${f}')::numeric end)`
    : `("custom" ->> '${f}')`;
}

/** The activation job's index for a field: `cfx_<table>_<field>_<t|n>`, hashed when too long. */
export function indexName(table: string, field: string, shape: 'text' | 'number'): string {
  const name = `cfx_${table}_${checked(field)}_${shape === 'number' ? 'n' : 't'}`;
  if (name.length <= 63) return name;
  const digest = createHash('sha256').update(name).digest('hex').slice(0, 40);
  return `cfx_${digest}_${shape === 'number' ? 'n' : 't'}`;
}

/** An index of the activation job's as Postgres has it. */
export type IndexState = {
  name: string;
  /** `indisvalid`: false while a concurrent build runs, and after one failed. */
  valid: boolean;
  /** A build of it is running (`pg_stat_progress_create_index`), on this instance or another. */
  building: boolean;
};

/**
 * What the activation job does with an index it finds: keep it, drop it, or leave it alone. An
 * index being built is never dropped (it is invalid until the build ends); one wanted but left
 * invalid by a failed build waits while its build backs off, then is dropped and built again.
 */
export function indexAction(
  index: IndexState,
  wanted: boolean,
  backingOff: boolean,
): 'keep' | 'drop' | 'wait' {
  if (index.building) return 'wait';
  if (wanted && index.valid) return 'keep';
  if (wanted && backingOff) return 'wait';
  return 'drop';
}

/** The first wait after a failed build, and the longest. */
export const INDEX_RETRY_MS = 60_000;
export const INDEX_RETRY_MAX_MS = 60 * 60_000;

/** How long after its `failures`-th failed build an index is tried again: doubling, capped. */
export const indexRetryMs = (failures: number): number =>
  Math.min(INDEX_RETRY_MS * 2 ** Math.max(failures - 1, 0), INDEX_RETRY_MAX_MS);

export const FILTER_OPS = ['eq', 'in', 'gte', 'lte', 'has'] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

export interface FieldFilter {
  field: string;
  op: FilterOp;
  value: CustomFieldValue | CustomFieldValue[];
}

/** Which operators a field takes. */
export function opsOf(body: CustomFieldBody): readonly FilterOp[] {
  const shape = indexShape(body.type);
  if (shape === 'gin') return ['has'];
  if (shape === 'number' || body.type === 'date') return ['eq', 'in', 'gte', 'lte'];
  if (shape === 'text') return ['eq', 'in'];
  return [];
}

/** The text a stored value compares as in the text expression. */
const asText = (value: CustomFieldValue): string =>
  typeof value === 'string' ? value : JSON.stringify(value);

/** One filter's condition, on the same expression as its index. */
export function filterCondition(body: CustomFieldBody, filter: FieldFilter): SQL {
  const shape = indexShape(body.type);
  const values: CustomFieldValue[] = Array.isArray(filter.value) ? filter.value : [filter.value];
  if (shape === 'gin') {
    // Has every option given: containment, which the record type's GIN index serves.
    const doc = JSON.stringify({ [checked(filter.field)]: values });
    return sql`"custom" @> ${doc}::jsonb`;
  }
  if (shape === null) throw new Error(`${body.type} is not filterable`);
  const expression = sql.raw(expressionText(filter.field, shape));
  const one = (v: CustomFieldValue) =>
    shape === 'number' ? sql`${Number(v)}::numeric` : sql`${asText(v)}::text`;
  switch (filter.op) {
    case 'eq':
      return sql`${expression} = ${one(values[0]!)}`;
    case 'in':
      return sql`${expression} in (${sql.join(values.map(one), sql`, `)})`;
    case 'gte':
      return sql`${expression} >= ${one(values[0]!)}`;
    case 'lte':
      return sql`${expression} <= ${one(values[0]!)}`;
    case 'has':
      throw new Error('has is for multiselect fields');
  }
}
