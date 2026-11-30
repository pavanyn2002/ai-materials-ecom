// Bulk actions (ops-operations.md §4.5, O3): one at a time, failures named, codes in the URL.
import { describe, expect, it } from 'vitest';
import {
  bulkQuery,
  bulkReason,
  bulkText,
  MAX_ITEMS,
  MAX_NAMED,
  readBulk,
  runEach,
  selectedValues,
} from '../src/lib/bulk';

const id = (n: number, prefix = 'qjb') => `${prefix}_${String(n).padStart(26, '0')}`;
const JOB = /^qjb_[0-9A-HJKMNP-TV-Z]{26}$/;

describe('bulk', () => {
  it('runs each item in order, one at a time, and keeps going after a failure', async () => {
    const seen: string[] = [];
    let running = 0;
    const result = await runEach('confirm', [id(1), id(2), id(3)], async (item) => {
      running += 1;
      expect(running).toBe(1);
      seen.push(item);
      await Promise.resolve();
      running -= 1;
      if (item === id(2)) return 'VENDOR_DECLINED';
      return null;
    });
    expect(seen).toEqual([id(1), id(2), id(3)]);
    expect(result).toEqual({
      kind: 'confirm',
      done: 2,
      failed: [{ id: id(2), code: 'VENDOR_DECLINED' }],
      more: 0,
    });
  });

  it('counts a throw as a failure of that item only', async () => {
    const result = await runEach('publish', [id(1, 'rev'), id(2, 'rev')], async (item) => {
      if (item === id(1, 'rev')) throw new Error('network');
      return null;
    });
    expect(result.done).toBe(1);
    expect(result.failed).toEqual([{ id: id(1, 'rev'), code: 'failed' }]);
  });

  it('names at most MAX_NAMED failures and counts the rest', async () => {
    const ids = Array.from({ length: MAX_NAMED + 3 }, (_, i) => id(i));
    const result = await runEach('confirm', ids, async () => 'NOT_FOUND');
    expect(result.failed).toHaveLength(MAX_NAMED);
    expect(result.more).toBe(3);
  });

  it('round-trips a result through the URL', () => {
    const result = {
      kind: 'confirm' as const,
      done: 3,
      failed: [{ id: id(9), code: 'VENDOR_DECLINED' }],
      more: 2,
    };
    const query = bulkQuery(result);
    expect(query).toEqual({
      bulk: 'confirm',
      done: '3',
      failed: `${id(9)}:VENDOR_DECLINED`,
      more: '2',
    });
    expect(readBulk(query)).toEqual(result);
    expect(bulkQuery({ kind: 'publish', done: 1, failed: [], more: 0 })).toEqual({
      bulk: 'publish',
      done: '1',
      failed: undefined,
      more: undefined,
    });
    expect(readBulk({ bulk: 'publish', done: '1' })).toEqual({
      kind: 'publish',
      done: 1,
      failed: [],
      more: 0,
    });
  });

  it('ignores a crafted result', () => {
    expect(readBulk({})).toBeUndefined();
    expect(readBulk({ bulk: 'delete', done: '1' })).toBeUndefined();
    expect(readBulk({ bulk: 'confirm', done: 'x' })).toBeUndefined();
    expect(readBulk({ bulk: 'confirm', done: '1', failed: '<b>hi</b>:CODE' })).toBeUndefined();
    expect(readBulk({ bulk: 'confirm', done: '1', failed: `${id(1)}:not a code` })).toBeUndefined();
    expect(readBulk({ bulk: 'confirm', done: '1', more: 'lots' })?.more).toBe(0);
  });

  it('says what happened, naming each failure with its reason', () => {
    expect(bulkText({ kind: 'confirm', done: 3, failed: [], more: 0 })).toBe('3 confirmed.');
    expect(
      bulkText({
        kind: 'confirm',
        done: 3,
        failed: [{ id: id(1), code: 'VENDOR_DECLINED' }],
        more: 0,
      }),
    ).toBe(`3 confirmed, 1 failed: ${id(1)} (vendor declined).`);
    expect(
      bulkText({
        kind: 'publish',
        done: 0,
        failed: [
          { id: id(1, 'rev'), code: 'REVIEW_CHANGED' },
          { id: id(2, 'rev'), code: 'review_state' },
        ],
        more: 4,
      }),
    ).toBe(
      `0 published, 6 failed: ${id(1, 'rev')} (changed by the customer); ${id(2, 'rev')} (no longer pending); and 4 more.`,
    );
    expect(bulkReason('not_paid')).toBe('no longer waiting for confirmation');
    expect(bulkReason('START_IN_PAST')).toBe('start in past');
  });

  it('takes selected ids only when every one is well-formed', () => {
    expect(selectedValues([id(1), id(1), ` ${id(2)} `], JOB)).toEqual([id(1), id(2)]);
    expect(selectedValues([], JOB)).toBeNull();
    expect(selectedValues([id(1), 'qjb_bad'], JOB)).toBeNull();
    expect(selectedValues([id(1), new Blob()], JOB)).toBeNull();
    const many = Array.from({ length: MAX_ITEMS + 1 }, (_, i) => id(i));
    expect(selectedValues(many, JOB)).toBeNull();
  });
});
