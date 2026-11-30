import { fileURLToPath } from 'node:url';
import { fakeClock, startPostgres, type FakeClock, type TestPostgres } from '@platform/testing';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createServiceDb,
  idempotencyKeys,
  idempotent,
  migrateService,
  provisionService,
  pruneIdempotencyKeys,
  storedResult,
  type ServiceDb,
} from '../src/index';

const MIGRATIONS = fileURLToPath(new URL('./fixtures/migrations', import.meta.url));

let postgres: TestPostgres;
let service: ServiceDb;
let clock: FakeClock;

beforeAll(async () => {
  postgres = await startPostgres();
  const admin = new pg.Pool({ connectionString: postgres.url });
  await provisionService(admin, { service: 'crm', password: 'pw' });
  await admin.end();
  service = createServiceDb({ connectionString: postgres.urlFor('crm_rw', 'pw'), schema: 'crm' });
  await migrateService(service.db, { schema: 'crm', migrationsFolder: MIGRATIONS });
  clock = fakeClock(new Date('2026-10-14T06:00:00Z'));
}, 120_000);

afterAll(async () => {
  await service?.close();
  await postgres?.stop();
  // Stopping a container takes longer than the default 10 s on a busy shared runner.
}, 60_000);

beforeEach(async () => {
  await service.db.delete(idempotencyKeys);
  await service.db.execute(sql`delete from things`);
});

const KEY = '00000000-0000-4000-8000-000000000001';
const things = async () =>
  (await service.db.execute(sql`select id from things order by id`)).rows.map((r) => r['id']);

/** Work that writes a row, as a booking would, inside the request's transaction. */
const book = (id: string, opts: { key?: string; fail?: boolean; delayMs?: number } = {}) =>
  idempotent(
    service.db,
    { scope: 'bookForLead:usr_1', key: opts.key ?? KEY, request: { slot: '10:00' }, clock },
    async (tx) => {
      await tx.execute(sql`insert into things (id, name) values (${id}, 'booking')`);
      if (opts.delayMs) await new Promise((resolve) => setTimeout(resolve, opts.delayMs));
      if (opts.fail) throw new Error('process died before the commit');
      return { status: 201, body: { bookingId: id } };
    },
  );

describe('idempotent', () => {
  it('runs once per key and replays the first result to a retry or double click', async () => {
    const first = await book('bkg_1');
    const second = await book('bkg_2');
    expect(first).toEqual({ status: 201, body: { bookingId: 'bkg_1' }, replayed: false });
    expect(second).toEqual({ status: 201, body: { bookingId: 'bkg_1' }, replayed: true });
    expect(await things()).toEqual(['bkg_1']);
  });

  it('makes a racing request with the same key wait, then replay the first result', async () => {
    const [a, b] = await Promise.all([book('bkg_a', { delayMs: 200 }), book('bkg_b')]);
    expect([a.body, b.body]).toEqual([{ bookingId: 'bkg_a' }, { bookingId: 'bkg_a' }]);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(await things()).toEqual(['bkg_a']);
  });

  it('commits the work and its result together, so a crash before the commit leaves neither', async () => {
    await expect(book('bkg_lost', { fail: true })).rejects.toThrow('process died');
    expect(await things()).toEqual([]);
    expect(await service.db.select().from(idempotencyKeys)).toEqual([]);
    // The retry, however late, runs afresh: one booking in all.
    clock.advance(60 * 60_000);
    expect(await book('bkg_retry')).toMatchObject({ replayed: false });
    expect(await things()).toEqual(['bkg_retry']);
  });

  it('refuses a key reused for a different request, and a malformed key', async () => {
    await book('bkg_1');
    const reused = idempotent(
      service.db,
      { scope: 'bookForLead:usr_1', key: KEY, request: { slot: '11:00' }, clock },
      async () => ({ status: 201, body: {} }),
    );
    await expect(reused).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED', status: 422 });
    await expect(book('bkg_2', { key: 'short' })).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_INVALID',
    });
  });

  it('finds a finished request’s result before any work, and only for the same request', async () => {
    const lookup = (request: unknown) =>
      storedResult(service.db, { scope: 'bookForLead:usr_1', key: KEY, request });
    expect(await lookup({ slot: '10:00' })).toBeUndefined();
    await book('bkg_1');
    expect(await lookup({ slot: '10:00' })).toEqual({
      status: 201,
      body: { bookingId: 'bkg_1' },
      replayed: true,
    });
    await expect(lookup({ slot: '11:00' })).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
    const withoutKey = await storedResult(service.db, {
      scope: 'bookForLead:usr_1',
      key: undefined,
      request: { slot: '10:00' },
    });
    expect(withoutKey).toBeUndefined();
  });

  it('runs in a transaction without a key, and prunes results after a day', async () => {
    const plain = await idempotent(
      service.db,
      { scope: 's', key: undefined, request: {}, clock },
      async (tx) => {
        await tx.execute(sql`insert into things (id, name) values ('plain', 'x')`);
        return { status: 200, body: 'x' };
      },
    );
    expect(plain).toMatchObject({ replayed: false });
    await book('bkg_1');
    expect(await pruneIdempotencyKeys(service.db, clock)).toBe(0);
    clock.advance(25 * 60 * 60_000);
    expect(await pruneIdempotencyKeys(service.db, clock)).toBe(1);
  });
});
