// Settings other services read from core-api (configuration.md §6, §7): answered at once from what
// is held and read again in the background; a purge's value only from a fresh read.
import { describe, expect, it } from 'vitest';
import { createRemoteSettings, RETENTION_BOUNDS, withinRetention, type RemoteValue } from '../src';

const KEYS = {
  'comms.retention.days': 90,
  'comms.order': ['sms', 'whatsapp'],
  'policy.privacy.version': '2026-10-v1',
} as const;
type Key = keyof typeof KEYS;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function harness() {
  let time = Date.parse('2026-10-23T06:00:00.000Z');
  const clock = { now: () => new Date(time), advance: (ms: number) => (time += ms) };
  /** `stall`: core-api never answers. */
  let answer: readonly RemoteValue[] | Error | 'stall' = [];
  let reads = 0;
  const errors: unknown[] = [];
  const unknown: (readonly string[])[] = [];
  const settings = createRemoteSettings<Key>({
    defaults: KEYS,
    clock,
    read: async () => {
      reads += 1;
      if (answer === 'stall') return new Promise<never>(() => {});
      if (answer instanceof Error) throw answer;
      return answer;
    },
    onError: (e) => errors.push(e),
    onUnknown: (keys) => unknown.push(keys),
  });
  return {
    settings,
    clock,
    errors,
    unknown,
    reads: () => reads,
    answer: (a: readonly RemoteValue[] | Error | 'stall') => {
      answer = a;
    },
  };
}
const all = (days: unknown): RemoteValue[] => [
  { key: 'comms.retention.days', value: days },
  { key: 'comms.order', value: ['sms'] },
  { key: 'policy.privacy.version', value: '2026-10-v1' },
];

