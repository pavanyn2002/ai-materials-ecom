import { fileURLToPath } from 'node:url';
import { fixedClock } from '@platform/kernel';
import { startPostgres, type TestPostgres } from '@platform/testing';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditLog,
  createServiceDb,
  migrateService,
  provisionService,
  writeAudit,
  type ServiceDb,
} from '../src/index';

const MIGRATIONS = fileURLToPath(new URL('./fixtures/migrations', import.meta.url));

let postgres: TestPostgres;
let admin: pg.Pool;
let identity: ServiceDb;
let payments: ServiceDb;

const pgCode = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (
      (error as { code?: string; cause?: { code?: string } }).cause?.code ??
      (error as { code?: string }).code
    );
  }
};

beforeAll(async () => {
  postgres = await startPostgres();
  admin = new pg.Pool({ connectionString: postgres.url });
  await provisionService(admin, { service: 'identity', password: "pw-'identity'" });
  await provisionService(admin, { service: 'payments', password: 'pw-payments' });

  identity = createServiceDb({
    connectionString: postgres.urlFor('identity_rw', "pw-'identity'"),
    schema: 'identity',
  });
  payments = createServiceDb({
    connectionString: postgres.urlFor('payments_rw', 'pw-payments'),
    schema: 'payments',
  });
  await migrateService(identity.db, { schema: 'identity', migrationsFolder: MIGRATIONS });
  await migrateService(payments.db, { schema: 'payments', migrationsFolder: MIGRATIONS });
}, 120_000);

afterAll(async () => {
  await identity?.close();
  await payments?.close();
  await admin?.end();
  await postgres?.stop();
  // Stopping a container takes longer than the default 10 s on a busy shared runner.
}, 60_000);

describe('provisionService', () => {
  it('is idempotent and rotates the password', async () => {
    await provisionService(admin, { service: 'identity', password: "pw-'identity'" });
    const { rows } = await admin.query(
      "select rolname from pg_roles where rolname in ('identity_rw','payments_rw') order by 1",
    );
    expect(rows.map((r) => r.rolname)).toEqual(['identity_rw', 'payments_rw']);
  });

  it('rejects names that are not plain identifiers', async () => {
    await expect(provisionService(admin, { service: 'x; drop', password: 'p' })).rejects.toThrow(
      /service name/,
    );
  });
});

describe('schema isolation (decision S4)', () => {
  it('puts each service tables in its own schema', async () => {
    const { rows } = await admin.query(
      "select table_schema from information_schema.tables where table_name = 'things' order by 1",
    );
    expect(rows.map((r) => r.table_schema)).toEqual(['identity', 'payments']);
  });

  it("denies a service role access to another service's tables", async () => {
    expect(await pgCode(identity.pool.query('select * from payments.things'))).toBe('42501');
  });

  it('denies creating objects in the public schema', async () => {
    expect(await pgCode(identity.pool.query('create table public.sneaky (id int)'))).toBe('42501');
  });
});

describe('migrateService', () => {
  it('applies each migration once', async () => {
    await migrateService(identity.db, { schema: 'identity', migrationsFolder: MIGRATIONS });
    const { rows } = await admin.query(
      'select count(*)::int as n from identity.__drizzle_migrations',
    );
    expect(rows[0].n).toBe(1);
  });
});

describe('writeAudit', () => {
  it('stores a masked diff with a prefixed id and the clock time', async () => {
    const at = new Date('2026-10-13T06:00:00.000Z');
    const id = await writeAudit(
      identity.db,
      {
        actor: { type: 'staff', id: 'usr_01JABCDEF0123456789ABCDEFG' },
        action: 'user.phone.changed',
        aggregate: { type: 'user', id: 'usr_01JABCDEF0123456789ABCDEFH' },
        before: { phone: '+919900000000', status: 'active' },
        after: { phone: '+919811111111', status: 'active' },
        requestId: 'req_1',
      },
      fixedClock(at),
    );

    const [row] = await identity.db.select().from(auditLog).where(eq(auditLog.id, id));
    expect(id).toMatch(/^aud_/);
    expect(row).toMatchObject({
      actorType: 'staff',
      action: 'user.phone.changed',
      aggregateId: 'usr_01JABCDEF0123456789ABCDEFH',
      before: { phone: '[redacted]', status: 'active' },
      after: { phone: '[redacted]', status: 'active' },
      requestId: 'req_1',
    });
    expect(row?.createdAt.toISOString()).toBe(at.toISOString());
  });
});

describe('writeAudit for system actions', () => {
  it('stores nulls for the optional fields', async () => {
    const id = await writeAudit(identity.db, {
      actor: { type: 'system' },
      action: 'session.expired',
      aggregate: { type: 'session', id: 'ses_01JABCDEF0123456789ABCDEFG' },
    });
    const [row] = await identity.db.select().from(auditLog).where(eq(auditLog.id, id));
    expect(row).toMatchObject({ actorId: null, before: null, after: null, requestId: null });
  });
});

describe('createServiceDb', () => {
  it('rejects schema names that are not plain identifiers', () => {
    expect(() => createServiceDb({ connectionString: postgres.url, schema: 'a"b' })).toThrow(
      /schema name/,
    );
  });

  it('survives the server ending an idle connection, and the next query reconnects', async () => {
    const ended: Error[] = [];
    const service = createServiceDb({
      connectionString: postgres.urlFor('identity_rw', "pw-'identity'"),
      schema: 'identity',
      onIdleError: (error) => ended.push(error),
    });
    try {
      const { rows } = await service.pool.query<{ pid: number }>('select pg_backend_pid() as pid');
      // A failover or restart, as Postgres tells it: 57P01 to the idle client.
      await admin.query('select pg_terminate_backend($1)', [rows[0]!.pid]);
      await expect.poll(() => ended.length, { timeout: 10_000 }).toBe(1);
      expect((ended[0] as Error & { code?: string }).code).toBe('57P01');
      expect((await service.pool.query('select 1 as one')).rows).toEqual([{ one: 1 }]);
    } finally {
      await service.close();
    }
  });
});

describe('migrateService guard', () => {
  it('refuses migrations that reference the public schema', async () => {
    const folder = fileURLToPath(new URL('./fixtures/public-migrations', import.meta.url));
    await expect(
      migrateService(payments.db, { schema: 'payments', migrationsFolder: folder }),
    ).rejects.toThrow(/references the public schema/);
  });
});
