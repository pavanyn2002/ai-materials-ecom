// Two Comms instances run the WhatsApp jobs (whatsapp-onboarding.md W4). A draft left at core-api
// by an ended flow is discarded by the instance that claims the flow: the other, holding the same
// read, asks core-api nothing. A scripted in-memory database stands in for Postgres, the claim's
// condition (still due) applied as Postgres applies it to the row it updates.
import { fakeClock } from '@platform/testing';
import type { Db } from '@platform/outbox';
import { describe, expect, it } from 'vitest';
import { whatsappFlows } from '../src/db/schema';
import { createWhatsappBot } from '../src/whatsapp-bot';

const NOW = new Date('2026-10-13T06:00:00.000Z');
const RETRY_MS = 5 * 60_000;

type Flow = typeof whatsappFlows.$inferSelect;

const abandoned = (): Flow =>
  ({
    id: 'waf_01M4T000000000000000000F01',
    status: 'abandoned',
    draftRef: 'drf_01M4T000000000000000000D01',
    nextAttemptAt: NOW,
    updatedAt: NOW,
  }) as unknown as Flow;

function scripted(state: { row: Flow; seen: Flow; now: () => Date }): Db {
  const db = {
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => [{ ...state.seen }] }),
      }),
    }),
    update: (table: unknown) => ({
      set: (values: Partial<Flow>) => ({
        where: () => {
          const apply = () => {
            if (table !== whatsappFlows) return [];
            const isClaim = values.nextAttemptAt instanceof Date;
            const due =
              state.row.nextAttemptAt !== null &&
              state.row.nextAttemptAt.getTime() <= state.now().getTime();
            if (isClaim && !due) return [];
            state.row = { ...state.row, ...values };
            return [{ id: state.row.id }];
          };
          return {
            returning: async () => apply(),
            then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
              Promise.resolve().then(apply).then(ok, fail),
          };
        },
      }),
    }),
  };
  return db as unknown as Db;
}

function setup(discard: (ref: string) => Promise<void>) {
  const clock = fakeClock(NOW);
  const row = abandoned();
  const state = { row, seen: row, now: () => clock.now() };
  const db = scripted(state);
  const discarded: string[] = [];
  const instance = () =>
    createWhatsappBot({
      db,
      clock,
      sealer: {} as never,
      provider: {} as never,
      onboarding: {
        discard: async (ref: string) => {
          discarded.push(ref);
          await discard(ref);
        },
      } as never,
      domains: {} as never,
      brandName: 'Brand',
      logger: false,
    });
  return { state, clock, discarded, a: instance(), b: instance() };
}

describe('two instances discarding drafts', () => {
  it('only the instance that claims the flow asks core-api to discard its draft', async () => {
    const { state, discarded, a, b } = setup(async () => undefined);

    expect(await a.discardDue()).toBe(1);
    expect(await b.discardDue()).toBe(0);

    expect(discarded).toEqual(['drf_01M4T000000000000000000D01']);
    expect(state.row.nextAttemptAt).toBeNull();
  });

  it('a discard core-api refuses is tried again after the retry wait', async () => {
    const { state, clock, discarded, a } = setup(async () => {
      throw new Error('core-api is down');
    });

    expect(await a.discardDue()).toBe(0);
    expect(state.row.nextAttemptAt).toEqual(new Date(NOW.getTime() + RETRY_MS));
    expect(await a.discardDue()).toBe(0);
    expect(discarded).toHaveLength(1);

    clock.advance(RETRY_MS);
    expect(await a.discardDue()).toBe(0);
    expect(discarded).toHaveLength(2);
  });
});