describe('remote settings', () => {
  it('answers at once from what it holds and reads again in the background', async () => {
    const h = harness();
    h.answer([{ key: 'comms.retention.days', value: 120 }]);
    // The first answer is the default; the read it started lands for the next.
    expect(await h.settings.number('comms.retention.days')).toBe(90);
    await tick();
    expect(await h.settings.number('comms.retention.days')).toBe(120);
    h.answer([{ key: 'comms.retention.days', value: 150 }]);
    expect(await h.settings.number('comms.retention.days')).toBe(120);
    h.clock.advance(30_000);
    expect(await h.settings.number('comms.retention.days')).toBe(120);
    await tick();
    expect(await h.settings.number('comms.retention.days')).toBe(150);
    expect(await h.settings.list('comms.order')).toEqual(['sms', 'whatsapp']);
    expect(h.reads()).toBe(2);
  });

  it('keeps the last value when core-api cannot answer, and asks again after an event', async () => {
    const h = harness();
    h.answer([{ key: 'comms.retention.days', value: 120 }]);
    await h.settings.number('comms.retention.days');
    await tick();
    h.answer(new Error('down'));
    h.clock.advance(30_000);
    expect(await h.settings.number('comms.retention.days')).toBe(120);
    await tick();
    expect(h.errors).toHaveLength(1);
    h.answer([{ key: 'comms.retention.days', value: 200 }]);
    h.settings.invalidate();
    await h.settings.number('comms.retention.days');
    await tick();
    expect(await h.settings.number('comms.retention.days')).toBe(200);
  });

  it('confirms a purge’s value only from a fresh read', async () => {
    const h = harness();
    h.answer(new Error('down'));
    expect(await h.settings.confirmedNumber('comms.retention.days')).toBeNull();
    h.answer([{ key: 'comms.retention.days', value: 365 }]);
    h.clock.advance(5_000);
    expect(await h.settings.confirmedNumber('comms.retention.days')).toBe(365);
    h.answer(new Error('down again'));
    h.clock.advance(30_000);
    expect(await h.settings.confirmedNumber('comms.retention.days')).toBeNull();
  });

  it('takes the default for a value of the wrong type', async () => {
    const h = harness();
    h.answer([
      { key: 'comms.retention.days', value: 'ninety' },
      { key: 'comms.order', value: 3 },
    ]);
    expect(await h.settings.confirmedNumber('comms.retention.days')).toBe(90);
    expect(await h.settings.list('comms.order')).toEqual(['sms', 'whatsapp']);
  });

  it('does not ask a failing core-api again at every purge, only after the retry wait', async () => {
    const h = harness();
    h.answer(new Error('down'));
    expect(await h.settings.confirmedNumber('comms.retention.days')).toBeNull();
    h.clock.advance(1_000);
    expect(await h.settings.confirmedNumber('comms.retention.days')).toBeNull();
    // A value read in the background is held, not read again by the purge.
    expect(await h.settings.number('comms.retention.days')).toBe(90);
    expect(h.reads()).toBe(1);
    h.clock.advance(5_000);
    h.answer(all(400));
    expect(await h.settings.confirmedNumber('comms.retention.days')).toBe(400);
    expect(h.reads()).toBe(2);
  });

  it('waits on a read already under way rather than starting another', async () => {
    const h = harness();
    h.answer(all(120));
    void h.settings.number('comms.retention.days');
    expect(await h.settings.confirmedNumber('comms.retention.days')).toBe(120);
    expect(h.reads()).toBe(1);
  });

  it('never confirms a key core-api does not know, and says which once', async () => {
    const h = harness();
    // A core-api a version apart answers the keys it knows.
    h.answer([
      { key: 'comms.order', value: ['sms'] },
      { key: 'policy.privacy.version', value: '2026-10-v1' },
    ]);
    expect(await h.settings.confirmedNumber('comms.retention.days')).toBeNull();
    expect(await h.settings.list('comms.order')).toEqual(['sms']);
    h.clock.advance(30_000);
    expect(await h.settings.confirmedNumber('comms.retention.days')).toBeNull();
    expect(h.unknown).toEqual([['comms.retention.days']]);
    h.answer(all(120));
    h.clock.advance(30_000);
    expect(await h.settings.confirmedNumber('comms.retention.days')).toBe(120);
    expect(h.unknown).toEqual([['comms.retention.days'], []]);
  });

  it('applies a scheduled text from its start, before the next read', async () => {
    const h = harness();
    const start = new Date(h.clock.now().getTime() + 10_000);
    h.answer([
      {
        key: 'policy.privacy.version',
        value: '2026-10-v1',
        next: { validFrom: start.toISOString(), value: '2026-10-v2' },
      },
    ]);
    expect(await h.settings.ready(1_000)).toBe(true);
    expect(await h.settings.textAt('policy.privacy.version', h.clock.now())).toBe('2026-10-v1');
    expect(await h.settings.textAt('policy.privacy.version', new Date(start.getTime() - 1))).toBe(
      '2026-10-v1',
    );
    expect(await h.settings.textAt('policy.privacy.version', start)).toBe('2026-10-v2');
    expect(h.reads()).toBe(1);
  });

  it('applies a scheduled list from its start, and keeps the default for one that is not a list', async () => {
    const h = harness();
    const start = new Date(h.clock.now().getTime() + 10_000);
    h.answer([
      {
        key: 'comms.order',
        value: ['sms'],
        next: { validFrom: start.toISOString(), value: ['whatsapp', 'sms'] },
      },
    ]);
    expect(await h.settings.ready(1_000)).toBe(true);
    expect(await h.settings.listAt('comms.order', h.clock.now())).toEqual(['sms']);
    expect(await h.settings.listAt('comms.order', start)).toEqual(['whatsapp', 'sms']);
    const odd = harness();
    odd.answer([{ key: 'comms.order', value: 'sms' }]);
    expect(await odd.settings.ready(1_000)).toBe(true);
    expect(await odd.settings.listAt('comms.order', odd.clock.now())).toEqual(['sms', 'whatsapp']);
  });

  it('reads once before traffic, giving up after the wait', async () => {
    const h = harness();
    h.answer('stall');
    expect(await h.settings.ready(10)).toBe(false);
    expect(await h.settings.text('policy.privacy.version')).toBe('2026-10-v1');
    const ok = harness();
    ok.answer(all(120));
    expect(await ok.settings.ready(1_000)).toBe(true);
    expect(await ok.settings.number('comms.retention.days')).toBe(120);
  });

  it('keeps a retention within its bounds', () => {
    expect(withinRetention('privacy.retention.inbox_days', 30)).toBe(366);
    expect(withinRetention('privacy.retention.inbox_days', 9_999)).toBe(3650);
    expect(withinRetention('privacy.retention.message_payloads_days', 120)).toBe(120);
    expect(RETENTION_BOUNDS['privacy.retention.access_logs_days']).toEqual({ min: 366, max: 3650 });
  });
});
