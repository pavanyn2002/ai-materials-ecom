import { fileURLToPath } from 'node:url';
import { UserCreatedV1 } from '@platform/contracts';
import {
  createServiceDb,
  migrateService,
  provisionService,
  type ServiceDb,
} from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { fakeClock, startPostgres, type FakeClock, type TestPostgres } from '@platform/testing';
import { eq, sql } from 'drizzle-orm';
import { pgTable, text } from 'drizzle-orm/pg-core';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  consumeEvent,
  consumedEvents,
  enqueueEvent,
  memoryTransport,
  OutboxDeadEvents,
  outboxEvents,
  relayOutbox,
  startEventRelay,
  withEventCause,
} from '../src/index';

const MIGRATIONS = fileURLToPath(new URL('./fixtures/migrations', import.meta.url));
const users = pgTable('users', { id: text('id').primaryKey() });

let postgres: TestPostgres;
let service: ServiceDb;
let clock: FakeClock;

beforeAll(async () => {
  postgres = await startPostgres();
  const admin = new pg.Pool({ connectionString: postgres.url });
  await provisionService(admin, { service: 'identity', password: 'pw' });
  await admin.end();
  service = createServiceDb({
    connectionString: postgres.urlFor('identity_rw', 'pw'),
    schema: 'identity',
  });
  await migrateService(service.db, { schema: 'identity', migrationsFolder: MIGRATIONS });
}, 120_000);

afterAll(async () => {
  await service?.close();
  await postgres?.stop();
  // Stopping a container takes longer than the default 10 s on a busy shared runner.
}, 60_000);

beforeEach(async () => {
  clock = fakeClock(new Date('2026-10-13T06:00:00.000Z'));
  await service.db.execute(sql`truncate outbox_events, consumed_events, users`);
});

const userCreated = (userId = newId('usr')) => ({
  data: { userId, signupMethod: 'phone_otp' as const },
  producer: 'identity',
  requestId: 'req_test',
});

describe('enqueueEvent', () => {
  it('writes a validated envelope in the same transaction as the change', async () => {
    const userId = newId('usr');
    const envelope = await service.db.transaction(async (tx) => {
      await tx.insert(users).values({ id: userId });
      return enqueueEvent(tx, UserCreatedV1, userCreated(userId), clock);
    });

    expect(envelope).toMatchObject({
      type: 'identity.user.created.v1',
      producer: 'identity',
      occurredAt: '2026-10-13T06:00:00.000Z',
      data: { userId },
    });
    const [row] = await service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.id, envelope.id));
    expect(row).toMatchObject({ status: 'pending', attempts: 0, type: 'identity.user.created.v1' });
  });

  it('marks what an automation causes, and only that (adaptability.md §6.3)', async () => {
    const cause = { kind: 'automation' as const, rule: 'leads.idle', run: 'aru_1' };
    const marked = await withEventCause(cause, () =>
      service.db.transaction(async (tx) => enqueueEvent(tx, UserCreatedV1, userCreated(), clock)),
    );
    const plain = await enqueueEvent(service.db, UserCreatedV1, userCreated(), clock);
    expect(marked.causedBy).toEqual(cause);
    expect(plain.causedBy).toBeUndefined();
    const [row] = await service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.id, marked.id));
    expect(row!.envelope).toMatchObject({ causedBy: cause });
  });

  it('rejects invalid data and rolls back the business change with it', async () => {
    const userId = newId('usr');
    await expect(
      service.db.transaction(async (tx) => {
        await tx.insert(users).values({ id: userId });
        await enqueueEvent(
          tx,
          UserCreatedV1,
          { ...userCreated(userId), data: { userId: 'not-a-user', signupMethod: 'phone_otp' } },
          clock,
        );
      }),
    ).rejects.toThrow();
    expect(await service.db.select().from(users)).toEqual([]);
    expect(await service.db.select().from(outboxEvents)).toEqual([]);
  });
});

describe('relayOutbox', () => {
  it('publishes pending events oldest first and marks them published once', async () => {
    const first = await enqueueEvent(service.db, UserCreatedV1, userCreated(), clock);
    clock.advance(1000);
    const second = await enqueueEvent(service.db, UserCreatedV1, userCreated(), clock);
    const transport = memoryTransport();

    expect(await relayOutbox({ db: service.db, transport, clock })).toEqual({
      published: 2,
      retried: 0,
      dead: 0,
    });
    expect(transport.sent.map((e) => e.id)).toEqual([first.id, second.id]);
    expect(await relayOutbox({ db: service.db, transport, clock })).toEqual({
      published: 0,
      retried: 0,
      dead: 0,
    });
  });

  it('backs off after a failure and retries once the delay has passed', async () => {
    const event = await enqueueEvent(service.db, UserCreatedV1, userCreated(), clock);
    const transport = memoryTransport({ failTimes: 1 });

    expect(await relayOutbox({ db: service.db, transport, clock })).toMatchObject({ retried: 1 });
    const [failed] = await service.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.id, event.id));
    expect(failed).toMatchObject({ attempts: 1, status: 'pending', lastError: 'transport down' });

    expect(await relayOutbox({ db: service.db, transport, clock })).toMatchObject({ published: 0 });
    clock.advance(2_000);
    expect(await relayOutbox({ db: service.db, transport, clock })).toMatchObject({ published: 1 });
    expect(transport.sent.map((e) => e.id)).toEqual([event.id]);
  });

  it('marks an event dead after the maximum number of attempts', async () => {
    await enqueueEvent(service.db, UserCreatedV1, userCreated(), clock);
    const transport = memoryTransport({ failTimes: 99 });

    let dead = 0;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      dead += (await relayOutbox({ db: service.db, transport, clock, maxAttempts: 3 })).dead;
      clock.advance(60 * 60 * 1000);
    }
    expect(dead).toBe(1);
    const [row] = await service.db.select().from(outboxEvents);
    expect(row?.status).toBe('dead');
  });

  it('never sends an event twice when relays run concurrently', async () => {
    for (let i = 0; i < 20; i += 1)
      await enqueueEvent(service.db, UserCreatedV1, userCreated(), clock);
    const transport = memoryTransport({ delayMs: 5 });

    const results = await Promise.all(
      [1, 2, 3].map(() => relayOutbox({ db: service.db, transport, clock, batchSize: 10 })),
    );
    const total = results.reduce((acc, r) => acc + r.published, 0);
    const ids = transport.sent.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(total).toBe(ids.length);
    expect(total).toBeGreaterThanOrEqual(10);
  });
});

