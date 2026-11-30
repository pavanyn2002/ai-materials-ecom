// Anti-automation (R1-52): the customer routes that hold
// someone's time or a person's attention are rate-limited per person, not per address, with
// limits far beyond real use. Requests with empty bodies are refused by validation, after the
// limit has counted them, so each limit is reached quickly. Its own app, so its own counters.
import { DEFAULT_EDITION, newId, partOn, type EditionPart } from '@platform/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});

type Call = (token: string) => Promise<{ response: Response; error?: unknown }>;

/** Sends `limit` requests as the household owner, then one more, then one as someone else. */
async function exhaust(call: Call, limit: number) {
  const statuses: number[] = [];
  for (let i = 0; i < limit; i += 1) statuses.push((await call('household-owner')).response.status);
  const over = await call('household-owner');
  const other = await call('outsider');
  return { statuses, over, other };
}

/** Each route's limit; a route of one product's part is checked where the default edition has it. */
const cases: [string, number, Call, EditionPart?][] = [
  [
    'quick-job bookings',
    60,
    (token) => h.client(token).POST('/v1/quick-jobs', { body: {} as never }),
    'projects',
  ],
  [
    'consultation bookings',
    60,
    (token) => h.client(token).POST('/v1/scheduling/bookings', { body: {} as never }),
  ],
  [
    'new support tickets',
    30,
    (token) => h.client(token).POST('/v1/support/tickets', { body: {} as never }),
  ],
  [
    'support ticket messages',
    120,
    (token) =>
      h.client(token).POST('/v1/support/tickets/{id}/messages', {
        params: { path: { id: newId('tkt') } },
        body: {} as never,
      }),
  ],
  [
    'review writes',
    60,
    (token) =>
      h.client(token).PUT('/v1/reviews/{subjectKind}/{subjectId}', {
        params: { path: { subjectKind: 'quick_job', subjectId: newId('qjb') } },
        body: {} as never,
      }),
  ],
];

describe('per-person limits on customer writes (R1-52)', () => {
  const served = cases.filter(([, , , part]) => !part || partOn(DEFAULT_EDITION, part));
  it.each(served)('limits %s to %i an hour, per person', async (_name, limit, call) => {
    const { statuses, over, other } = await exhaust(call, limit);
    expect(statuses.filter((s) => s === 429)).toEqual([]);
    expect(over.response.status).toBe(429);
    expect(over.error).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    // Another person is not held back by the first one's requests.
    expect(other.response.status).not.toBe(429);
  });
});
