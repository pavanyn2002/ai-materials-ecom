// Retention purge (src/retention.ts): sign-in data goes a year after its last use, a live session
// never does, and the purge is batched, repeatable and observable.
import { writeAudit } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  auditLog,
  identities,
  otpChallenges,
  sessions,
  staffHandoffs,
  staffLogins,
  users,
} from '../src/db/schema';
import {
  createRetention,
  RETENTION_DAYS,
  type PurgeCounts,
  type RetentionDeps,
} from '../src/retention';
import { unconfirmedIdentitySettings } from '../src/settings';
import { startHarness, type Harness } from './harness';

const DAY = 24 * 60 * 60_000;
const TABLES = ['otpChallenges', 'sessions', 'staffHandoffs', 'staffLogins', 'auditLog'] as const;
const NOTHING: PurgeCounts = {
  otpChallenges: 0,
  sessions: 0,
  staffHandoffs: 0,
  staffLogins: 0,
  auditLog: 0,
};
type Rows = Record<keyof PurgeCounts, string[]>;

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const ago = (days: number) => new Date(h.clock.now().getTime() - days * DAY);
const retention = (options: Partial<RetentionDeps> = {}) =>
  createRetention({ db: h.service.db, clock: h.clock, ...options });
/** Ids per table from several seeded sets, sorted like `remaining()`. */
const merge = (...sets: Rows[]): Rows =>
  Object.fromEntries(
    TABLES.map((table) => [table, sets.flatMap((set) => set[table]).sort()]),
  ) as Rows;

async function user() {
  const id = newId('usr');
  await h.service.db.insert(users).values({ id, createdAt: ago(800), updatedAt: ago(800) });
  return id;
}

/** A session issued `days` ago, used once and left to expire, unless `overrides` say otherwise. */
async function session(
  userId: string,
  days: number,
  overrides: Partial<typeof sessions.$inferInsert> = {},
) {
  const id = newId('ses');
  const issuedAt = ago(days);
  await h.service.db.insert(sessions).values({
    id,
    userId,
    kind: 'user',
    tokenHash: id,
    activeOrgId: null,
    issuedAt,
    lastSeenAt: issuedAt,
    expiresAt: new Date(issuedAt.getTime() + 30 * DAY),
    absoluteExpiresAt: new Date(issuedAt.getTime() + 180 * DAY),
    ...overrides,
  });
  return id;
}

async function challenge(days: number) {
  const id = newId('otp');
  const createdAt = ago(days);
  await h.service.db.insert(otpChallenges).values({
    id,
    identityKind: 'phone',
    valueHash: 'value-hash',
    valueEnc: 'value-enc',
    purpose: 'login',
    codeDigest: 'digest',
    maxAttempts: 5,
    expiresAt: new Date(createdAt.getTime() + 5 * 60_000),
    ipHash: 'ip-hash',
    createdAt,
  });
  return id;
}

async function staffLogin(days: number) {
  const stateHash = newId('req');
  const createdAt = ago(days);
  await h.service.db.insert(staffLogins).values({
    stateHash,
    nonce: 'nonce',
    codeVerifierEnc: 'verifier-enc',
    returnTo: 'https://ops.test/auth/callback',
    createdAt,
    expiresAt: new Date(createdAt.getTime() + 10 * 60_000),
  });
  return stateHash;
}

async function handoff(sessionId: string, days: number) {
  const codeHash = newId('req');
  const createdAt = ago(days);
  await h.service.db.insert(staffHandoffs).values({
    codeHash,
    sessionId,
    sessionTokenEnc: 'token-enc',
    createdAt,
    expiresAt: new Date(createdAt.getTime() + 60_000),
  });
  return codeHash;
}

async function audit(days: number, action = 'session.created') {
  return writeAudit(
    h.service.db,
    { actor: { type: 'system' }, action, aggregate: { type: 'test', id: 'x' } },
    { now: () => ago(days) },
  );
}

/** One row in every purged table, all `days` old; the staff session was used once and expired. */
async function rowsAt(userId: string, days: number): Promise<Rows> {
  const sessionId = await session(userId, days, { kind: 'staff' });
  return {
    otpChallenges: [await challenge(days)],
    sessions: [sessionId],
    staffHandoffs: [await handoff(sessionId, days)],
    staffLogins: [await staffLogin(days)],
    auditLog: [await audit(days)],
  };
}

/** What is left in each purged table, ids sorted. */
async function remaining(): Promise<Rows> {
  const { db } = h.service;
  const sorted = (rows: { key: string }[]) => rows.map((row) => row.key).sort();
  return {
    otpChallenges: sorted(await db.select({ key: otpChallenges.id }).from(otpChallenges)),
    sessions: sorted(await db.select({ key: sessions.id }).from(sessions)),
    staffHandoffs: sorted(await db.select({ key: staffHandoffs.codeHash }).from(staffHandoffs)),
    staffLogins: sorted(await db.select({ key: staffLogins.stateHash }).from(staffLogins)),
    auditLog: sorted(await db.select({ key: auditLog.id }).from(auditLog)),
  };
}

