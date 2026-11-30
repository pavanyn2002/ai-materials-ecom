// The tablet's bill outbox (seller-pos.md §4.1, P3): oldest first in batches; recorded and
// replayed bills leave it, refused ones stay with their code, no signal leaves them waiting;
// another business's or tablet's bills are never sent.
import { describe, expect, it, vi } from 'vitest';
import type { SyncBill } from '../src/lib/pos-bill';
import {
  BATCH,
  flush,
  memoryBills,
  outboxSummary,
  refusalText,
  sendable,
  Unreachable,
  type QueuedBill,
  type SyncResult,
} from '../src/lib/pos-queue';

const session = { orgId: 'org_a', deviceId: 'pdv_a' };

const bill = (n: number, over: Partial<QueuedBill> = {}): QueuedBill => ({
  clientId: `c${n}`,
  orgId: 'org_a',
  deviceId: 'pdv_a',
  body: {
    number: `KBS/2627/${String(n).padStart(6, '0')}`,
    clientId: `c${n}`,
  } as unknown as SyncBill,
  status: 'queued',
  queuedAt: `2026-10-13T06:${String(n % 60).padStart(2, '0')}:00.000Z`,
  ...over,
});

const answer = (
  bills: SyncBill[],
  outcome: (b: SyncBill) => SyncResult['outcome'] = () => 'recorded',
) => ({
  results: bills.map((b) => ({
    clientId: b.clientId,
    outcome: outcome(b),
    code: outcome(b) === 'refused' ? 'NUMBER_TAKEN' : null,
    message: null,
  })),
});

describe('flush (P3)', () => {
  it('sends this tablet’s bills oldest first, removes the synced and keeps the refused', async () => {
    const store = memoryBills();
    for (const b of [
      bill(3),
      bill(1),
      bill(2),
      bill(4, { orgId: 'org_b' }),
      bill(5, { deviceId: 'pdv_b' }),
    ]) {
      await store.put(b);
    }
    const sync = vi.fn(async (_device: string, bills: SyncBill[]) =>
      answer(bills, (b) =>
        b.clientId === 'c2' ? 'refused' : b.clientId === 'c3' ? 'replayed' : 'recorded',
      ),
    );
    const result = await flush(store, { sync }, session);
    expect(sync.mock.calls[0]![1].map((b) => b.clientId)).toEqual(['c1', 'c2', 'c3']);
    expect(result).toEqual({ sent: 2, refused: 1, waiting: 0 });
    expect([...store.items.keys()].sort()).toEqual(['c2', 'c4', 'c5']);
    expect(store.items.get('c2')).toMatchObject({ status: 'refused', code: 'NUMBER_TAKEN' });
    // A refused bill is never sent again as it is.
    await flush(store, { sync }, session);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('sends batches of 50 and leaves the rest waiting when the signal goes', async () => {
    const store = memoryBills();
    for (let n = 1; n <= BATCH + 5; n += 1) await store.put(bill(n));
    let calls = 0;
    const result = await flush(
      store,
      {
        sync: async (_d, bills) => {
          calls += 1;
          if (calls === 2) throw new Unreachable();
          return answer(bills);
        },
      },
      session,
    );
    expect(result).toEqual({ sent: BATCH, refused: 0, waiting: 5 });
    expect(store.items.size).toBe(5);
  });

  it('counts a bill the answer left out as waiting, and passes other failures up', async () => {
    const store = memoryBills();
    await store.put(bill(1));
    await store.put(bill(2));
    const partial = await flush(
      store,
      { sync: async (_d, bills) => answer(bills.slice(0, 1)) },
      session,
    );
    expect(partial).toEqual({ sent: 1, refused: 0, waiting: 1 });
    await expect(
      flush(store, { sync: async () => Promise.reject(new Error('bug')) }, session),
    ).rejects.toThrow('bug');
  });
});

describe('what the outbox says', () => {
  it('counts waiting, refused and others’ bills', () => {
    expect(outboxSummary([], session).text).toBe('Every bill is synced.');
    const text = outboxSummary(
      [bill(1), bill(2, { status: 'refused' }), bill(3, { orgId: 'org_b' })],
      session,
    ).text;
    expect(text).toBe(
      '1 bill waiting to sync · 1 bill not accepted · 1 bill of another business or tablet',
    );
    expect(sendable(bill(1), session)).toBe(true);
    expect(sendable(bill(1, { deviceId: 'pdv_b' }), session)).toBe(false);
    expect(refusalText('NUMBER_VOIDED')).toMatch(/voided/);
    expect(refusalText('SOMETHING_NEW')).toBe('It was not accepted.');
    expect(refusalText(undefined)).toBe('It was not accepted.');
    expect(new Unreachable().code).toBe('unreachable');
  });
});
