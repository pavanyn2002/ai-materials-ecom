// Two Comms instances run the delivery job over one queue (prod runs two tasks). Each reads the
// same due deliveries; a delivery is sent only by the instance that claims it, so no message goes
// out twice. A scripted in-memory database stands in for Postgres, the claim's condition (still
// queued, still due) applied as Postgres applies it to the row it updates.
import { fakeClock } from '@platform/testing';
import type { Db } from '@platform/outbox';
import { describe, expect, it } from 'vitest';
import { createBreaker, memoryChannel } from '../src/channels';
import { channelDeliveries } from '../src/db/schema';
import { CLAIM_MS, createDispatcher } from '../src/dispatch';

const NOW = new Date('2026-10-13T06:00:00.000Z');

type Row = typeof channelDeliveries.$inferSelect;

const queued = (): Row =>
  ({
    id: 'dlv_01M4T000000000000000000D01',
    notificationId: 'ntf_01M4T000000000000000000N01',
    channel: 'email',
    provider: 'memory-email',
    providerInstance: null,
    status: 'queued',
    attempts: 0,
    nextAttemptAt: NOW,
    addressHash: null,
    lastErrorCode: null,
    providerMessageId: null,
    sentAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  }) as unknown as Row;

/** One delivery row shared by every instance; each instance's read returns the row as first seen. */
interface State {
  row: Row;
  seen: Row;
  now: () => Date;
  transactions: number;
  claims: Date[];
}

function scripted(state: State): Db {
  const thenable = <T>(value: () => T) => ({
    then: (ok: (v: T) => unknown, fail: (e: unknown) => unknown) =>
      Promise.resolve().then(value).then(ok, fail),
  });
  const db = {
    select: (fields?: Record<string, unknown>) => ({
      from: (table: unknown) => {
        const rows = () => {
          if (table !== channelDeliveries) return [];
          if (fields && 'delivery' in fields) return [{ delivery: { ...state.seen } }];
          return [{ ...state.row }];
        };
        const query = {
          innerJoin: () => query,
          where: () => query,
          orderBy: () => query,
          limit: () => query,
          ...thenable(rows),
        };
        return query;
      },
    }),
    update: (table: unknown) => ({
      set: (values: Partial<Row>) => ({
        where: () => {
          const apply = () => {
            if (table !== channelDeliveries) return [];
            const isClaim = Object.keys(values).length === 1 && 'nextAttemptAt' in values;
            const due =
              state.row.status === 'queued' &&
              state.row.nextAttemptAt !== null &&
              state.row.nextAttemptAt.getTime() <= state.now().getTime();
            if (isClaim && !due) return [];
            if (isClaim) state.claims.push(values.nextAttemptAt!);
            state.row = { ...state.row, ...values };
            return [{ ...state.row }];
          };
          return { returning: async () => apply(), ...thenable(apply) };
        },
      }),
    }),
    insert: () => ({ values: async () => undefined }),
    transaction: async (work: (tx: unknown) => Promise<unknown>) => {
      state.transactions += 1;
      return work(db);
    },
  };
  return db as unknown as Db;
}

function setup() {
  const clock = fakeClock(NOW);
  const row = queued();
  const state: State = { row, seen: row, now: () => clock.now(), transactions: 0, claims: [] };
  const db = scripted(state);
  const instance = () => {
    const email = memoryChannel('email');
    const dispatcher = createDispatcher({
      db,
      clock,
      hmacKey: 'comms-hmac-key-for-tests-000000000000',
      brandName: 'Brand',
      channels: { email },
      breaker: createBreaker({ clock }),
      resolver: { resolve: async () => [] },
      logger: false,
    });
    return { dispatcher, email };
  };
  return { state, clock, a: instance(), b: instance() };
}

describe('two instances dispatching one queue', () => {
  it('leases a due delivery to the instance that claims it before it is attempted', async () => {
    const { state, a } = setup();

    await a.dispatcher.dispatchDue();

    // Held for CLAIM_MS first; the attempt (its notification is gone) then settled it.
    expect(state.claims).toEqual([new Date(NOW.getTime() + CLAIM_MS)]);
    expect(state.row.status).toBe('failed');
    expect(state.row.attempts).toBe(1);
    expect(state.transactions).toBe(1);
  });

  it('a second instance holding the same read sends nothing once the first claimed it', async () => {
    const { state, a, b } = setup();

    const first = await a.dispatcher.dispatchDue();
    const second = await b.dispatcher.dispatchDue();

    expect(first).toBe(1);
    expect(second).toBe(0);
    expect(state.transactions).toBe(1);
    expect(state.row.attempts).toBe(1);
  });

  it('a claimed delivery waits out its lease, then any instance may take it again', async () => {
    const { state, clock, b } = setup();
    // Another instance claimed it and died mid-send: still queued, held until the lease ends.
    state.row = { ...state.row, nextAttemptAt: new Date(NOW.getTime() + CLAIM_MS) };

    expect(await b.dispatcher.dispatchDue()).toBe(0);
    expect(state.transactions).toBe(0);

    clock.advance(CLAIM_MS);
    expect(await b.dispatcher.dispatchDue()).toBe(1);
    expect(state.transactions).toBe(1);
  });
});
