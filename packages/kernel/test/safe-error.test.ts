import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { AppError, scrubError, scrubErrorText } from '../src';
import { createLogger } from '../src/logger';

/** The shape node-postgres gives a server error. */
function pgError(message: string, fields: Record<string, unknown>) {
  return Object.assign(new Error(message), { name: 'error', severity: 'ERROR', ...fields });
}

/** The shape drizzle-orm 0.45 gives a failed query: every bound value in the message. */
function drizzleError(cause: Error) {
  const params = ['led_01M4T000000000000000000001', 'Priya Rao', 'Two bathrooms before Diwali'];
  const query = 'insert into "crm_leads" ("id", "name", "brief") values ($1, $2, $3)';
  return Object.assign(
    new Error(`Failed query: ${query}\nparams: ${params.join(',')}`, { cause }),
    {
      name: 'DrizzleQueryError',
      query,
      params,
    },
  );
}

const unique = () =>
  pgError('duplicate key value violates unique constraint "crm_leads_open_phone_uq"', {
    code: '23505',
    constraint: 'crm_leads_open_phone_uq',
    table: 'crm_leads',
    schema: 'core_api',
    detail: 'Key (phone_hash)=(9f2c…) already exists.',
    routine: '_bt_check_unique',
  });

const SECRETS = ['Priya Rao', 'Diwali', '9f2c', 'Failing row', 'abc-not-a-number'];

describe('scrubError', () => {
  it('keeps the query, the code and the constraint, and drops every value', () => {
    const original = drizzleError(unique());
    const safe = scrubError(original);
    expect(safe.message).toBe(
      'Failed query: insert into "crm_leads" ("id", "name", "brief") values ($1, $2, $3)',
    );
    expect(safe).toMatchObject({ name: 'DrizzleQueryError', paramCount: 3 });
    expect(safe.cause).toMatchObject({
      code: '23505',
      constraint: 'crm_leads_open_phone_uq',
      table: 'crm_leads',
    });
    const text = JSON.stringify({
      ...safe,
      stack: safe.stack,
      cause: { ...(safe.cause as object), message: (safe.cause as Error).message },
    });
    for (const secret of SECRETS) expect(text).not.toContain(secret);
    // The original is untouched.
    expect(original.message).toContain('Priya Rao');
  });

  it('masks values quoted in PostgreSQL messages but keeps object names', () => {
    const safe = scrubError(
      pgError('invalid input syntax for type integer: "abc-not-a-number"', {
        code: '22P02',
        routine: 'pg_strtoint32_safe',
      }),
    );
    expect(safe.message).toBe('invalid input syntax for type integer: "[redacted]"');
    const check = scrubError(
      pgError('new row for relation "crm_leads" violates check constraint "status_ck"', {
        code: '23514',
        detail: 'Failing row contains (led_1, Priya Rao).',
      }),
    );
    expect(check.message).toBe(
      'new row for relation "crm_leads" violates check constraint "status_ck"',
    );
    expect(check).not.toHaveProperty('detail');
  });

  it('cleans a wrapped error’s cause and keeps its class and fields', () => {
    const wrapped = new AppError('INTERNAL', 500, 'Lead could not be saved.');
    Object.defineProperty(wrapped, 'cause', { value: drizzleError(unique()), enumerable: false });
    const safe = scrubError(wrapped);
    expect(safe).toBeInstanceOf(AppError);
    expect(safe).toMatchObject({ code: 'INTERNAL', status: 500 });
    expect((safe.cause as Error).message).not.toContain('Priya Rao');
  });

  it('returns other values and clean errors as they are', () => {
    const clean = new Error('plain');
    expect(scrubError(clean)).toBe(clean);
    expect(scrubError('text')).toBe('text');
    expect(scrubErrorText('x\nparams: a,b\ny')).toBe('x\nparams: [redacted]\ny');
  });
});

describe('the logger', () => {
  it('writes database errors without their values, under err or error', () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const logger = createLogger({ service: 'core-api', destination: stream });
    logger.error({ err: drizzleError(unique()) }, 'unhandled error');
    logger.error({ error: drizzleError(unique()) }, 'event handling failed');
    for (const line of lines) {
      for (const secret of SECRETS) expect(line).not.toContain(secret);
      expect(line).toContain('crm_leads_open_phone_uq');
      expect(line).toContain('23505');
    }
  });
});
