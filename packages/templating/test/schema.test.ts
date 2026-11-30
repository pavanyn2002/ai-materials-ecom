// Variables schemas written by organisations (SVC-10): no user regular expressions, no shared
// ids, a size and depth cap, and a bounded validator cache whoever writes the schema.
import { AppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import {
  cachedValidatorCount,
  checkVariablesSchema,
  MAX_CACHED_VALIDATORS,
  validateVariables,
  VETTED_PATTERNS,
} from '../src/index';

const string = (extra: Record<string, unknown> = {}) => ({ type: 'string', ...extra });
const object = (properties: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  type: 'object',
  properties,
  ...extra,
});
const errorsOf = (schema: unknown) => {
  const check = checkVariablesSchema(schema);
  return check.ok ? [] : check.errors;
};
const codeOf = (fn: () => unknown) => {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof AppError ? error.code : (error as Error).message;
  }
};

const EVIL = object({ x: string({ pattern: '^(a|aa)+$' }) });

describe('organisation schemas (untrusted by default)', () => {
  it('refuses every keyword that would run a regular expression of their own', () => {
    expect(errorsOf(EVIL).join(' ')).toMatch(/pattern/);
    expect(errorsOf(object({}, { patternProperties: { '^a+$': string() } })).join(' ')).toMatch(
      /patternProperties/,
    );
    expect(errorsOf(object({ x: string({ format: 'regex' }) })).join(' ')).toMatch(/regex/);
    // ajv-formats' own `url` check backtracks on long strings.
    expect(errorsOf(object({ x: string({ format: 'url' }) })).join(' ')).toMatch(/url/);
    expect(errorsOf(object({}, { propertyNames: { pattern: '^(a+)+$' } })).join(' ')).toMatch(
      /pattern/,
    );
    // Hidden one level down in a combinator or an array's items, still found.
    expect(checkVariablesSchema({ allOf: [EVIL] }).ok).toBe(false);
    expect(checkVariablesSchema({ type: 'array', items: [EVIL] }).ok).toBe(false);
    expect(
      checkVariablesSchema({ definitions: { evil: EVIL }, $ref: '#/definitions/evil' }).ok,
    ).toBe(false);
  });

  it('allows the vetted patterns and formats platform templates use, so a copy still saves', () => {
    for (const pattern of VETTED_PATTERNS) {
      expect(checkVariablesSchema(object({ x: string({ pattern }) })), pattern).toEqual({
        ok: true,
      });
    }
    const dates = object({
      at: string({ format: 'date-time' }),
      on: string({ format: 'date' }),
      link: string({ format: 'uri' }),
    });
    expect(checkVariablesSchema(dates)).toEqual({ ok: true });
  });

  it('does not mistake variables named like keywords for keywords', () => {
    const schema = object(
      { pattern: string(), $id: string(), format: string() },
      { required: ['pattern', '$id'] },
    );
    expect(checkVariablesSchema(schema)).toEqual({ ok: true });
    expect(validateVariables(schema, { pattern: 'p', $id: 'i' })).toEqual({ ok: true });
  });

  it('refuses $id, $schema and references outside the schema; local references work', () => {
    expect(errorsOf({ $id: 'https://evil.example/s', type: 'object' }).join(' ')).toMatch(/\$id/);
    expect(errorsOf({ $schema: 'http://json-schema.org/draft-07/schema#' }).join(' ')).toMatch(
      /\$schema/,
    );
    expect(errorsOf(object({ x: { $ref: 'https://evil.example/s.json' } })).join(' ')).toMatch(
      /\$ref/,
    );
    const local = {
      definitions: { name: string() },
      ...object({ x: { $ref: '#/definitions/name' } }),
    };
    expect(checkVariablesSchema(local)).toEqual({ ok: true });
    expect(validateVariables(local, { x: 1 }).ok).toBe(false);
  });

  it('refuses uniqueItems, which compares every pair of items', () => {
    expect(errorsOf({ type: 'array', uniqueItems: true }).join(' ')).toMatch(/uniqueItems/);
  });

  it('caps the size and depth of a schema', () => {
    const wide = object(
      Object.fromEntries(Array.from({ length: 2_000 }, (_, n) => [`v${n}`, string()])),
    );
    expect(errorsOf(wide).join(' ')).toMatch(/too large/);
    let deep: Record<string, unknown> = string();
    for (let n = 0; n < 20; n += 1) deep = object({ x: deep });
    expect(errorsOf(deep).join(' ')).toMatch(/too deep/);
    expect(errorsOf('not a schema').join(' ')).toMatch(/object/);
  });

  it('never runs a stored unsafe schema: rendering gets a typed error, not a blocked server', () => {
    const started = Date.now();
    expect(codeOf(() => validateVariables(EVIL, { x: `${'a'.repeat(30)}!` }))).toBe(
      'VARIABLES_SCHEMA_INVALID',
    );
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(codeOf(() => validateVariables({ type: 'nonsense' }, {}))).toBe(
      'VARIABLES_SCHEMA_INVALID',
    );
  });

  it('reports the first problem with variables only', () => {
    const schema = object({ a: string(), b: string() }, { required: ['a', 'b'] });
    const tenant = validateVariables(schema, {});
    const platform = validateVariables(schema, {}, { trust: 'trusted' });
    expect(tenant.ok === false && tenant.errors).toHaveLength(1);
    expect(platform.ok === false && platform.errors).toHaveLength(2);
  });
});

describe('platform schemas (trusted)', () => {
  it('keep patterns and ids, and two schemas with the same $id do not collide', () => {
    expect(checkVariablesSchema(EVIL, { trust: 'trusted' })).toEqual({ ok: true });
    const first = {
      $id: 'https://platform.example/schemas/shared',
      ...object({ a: string() }, { required: ['a'] }),
    };
    const second = {
      $id: 'https://platform.example/schemas/shared',
      ...object({ b: string() }, { required: ['b'] }),
    };
    expect(validateVariables(first, { a: 'x' }, { trust: 'trusted' })).toEqual({ ok: true });
    expect(validateVariables(second, { a: 'x' }, { trust: 'trusted' }).ok).toBe(false);
    expect(validateVariables(second, { b: 'x' }, { trust: 'trusted' })).toEqual({ ok: true });
  });
});

describe('the validator cache', () => {
  it('stays bounded however many different schemas are rendered, and reuses equal ones', () => {
    for (let n = 0; n < MAX_CACHED_VALIDATORS + 300; n += 1) {
      // A fresh object each time, as a schema loaded from the database is.
      const schema = object({ [`v${n}`]: string() }, { required: [`v${n}`] });
      expect(validateVariables(schema, { [`v${n}`]: 'x' }, { trust: 'trusted' }).ok).toBe(true);
    }
    expect(cachedValidatorCount()).toBe(MAX_CACHED_VALIDATORS);
    const again = () => object({ again: string() });
    validateVariables(again(), {});
    const size = cachedValidatorCount();
    validateVariables(again(), {});
    validateVariables(again(), {});
    expect(cachedValidatorCount()).toBe(size);
  });
});