describe('consumeEvent', () => {
  const envelopeFor = async () => enqueueEvent(service.db, UserCreatedV1, userCreated(), clock);

  it('handles an event once per consumer and skips duplicates', async () => {
    const envelope = await envelopeFor();
    const seen: string[] = [];
    const handle = async (event: { id: string }) => {
      seen.push(event.id);
    };

    expect(
      await consumeEvent(service.db, { consumer: 'comms', raw: envelope, handle, clock }),
    ).toBe('handled');
    expect(
      await consumeEvent(service.db, { consumer: 'comms', raw: envelope, handle, clock }),
    ).toBe('duplicate');
    expect(
      await consumeEvent(service.db, { consumer: 'analytics', raw: envelope, handle, clock }),
    ).toBe('handled');
    expect(seen).toEqual([envelope.id, envelope.id]);
  });

  it('runs prepare before the transaction, passes its result in, and skips it for duplicates', async () => {
    const envelope = await envelopeFor();
    /** Connections holding an open transaction while doing nothing: waiting on the network. */
    const waitingInTransaction = async () => {
      const result = await service.db.execute(
        sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and state = 'idle in transaction'`,
      );
      return (result.rows[0] as { n: number }).n;
    };
    const prepared: number[] = [];
    const options = {
      consumer: 'crm',
      raw: envelope,
      clock,
      prepare: async () => {
        prepared.push(await waitingInTransaction());
        return 'thread-1';
      },
      handle: async (_event: unknown, _tx: unknown, thread: string) => {
        expect(thread).toBe('thread-1');
        // From another connection, the consumer's transaction is now open.
        expect(await waitingInTransaction()).toBe(1);
      },
    };
    expect(await consumeEvent(service.db, options)).toBe('handled');
    expect(await consumeEvent(service.db, options)).toBe('duplicate');
    expect(prepared).toEqual([0]);
  });

  it('rolls back the dedupe record when the handler fails, so a retry runs it again', async () => {
    const envelope = await envelopeFor();
    const failing = async () => {
      throw new Error('downstream failed');
    };
    await expect(
      consumeEvent(service.db, { consumer: 'comms', raw: envelope, handle: failing, clock }),
    ).rejects.toThrow('downstream failed');
    expect(await service.db.select().from(consumedEvents)).toEqual([]);

    const result = await consumeEvent(service.db, {
      consumer: 'comms',
      raw: envelope,
      handle: async () => {},
      clock,
    });
    expect(result).toBe('handled');
  });

  it('throws on an invalid or unknown message so it reaches the dead-letter queue', async () => {
    await expect(
      consumeEvent(service.db, {
        consumer: 'comms',
        raw: { type: 'nope.thing.done.v1' },
        handle: async () => {},
        clock,
      }),
    ).rejects.toThrow(/UNKNOWN_EVENT_TYPE/);
  });
});

describe('startEventRelay', () => {
  it('publishes pending events in the background until stopped', async () => {
    const event = await enqueueEvent(service.db, UserCreatedV1, userCreated(), clock);
    const transport = memoryTransport();
    const relay = startEventRelay({
      db: service.db,
      routes: [{ prefix: 'identity.', transport }],
      onError: () => {},
    });
    for (let i = 0; i < 50 && transport.sent.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await relay.stop();
    expect(transport.sent.map((e) => e.id)).toEqual([event.id]);
  });

  // R1-52: a dead event drops out of the lag, so the lag alarm would clear; it must be reported.
  it('reports events it gives up on through onError', async () => {
    const event = await enqueueEvent(service.db, UserCreatedV1, userCreated(), clock);
    await service.db.update(outboxEvents).set({ attempts: 9 }).where(eq(outboxEvents.id, event.id));
    const errors: unknown[] = [];
    const relay = startEventRelay({
      db: service.db,
      routes: [{ prefix: 'identity.', transport: memoryTransport({ failTimes: 99 }) }],
      onError: (error) => errors.push(error),
    });
    for (let i = 0; i < 50 && errors.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await relay.stop();
    expect(errors[0]).toBeInstanceOf(OutboxDeadEvents);
    expect(errors[0]).toMatchObject({ count: 1 });
  });
});
