// The prior price, pure (docs/design/consumer-protection-2026.md CP6): which changes record a
// history row, and the lowest earlier price in the window: its edges, an offer younger than the
// window, a price that rose, prices set while the offer could not be bought, and the basis switch.
import { describe, expect, it } from 'vitest';
import {
  historyChanged,
  lowestPriorPrice,
  priorPriceOf,
  priorWindowStart,
  type PricePoint,
} from '../src/modules/commerce';

const DAY_MS = 86_400_000;
const NOW = new Date('2027-01-31T12:00:00+05:30');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);
const at = (pricePaise: bigint, days: number, onSale = true): PricePoint => ({
  pricePaise,
  recordedAt: daysAgo(days),
  onSale,
});
const off = (pricePaise: bigint, days: number) => at(pricePaise, days, false);
const lowest = (history: PricePoint[], pricePaise: bigint, windowDays = 30) =>
  lowestPriorPrice(history, { pricePaise, now: NOW, windowDays });

describe('which changes record a history row', () => {
  it('a new offer, and a change of price, MRP or on-sale state; not one that keeps all three', () => {
    const state = { pricePaise: 1000n, mrpPaise: 1500n, onSale: true };
    expect(historyChanged(undefined, state)).toBe(true);
    expect(historyChanged(state, { ...state })).toBe(false);
    expect(historyChanged(state, { ...state, pricePaise: 900n })).toBe(true);
    expect(historyChanged(state, { ...state, mrpPaise: 1400n })).toBe(true);
    expect(historyChanged(state, { ...state, mrpPaise: null })).toBe(true);
    expect(historyChanged(state, { ...state, onSale: false })).toBe(true);
  });
});

describe('the lowest earlier price in the window', () => {
  it('is the lowest of the window’s earlier prices and the one in force at its start', () => {
    // 1200 from 40 days ago (in force at the start), 1100 from 20, 1300 from 10, 1000 today.
    const history = [at(1200n, 40), at(1100n, 20), at(1300n, 10), at(1000n, 2)];
    expect(lowest(history, 1000n)).toBe(1100n);
    // The price in force at the start counts when it is the lowest.
    expect(lowest([at(1050n, 40), at(1300n, 10), at(1000n, 2)], 1000n)).toBe(1050n);
    // Older prices before that do not.
    expect(lowest([at(900n, 60), at(1200n, 40), at(1000n, 2)], 1000n)).toBe(1200n);
  });

  it('counts a row at the window’s first instant as inside it', () => {
    const start = priorWindowStart(NOW, 30);
    expect(start).toEqual(daysAgo(30));
    const history = [
      at(1100n, 31),
      { pricePaise: 1500n, recordedAt: start, onSale: true },
      at(1000n, 1),
    ];
    // 1100 ended exactly at the start, so 1500 alone was in force in the window.
    expect(lowest(history, 1000n)).toBe(1500n);
    // One instant earlier and 1100 was in force at the start.
    const before = [
      at(1100n, 31),
      { pricePaise: 1500n, recordedAt: new Date(start.getTime() + 1), onSale: true },
      at(1000n, 1),
    ];
    expect(lowest(before, 1000n)).toBe(1100n);
  });

  it('counts an offer younger than the window from its first price (design Q5)', () => {
    expect(lowest([at(1200n, 5), at(1000n, 1)], 1000n)).toBe(1200n);
    // A new offer has no earlier price.
    expect(lowest([at(1000n, 5)], 1000n)).toBeNull();
    expect(lowest([], 1000n)).toBeNull();
  });

  it('is none when the price rose, or the earlier lowest is not above today’s', () => {
    expect(lowest([at(900n, 20), at(1000n, 2)], 1000n)).toBeNull();
    expect(lowest([at(1200n, 20), at(900n, 10), at(1000n, 2)], 1000n)).toBeNull();
    // An MRP-only change records today's price again: the run counts from its first row.
    expect(lowest([at(1200n, 20), at(1000n, 10), at(1000n, 3)], 1000n)).toBe(1200n);
  });

  it('is none once today’s price has held for the whole window', () => {
    expect(lowest([at(1200n, 60), at(1000n, 31)], 1000n)).toBeNull();
    expect(lowest([at(1200n, 60), at(1000n, 29)], 1000n)).toBe(1200n);
    expect(lowest([at(1200n, 60), at(1000n, 29)], 1000n, 7)).toBeNull();
  });

  it('ignores rows after now', () => {
    expect(lowest([at(1200n, 10), at(1000n, 2), at(800n, -1)], 1000n)).toBe(1200n);
  });
});

describe('prices nobody could buy at (withdrawn, taken down, location closed)', () => {
  it('never count: withdrawn, repriced high and re-listed lower shows no "was" price', () => {
    // On sale at 100 for weeks, withdrawn, set to 999 while withdrawn, re-listed at 100.
    const history = [at(100n, 40), off(100n, 2), off(999n, 2), at(100n, 0.001)];
    expect(lowest(history, 100n)).toBeNull();
    // Re-listed lower: the reference is the 100 it sold at, never the 999 it could not.
    expect(lowest([at(100n, 40), off(999n, 2), at(90n, 0.001)], 90n)).toBe(100n);
    expect(lowest([off(999n, 2), at(90n, 0.001)], 90n)).toBeNull();
  });

  it('do not count the price in force at the window’s start when it was off sale then', () => {
    // On sale at 150 long ago, taken down for months, restored at 100.
    expect(lowest([at(150n, 200), off(150n, 150), at(100n, 1)], 100n)).toBeNull();
    // Restored at 150 inside the window, then cut to 100: the 150 on sale counts.
    expect(lowest([at(150n, 200), off(150n, 150), at(150n, 20), at(100n, 1)], 100n)).toBe(150n);
  });

  it('end today’s run at an off-sale row, and show nothing while off sale now', () => {
    // Withdrawn and re-listed at today's price: the earlier on-sale prices still count.
    expect(lowest([at(120n, 20), at(100n, 10), off(100n, 5), at(100n, 1)], 100n)).toBeNull();
    expect(lowest([at(120n, 20), off(100n, 10), at(100n, 1)], 100n)).toBe(120n);
    expect(lowest([at(120n, 20), at(100n, 10), off(100n, 1)], 100n)).toBeNull();
  });
});

describe('the basis', () => {
  const history = [at(1200n, 20), at(1000n, 2)];
  const today = { pricePaise: 1000n, now: NOW };

  it('gives the lowest only with lowest_in_window; mrp and none carry no price', () => {
    expect(priorPriceOf(history, today, { basis: 'lowest_in_window', windowDays: 30 })).toEqual({
      basis: 'lowest_in_window',
      windowDays: 30,
      pricePaise: 1200n,
    });
    expect(priorPriceOf(history, today, { basis: 'mrp', windowDays: 30 })).toEqual({
      basis: 'mrp',
      windowDays: 30,
      pricePaise: null,
    });
    expect(priorPriceOf(history, today, { basis: 'none', windowDays: 30 })).toEqual({
      basis: 'none',
      windowDays: 30,
      pricePaise: null,
    });
  });
});
