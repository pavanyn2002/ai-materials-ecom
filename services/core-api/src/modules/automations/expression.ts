// An automation's condition (docs/design/adaptability.md §6.3, D-ADAPT-11): a fixed, bounded
// grammar, never a script. `all`, `any` and `not` over comparisons (`eq`, `ne`, `gt`, `gte`, `lt`,
// `lte`, `in`, `contains`, `exists`) of a path into the trigger's facts (`data.*`, the event's
// data; `event.*`, its type and time; `record.*`, the record's core facts and `record.custom.*`
// its custom fields) with a literal. At most 20 operators and 6 levels, checked when parsed, so
// evaluating one is bounded by construction. Pure.
import { z } from 'zod';

export const MAX_OPERATORS = 20;
export const MAX_DEPTH = 6;
export const MAX_LIST = 50;
const MAX_TEXT = 200;

/** A path into the facts: a root, then one to six names. */
export const PATH = /^(data|event|record)(\.[A-Za-z_][A-Za-z0-9_]{0,63}){1,6}$/;
export const PATH_ROOTS = ['data', 'event', 'record'] as const;

export const COMPARISONS = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'contains',
  'exists',
] as const;
export type Comparison = (typeof COMPARISONS)[number];

const Scalar = z.union([z.string().max(MAX_TEXT), z.number().finite(), z.boolean(), z.null()]);
export type Scalar = z.infer<typeof Scalar>;

export type Expr =
  | { all: Expr[] }
  | { any: Expr[] }
  | { not: Expr }
  | { op: Comparison; path: string; value?: Scalar | Scalar[] | undefined };

const Compare = z
  .object({
    op: z.enum(COMPARISONS),
    path: z.string().regex(PATH, 'a path such as data.stageCode or record.custom.plot_area'),
    value: z.union([Scalar, z.array(Scalar).max(MAX_LIST)]).optional(),
  })
  .strict()
  .superRefine((c, ctx) => {
    const wrong = (message: string) => ctx.addIssue({ code: 'custom', path: ['value'], message });
    if (c.op === 'exists') {
      if (c.value !== undefined) wrong('exists takes no value');
    } else if (c.value === undefined) {
      wrong(`${c.op} needs a value`);
    } else if (c.op === 'in' && !Array.isArray(c.value)) {
      wrong('in takes a list');
    } else if (c.op !== 'in' && Array.isArray(c.value)) {
      wrong(`${c.op} takes one value, not a list`);
    }
  });

export const Expr: z.ZodType<Expr> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(Expr).min(1).max(MAX_OPERATORS) }).strict(),
    z.object({ any: z.array(Expr).min(1).max(MAX_OPERATORS) }).strict(),
    z.object({ not: Expr }).strict(),
    Compare,
  ]),
) as z.ZodType<Expr>;

/** Every node is one operator: `all`, `any`, `not` and each comparison. */
export function operatorCount(expr: Expr): number {
  if ('all' in expr) return 1 + expr.all.reduce((n, e) => n + operatorCount(e), 0);
  if ('any' in expr) return 1 + expr.any.reduce((n, e) => n + operatorCount(e), 0);
  if ('not' in expr) return 1 + operatorCount(expr.not);
  return 1;
}

export function depthOf(expr: Expr): number {
  if ('all' in expr) return 1 + Math.max(...expr.all.map(depthOf));
  if ('any' in expr) return 1 + Math.max(...expr.any.map(depthOf));
  if ('not' in expr) return 1 + depthOf(expr.not);
  return 1;
}

/** Every path a condition reads. */
export function pathsOf(expr: Expr): string[] {
  if ('all' in expr) return expr.all.flatMap(pathsOf);
  if ('any' in expr) return expr.any.flatMap(pathsOf);
  if ('not' in expr) return pathsOf(expr.not);
  return [expr.path];
}

/** Why a condition is out of bounds; empty when it fits. */
export function expressionProblems(expr: Expr): string[] {
  const problems: string[] = [];
  const count = operatorCount(expr);
  if (count > MAX_OPERATORS) problems.push(`at most ${MAX_OPERATORS} operators; this has ${count}`);
  const depth = depthOf(expr);
  if (depth > MAX_DEPTH) problems.push(`at most ${MAX_DEPTH} levels; this has ${depth}`);
  return problems;
}

/** The facts a condition reads: plain JSON objects. */
export interface Facts {
  data: Readonly<Record<string, unknown>>;
  event: Readonly<Record<string, unknown>>;
  record: Readonly<Record<string, unknown>> | null;
}

const OWN = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

/** The value at a path; undefined when any step is missing (never a prototype's member). */
export function valueAt(facts: Facts, path: string): unknown {
  const [root, ...names] = path.split('.');
  let current: unknown = facts[root as keyof Facts];
  for (const name of names) {
    if (current === null || typeof current !== 'object' || Array.isArray(current)) return undefined;
    if (!OWN(current, name)) return undefined;
    current = (current as Record<string, unknown>)[name];
  }
  return current;
}

const isScalar = (v: unknown): v is string | number | boolean | null =>
  v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/** Numbers by value, strings in order (ISO times sort as times); nothing else is ordered. */
function order(actual: unknown, wanted: unknown): number | null {
  if (typeof actual === 'number' && typeof wanted === 'number') return actual - wanted;
  if (typeof actual === 'string' && typeof wanted === 'string') {
    return actual < wanted ? -1 : actual > wanted ? 1 : 0;
  }
  return null;
}

function compare(c: Extract<Expr, { op: Comparison }>, actual: unknown): boolean {
  switch (c.op) {
    case 'exists':
      return actual !== undefined && actual !== null;
    case 'eq':
      return isScalar(actual) && actual === c.value;
    case 'ne':
      return !(isScalar(actual) && actual === c.value);
    case 'in':
      return isScalar(actual) && Array.isArray(c.value) && c.value.includes(actual);
    case 'contains':
      if (Array.isArray(actual)) return actual.some((v) => v === c.value);
      return typeof actual === 'string' && typeof c.value === 'string' && actual.includes(c.value);
    default: {
      const sign = order(actual, c.value);
      if (sign === null) return false;
      if (c.op === 'gt') return sign > 0;
      if (c.op === 'gte') return sign >= 0;
      if (c.op === 'lt') return sign < 0;
      return sign <= 0;
    }
  }
}

/** Whether the facts meet the condition; a missing fact makes its comparison false (`ne` true). */
export function evaluate(expr: Expr, facts: Facts): boolean {
  if ('all' in expr) return expr.all.every((e) => evaluate(e, facts));
  if ('any' in expr) return expr.any.some((e) => evaluate(e, facts));
  if ('not' in expr) return !evaluate(expr.not, facts);
  return compare(expr, valueAt(facts, expr.path));
}
