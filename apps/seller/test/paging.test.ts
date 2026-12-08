// A seller's offers are read page after page (offers.md §4), and a payout's row opens only a page
// the install has (editions.md §5 L11).
import { describe, expect, it } from 'vitest';
import { everyPage } from '../src/lib/offers';
import { releaseHref } from '../src/lib/payout';

describe('a list the API answers by pages', () => {
  it('follows the cursor until there is none, keeping every row once', async () => {
    const pages: Record<string, { rows: number[]; nextCursor: string | null }> = {
      start: { rows: [1, 2], nextCursor: '2' },
      '2': { rows: [3, 4], nextCursor: '4' },
      '4': { rows: [5], nextCursor: null },
    };
    const asked: (string | undefined)[] = [];
    const rows = await everyPage(async (cursor) => {
      asked.push(cursor);
      return pages[cursor ?? 'start']!;
    });
    expect(rows).toEqual([1, 2, 3, 4, 5]);
    expect(asked).toEqual([undefined, '2', '4']);
  });

  it('stops at a cursor that repeats, and passes a failed read on', async () => {
    let reads = 0;
    const rows = await everyPage(async () => {
      reads += 1;
      return { rows: [reads], nextCursor: '7' };
    });
    expect(rows).toEqual([1, 2]);
    await expect(
      everyPage(async () => {
        throw new Error('down');
      }),
    ).rejects.toThrow('down');
  });
});

describe('a released payout’s row', () => {
  const shop = new Set(['mor_1']);
  const projects = new Set(['mor_2']);
  const order = (purposeRef: string) => ({ purpose: 'order', purposeRef });
  it('opens the shop order, or the project order where the install has those', () => {
    expect(releaseHref(order('mor_1'), shop, null)).toBe('/seller-orders/mor_1');
    expect(releaseHref(order('mor_1'), shop, projects)).toBe('/seller-orders/mor_1');
    expect(releaseHref(order('mor_2'), shop, projects)).toBe('/orders/mor_2');
  });
  it('opens a shop order beyond the lists read where the install has no project orders', () => {
    expect(releaseHref(order('mor_9'), new Set(), null)).toBe('/seller-orders/mor_9');
  });
  it('is not a link where the order is in neither list and could be either kind', () => {
    // Before, it opened the project order's page, which a shop order is not found on.
    expect(releaseHref(order('mor_9'), shop, projects)).toBeNull();
  });
  it('is not a link to an order page for a release of something else', () => {
    expect(releaseHref({ purpose: 'quick_job', purposeRef: 'qj_1' }, shop, null)).toBeNull();
  });
});
