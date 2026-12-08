// A reconciliation run's lookback, pure (payments-ledger.md §9, SVC-23): counted from the run's own
// IST day, never from the moment it runs.
import { describe, expect, it } from 'vitest';
import { istDayStart, lookbackStart } from '../src/reconciliation/reconciliation';

describe('lookbackStart', () => {
  it('ends the window with the run day, the lookback before it', () => {
    // 30 days back from the end of 15 March IST is the start of 14 February IST.
    expect(lookbackStart('2026-03-15', 30)).toEqual(istDayStart('2026-02-14'));
  });

  it('starts at an IST midnight, across a year end', () => {
    expect(lookbackStart('2026-01-01', 30).toISOString()).toBe('2025-12-02T18:30:00.000Z');
  });
});
