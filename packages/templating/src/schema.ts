// JSON Schemas for template variables (docs/design/templates.md §3). Platform schemas are trusted;
// a schema an organisation or a person wrote is untrusted: it may not run a regular expression of
// its own, name an id or reach outside itself, and its size and depth are capped (SVC-10). Each
// schema compiles on its own Ajv instance, so nothing is shared between tenants, and compiled
// validators live in a bounded cache keyed by the schema's content.
import { createHash } from 'node:crypto';
import { AppError } from '@platform/kernel';
import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';

/** `trusted` for the platform's own templates; anything an organisation or person wrote is not. */
export type SchemaTrust = 'trusted' | 'untrusted';

export interface SchemaOptions {
  /** Defaults to `untrusted`. */
  trust?: SchemaTrust | undefined;
}

export type Check = { ok: true } | { ok: false; errors: string[] };

/**
 * The only `pattern`s an untrusted schema may use: anchored, linear-time, and the ones platform
 * templates use, so duplicating a platform template into an organisation keeps working.
 */
export const VETTED_PATTERNS: readonly string[] = ['^\\d+$', '^-?\\d+$', '^\\d{6}$', '^\\d{1,15}$'];

/**
 * The only `format`s an untrusted schema may use: each runs in linear time on long strings. Not
 * `regex` (a regular expression of the author's) nor `url` (its own check backtracks: 37 s on a
 * 200 KB string).
 */
export const VETTED_FORMATS: readonly string[] = [
  'date',
  'date-time',
  'time',
  'duration',
  'email',
  'hostname',
  'ipv4',
  'ipv6',
  'uri',
  'uri-reference',
  'uuid',
];

/** Compiled validators kept at once; the least recently used one goes first. */
export const MAX_CACHED_VALIDATORS = 256;
/** An untrusted schema's size as JSON, in characters, and its nesting. */
export const MAX_SCHEMA_CHARS = 16 * 1024;
export const MAX_SCHEMA_DEPTH = 16;

// Keywords whose value is data, not a schema: never searched for keywords.
const DATA_KEYWORDS = new Set([
  'const',
  'default',
  'description',
  'enum',
  'examples',
  'required',
  'title',
  'type',
  '$comment',
]);
// Keywords whose value maps names to schemas: the names are not keywords.
const NAMED_SCHEMAS = new Set(['properties', 'definitions', '$defs', 'dependencies']);
// Untrusted schemas may not use these at all.
const REFUSED = new Map<string, string>([
  ['patternProperties', 'runs a regular expression of its own'],
  ['uniqueItems', 'compares every pair of items'],
]);
// Of the `$` keywords, an untrusted schema may use only these.
const DOLLAR_ALLOWED = new Set(['$ref', '$defs', '$comment']);

/** Every reason an untrusted schema is refused, with the JSON pointer of each. */
function untrustedProblems(schema: unknown, json: string): string[] {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) {
    return ['(root) must be an object'];
  }
  if (json.length > MAX_SCHEMA_CHARS) {
    return [`(root) is too large: at most ${MAX_SCHEMA_CHARS} characters`];
  }
  const problems: string[] = [];
  const visit = (node: unknown, path: string, depth: number): void => {
    if (depth > MAX_SCHEMA_DEPTH) {
      problems.push(`${path || '(root)'} is too deep: at most ${MAX_SCHEMA_DEPTH} levels`);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, `${path}/${index}`, depth + 1));
      return;
    }
    if (typeof node !== 'object' || node === null) return;
    for (const [key, value] of Object.entries(node)) {
      const at = `${path}/${key}`;
      const refusal = keywordProblem(key, value);
      if (refusal) problems.push(`${at} ${refusal}`);
      else if (NAMED_SCHEMAS.has(key) && typeof value === 'object' && value !== null) {
        for (const [name, child] of Object.entries(value)) {
          visit(child, `${at}/${name}`, depth + 2);
        }
      } else if (!DATA_KEYWORDS.has(key)) visit(value, at, depth + 1);
    }
  };
  visit(schema, '', 1);
  return problems;
}