/** Records how many rows each DELETE statement takes from the purged tables, per table. */
async function recordDeletes() {
  const { db } = h.service;
  await db.execute(sql`create table delete_statements (seq serial, tbl text, n int)`);
  await db.execute(sql`create function record_delete() returns trigger language plpgsql as $$
    begin
      insert into delete_statements (tbl, n) select TG_TABLE_NAME, count(*) from gone;
      return null;
    end $$`);
  for (const table of [
    'otp_challenges',
    'sessions',
    'staff_handoffs',
    'staff_logins',
    'audit_log',
  ]) {
    await db.execute(
      sql.raw(`create trigger record_delete after delete on ${table} referencing old table as gone
               for each statement execute function record_delete()`),
    );
  }
  return {
    async statements() {
      const { rows } = await db.execute<{ tbl: string; n: number }>(
        sql`select tbl, n from delete_statements order by seq`,
      );
      return rows.reduce<Record<string, number[]>>(
        (byTable, row) => ({ ...byTable, [row.tbl]: [...(byTable[row.tbl] ?? []), row.n] }),
        {},
      );
    },
    async stop() {
      await db.execute(sql`drop function record_delete cascade`);
      await db.execute(sql`drop table delete_statements`);
    },
  };
}

describe('retention purge', () => {
  it('erases rows 366 days old and keeps those of 365 and 364 days', async () => {
    const userId = await user();
    await rowsAt(userId, 400);
    await rowsAt(userId, 366);
    // 365 days falls short of a year that has a leap day in it.
    const kept = merge(await rowsAt(userId, 365), await rowsAt(userId, 364));

    expect(await retention().purge()).toEqual({
      otpChallenges: 2,
      sessions: 2,
      staffHandoffs: 2,
      staffLogins: 2,
      auditLog: 2,
    });
    expect(await remaining()).toEqual(kept);
  });

  it('keeps a session that can still be used, or was used or revoked within the year', async () => {
    const userId = await user();
    const future = new Date(h.clock.now().getTime() + DAY);
    // Sessions live at most 180 days, so the API cannot leave one this old usable; the purge
    // checks anyway.
    const usable = await session(userId, 400, { expiresAt: future, absoluteExpiresAt: future });
    const usedLately = await session(userId, 400, { lastSeenAt: ago(300), expiresAt: ago(270) });
    const revokedLately = await session(userId, 400, {
      revokedAt: ago(200),
      revokeReason: 'logout',
    });
    await session(userId, 400);
    await session(userId, 400, { absoluteExpiresAt: future });
    await session(userId, 400, {
      revokedAt: ago(399),
      revokeReason: 'logout',
      expiresAt: future,
      absoluteExpiresAt: future,
    });

    expect(await retention().purge()).toEqual({ ...NOTHING, sessions: 3 });
    expect((await remaining()).sessions).toEqual([usable, usedLately, revokedLately].sort());
  });

  it('removes the hand-off codes that point at an erased session', async () => {
    const userId = await user();
    const finished = await session(userId, 400, { kind: 'staff' });
    const current = await session(userId, 10, { kind: 'staff' });
    // Younger than its session, so only the session's purge can take it.
    await handoff(finished, 100);
    const currentCode = await handoff(current, 10);

    expect(await retention().purge()).toEqual({ ...NOTHING, sessions: 1, staffHandoffs: 1 });
    expect(await remaining()).toMatchObject({ sessions: [current], staffHandoffs: [currentCode] });
  });

  it('changes nothing when run again', async () => {
    const userId = await user();
    await rowsAt(userId, 400);
    const kept = merge(await rowsAt(userId, 10));
    const job = retention();

    expect(await job.purge()).not.toEqual(NOTHING);
    expect(await job.purge()).toEqual(NOTHING);
    expect(await remaining()).toEqual(kept);
  });

  it('works through a backlog in batches', async () => {
    const userId = await user();
    // Five of each: two full batches of two, then a short one.
    for (let i = 0; i < 5; i += 1) {
      await challenge(400);
      await audit(400);
      await handoff(await session(userId, 400, { kind: 'staff' }), 100);
    }
    // Four logins: two full batches, then an empty one.
    for (let i = 0; i < 4; i += 1) await staffLogin(400);
    const kept = merge(await rowsAt(userId, 10));
    const deletes = await recordDeletes();

    try {
      expect(await retention({ batchSize: 2 }).purge()).toEqual({
        otpChallenges: 5,
        sessions: 5,
        staffHandoffs: 5,
        staffLogins: 4,
        auditLog: 5,
      });
      expect(await deletes.statements()).toEqual({
        staff_logins: [2, 2, 0],
        // None old enough on their own, then the codes of each batch of sessions.
        staff_handoffs: [0, 2, 2, 1],
        sessions: [2, 2, 1],
        otp_challenges: [2, 2, 1],
        audit_log: [2, 2, 1],
      });
    } finally {
      await deletes.stop();
    }
    expect(await remaining()).toEqual(kept);
  });

  it('leaves rows another instance has locked to that instance', async () => {
    const held = await challenge(400);
    await challenge(400);
    const other = await h.service.pool.connect();

    try {
      await other.query('begin');
      await other.query('select 1 from otp_challenges where id = $1 for update', [held]);
      expect(await retention().purge()).toEqual({ ...NOTHING, otpChallenges: 1 });
      expect((await remaining()).otpChallenges).toEqual([held]);
    } finally {
      await other.query('rollback');
      other.release();
    }
  });

  it('stops before the next batch once shutdown aborts it', async () => {
    for (let i = 0; i < 3; i += 1) await challenge(400);
    const shutdown = new AbortController();
    shutdown.abort();

    expect(await retention({ batchSize: 2 }).purge(shutdown.signal)).toEqual(NOTHING);
    expect((await remaining()).otpChallenges).toHaveLength(3);
  });

  it('logs what it erased and emits the total as a metric', async () => {
    await challenge(400);
    await audit(400);
    const info = vi.fn();

    await retention({ logger: { info } as unknown as Logger }).purge();
    expect(info).toHaveBeenCalledWith(
      {
        purged: { ...NOTHING, otpChallenges: 1, auditLog: 1 },
        cutoff: ago(RETENTION_DAYS).toISOString(),
      },
      'retention purge done',
    );
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ RetentionPurgedRows: 2 }),
      'metric RetentionPurgedRows',
    );
  });

  it('erases nothing without core-api, and says so with a metric each run (configuration.md S3)', async () => {
    await challenge(400);
    const info = vi.fn();
    const warn = vi.fn();
    const job = retention({
      logger: { info, warn } as unknown as Logger,
      settings: unconfirmedIdentitySettings,
    });
    expect(await job.purge()).toEqual(NOTHING);
    expect(await job.purge()).toEqual(NOTHING);
    expect((await remaining()).otpChallenges).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      { key: 'privacy.retention.access_logs_days' },
      'retention not confirmed by core-api; purge skipped',
    );
    expect(info.mock.calls.filter(([, msg]) => msg === 'metric RetentionPurgeSkipped')).toEqual([
      [expect.objectContaining({ RetentionPurgeSkipped: 1 }), 'metric RetentionPurgeSkipped'],
      [expect.objectContaining({ RetentionPurgeSkipped: 1 }), 'metric RetentionPurgeSkipped'],
    ]);
  });

  it('keeps the audit rows of staff administration, which are not access logs', async () => {
    const admin = await Promise.all(
      ['staff.roles.changed', 'staff.provisioned', 'service_client.rotated', 'org.updated'].map(
        (action) => audit(400, action),
      ),
    );
    const access = [await audit(400, 'session.revoked'), await audit(400, 'staff.signed_in')];
    const purged = await retention().purge();
    expect(purged.auditLog).toBe(access.length);
    expect((await remaining()).auditLog).toEqual([...admin].sort());
  });

  it('erases what a sign-in leaves behind a year on, and keeps the account', async () => {
    const { data } = await h.client().POST('/v1/auth/otp/request', {
      body: { kind: 'phone', value: '+919900000001' },
    });
    const verified = await h.client().POST('/v1/auth/otp/verify', {
      body: {
        challengeId: data?.challengeId as string,
        code: h.sender.last()?.code as string,
        adultDeclared: true,
      },
    });
    expect(verified.response.status).toBe(200);
    const job = retention();
    expect(await job.purge()).toEqual(NOTHING);

    h.clock.advance(RETENTION_DAYS * DAY);
    const purged = await job.purge();
    expect(purged).toMatchObject({ otpChallenges: 1, sessions: 1, staffHandoffs: 0 });
    expect(purged.auditLog).toBeGreaterThan(0);
    // The account's creation is not an access log; it stays with the account.
    const kept = await h.service.db.select({ action: auditLog.action }).from(auditLog);
    expect(kept).toEqual([{ action: 'user.created' }]);
    expect({ ...(await remaining()), auditLog: [] }).toEqual(merge());
    expect(await h.service.db.select({ id: users.id }).from(users)).toEqual([
      { id: verified.data?.user.id },
    ]);
    expect(await h.service.db.select().from(identities)).toHaveLength(1);
  });
});