/** Why one keyword of an untrusted schema is refused, or null when it is allowed. */
function keywordProblem(key: string, value: unknown): string | null {
  const refused = REFUSED.get(key);
  if (refused) return `is not allowed: it ${refused}`;
  if (key === '$ref') {
    return typeof value === 'string' && value.startsWith('#')
      ? null
      : 'must point inside this schema (start with #)';
  }
  if (key.startsWith('$') && !DOLLAR_ALLOWED.has(key)) return 'is not allowed';
  if (key === 'pattern' && !VETTED_PATTERNS.includes(value as string)) {
    return `must be one of ${VETTED_PATTERNS.join(', ')}`;
  }
  if (key === 'format' && !VETTED_FORMATS.includes(value as string)) {
    return `${String(value)} is not allowed: use one of ${VETTED_FORMATS.join(', ')}`;
  }
  return null;
}

// Checks schemas against the JSON Schema meta-schema; that compiles once, whatever is checked.
const meta = new Ajv({ strict: true, allErrors: true });
addFormats.default(meta);

/** A fresh instance per schema: no shared ids, and nothing kept once the validator goes. */
function compile(schema: object, trust: SchemaTrust): ValidateFunction {
  const ajv = new Ajv({
    strict: true,
    allErrors: trust === 'trusted',
    addUsedSchema: false,
    validateSchema: false,
  });
  addFormats.default(ajv);
  return ajv.compile(schema);
}

const cache = new Map<string, ValidateFunction>();

/** A validator from the cache, refreshed as most recently used. */
function cached(key: string): ValidateFunction | undefined {
  const validate = cache.get(key);
  if (validate) {
    cache.delete(key);
    cache.set(key, validate);
  }
  return validate;
}

function remember(key: string, validate: ValidateFunction): void {
  cache.set(key, validate);
  if (cache.size > MAX_CACHED_VALIDATORS) cache.delete(cache.keys().next().value as string);
}

/** How many compiled validators are cached (for tests and metrics). */
export const cachedValidatorCount = (): number => cache.size;

const describe = (errors: ErrorObject[] | null | undefined): string[] =>
  (errors ?? []).map((error) =>
    `${error.instancePath || '(root)'} ${error.message ?? 'is invalid'}`.trim(),
  );

type Prepared = { ok: true; validate: ValidateFunction } | { ok: false; errors: string[] };

/** The schema's validator, from the cache or checked and compiled now. */
function prepare(schema: unknown, trust: SchemaTrust): Prepared {
  const json = JSON.stringify(schema) ?? '';
  const key = `${trust}:${createHash('sha256').update(json).digest('hex')}`;
  const hit = cached(key);
  if (hit) return { ok: true, validate: hit };
  if (trust === 'untrusted') {
    const problems = untrustedProblems(schema, json);
    if (problems.length > 0) return { ok: false, errors: problems };
  }
  if (typeof schema !== 'object' || schema === null) {
    return { ok: false, errors: ['(root) must be an object'] };
  }
  try {
    if (!meta.validateSchema(schema)) return { ok: false, errors: describe(meta.errors) };
    const validate = compile(schema, trust);
    remember(key, validate);
    return { ok: true, validate };
  } catch (error) {
    return { ok: false, errors: [(error as Error).message] };
  }
}

/** Whether a JSON Schema for template variables is valid, and safe for who wrote it. */
export function checkVariablesSchema(schema: unknown, options: SchemaOptions = {}): Check {
  const prepared = prepare(schema, options.trust ?? 'untrusted');
  return prepared.ok ? { ok: true } : prepared;
}

/**
 * Whether variables match their template's schema. A schema that is not valid, or not safe for
 * who wrote it (one saved before these checks), throws `VARIABLES_SCHEMA_INVALID` instead.
 */
export function validateVariables(
  schema: unknown,
  variables: unknown,
  options: SchemaOptions = {},
): Check {
  const prepared = prepare(schema, options.trust ?? 'untrusted');
  if (!prepared.ok) {
    throw new AppError(
      'VARIABLES_SCHEMA_INVALID',
      422,
      'The template’s variables schema cannot be used; save it again with a valid schema.',
      { errors: prepared.errors },
    );
  }
  const { validate } = prepared;
  return validate(variables) ? { ok: true } : { ok: false, errors: describe(validate.errors) };
}
