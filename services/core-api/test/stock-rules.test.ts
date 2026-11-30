// Stock freshness and the order of stock writes, pure (docs/design/offers.md §3.1, plan
// TD-08a): which counts apply, confirm or are kept out as stale, when the clock moves, how fresh a
// count reads per source, and which reasoned adjustments are refused.
import { describe, expect, it } from 'vitest';
import {
  adjustmentProblem,
  belowReserved,
  countStep,
  failureCode,
  FRESH_HOURS,
  isStaleCount,
  movedAt,
  observedWhen,
  onHandAfter,
  stockBound,
  stockFreshness,
  type StockClock,
} from '../src/modules/commerce';

const at = (hhmm: string) => new Date(`2026-10-13T${hhmm}:00.000Z`);

const offer = (over: Partial<StockClock> = {}): StockClock => ({
  stockTracked: true,
  stockOnHand: 40,
  stockObservedAt: at('06:00'),
  stockMovedAt: null,
  ...over,
});

describe('the order of stock writes (§3.1)', () => {
  it('bounds a count by the later of the last count and the last movement', () => {
    expect(stockBound(offer())).toEqual(at('06:00'));
    expect(stockBound(offer({ stockMovedAt: at('07:00') }))).toEqual(at('07:00'));
    expect(stockBound(offer({ stockObservedAt: null, stockMovedAt: null }))).toBeNull();
  });

  it('keeps out a count seen before the bound; a tie or a later one applies', () => {
    const sold = offer({ stockMovedAt: at('07:00') });
    expect(isStaleCount(sold, at('06:30'))).toBe(true);
    expect(isStaleCount(sold, at('07:00'))).toBe(false);
    expect(isStaleCount(sold, at('07:30'))).toBe(false);
    // An offer with no clock yet takes any count, as before TD-08a; an untracked one has none.
    expect(isStaleCount(offer({ stockObservedAt: null }), at('00:00'))).toBe(false);
    expect(isStaleCount(offer({ stockTracked: false }), at('00:00'))).toBe(false);
  });

  it('never takes a source’s time later than the count reached us', () => {
    expect(observedWhen(at('05:00'), at('06:00'))).toEqual(at('05:00'));
    expect(observedWhen(at('09:00'), at('06:00'))).toEqual(at('06:00'));
    expect(observedWhen(undefined, at('06:00'))).toEqual(at('06:00'));
  });

  it('moves stock_moved_at forward only, and never past now', () => {
    expect(movedAt({ stockMovedAt: at('07:00') }, at('06:00'), at('08:00'))).toEqual(at('07:00'));
    expect(movedAt({ stockMovedAt: at('07:00') }, at('07:30'), at('08:00'))).toEqual(at('07:30'));
    expect(movedAt({ stockMovedAt: null }, at('09:00'), at('08:00'))).toEqual(at('08:00'));
  });

  it('applies a new count, confirms a connector’s repeat, and ignores a form’s repeat', () => {
    expect(countStep(offer(), 50, at('07:00'), false)).toBe('apply');
    expect(countStep(offer(), 40, at('07:00'), true)).toBe('confirm');
    // Seller Hub's form sends every term: an unchanged count with a price edit confirms nothing.
    expect(countStep(offer(), 40, at('07:00'), false)).toBe('none');
    expect(countStep(offer(), 50, at('05:00'), true)).toBe('stale');
    expect(countStep(offer(), 40, at('05:00'), true)).toBe('stale');
    expect(countStep(offer(), null, at('07:00'), true)).toBe('none');
    expect(countStep(undefined, 5, at('07:00'), true)).toBe('apply');
    expect(countStep(offer({ stockTracked: false }), 5, at('00:00'), false)).toBe('apply');
  });
});

describe('freshness per source (§3.1, TD-08b reads it)', () => {
  const limits = FRESH_HOURS;
  const counted = (source: 'manual' | 'file' | 'api' | 'tally', when: Date) => ({
    stockTracked: true,
    stockObservedAt: when,
    stockSource: source,
  });

  it('is confirmed within its source’s limit and stale after it', () => {
    const now = new Date('2026-10-14T06:00:00.000Z');
    expect(stockFreshness(counted('api', at('06:00')), limits, now)).toBe('confirmed');
    expect(stockFreshness(counted('api', at('05:59')), limits, now)).toBe('stale');
    expect(stockFreshness(counted('manual', at('05:59')), limits, now)).toBe('confirmed');
  });

  it('is unconfirmed with no count, and untracked stock is always available', () => {
    const now = at('06:00');
    const none = { stockTracked: true, stockObservedAt: null, stockSource: null };
    expect(stockFreshness(none, limits, now)).toBe('unconfirmed');
    expect(stockFreshness({ ...none, stockTracked: false }, limits, now)).toBe('untracked');
  });

  it('ships the safe defaults the owner is asked to confirm', () => {
    expect(FRESH_HOURS).toEqual({ manual: 72, file: 48, api: 24, tally: 48 });
  });
});

describe('reasoned adjustments (§3.1)', () => {
  const stock = { stockTracked: true, stockOnHand: 10 };

  it('moves on hand by what came in or was spoiled, or sets the count', () => {
    expect(onHandAfter(10, { kind: 'received', quantity: 5 })).toBe(15);
    expect(onHandAfter(10, { kind: 'damaged', quantity: 3 })).toBe(7);
    expect(onHandAfter(10, { kind: 'counted', quantity: 0 })).toBe(0);
  });

  it('needs a reason, a whole quantity and tracked stock', () => {
    const code = (input: Parameters<typeof adjustmentProblem>[1], over = stock) =>
      adjustmentProblem(over, input)?.code ?? null;
    expect(code({ kind: 'damaged', quantity: 2, reason: 'Two boxes cracked' })).toBeNull();
    expect(code({ kind: 'counted', quantity: 0, reason: 'Shelf count' })).toBeNull();
    expect(code({ kind: 'received', quantity: 0, reason: 'Nothing' })).toBe('ADJUSTMENT_INVALID');
    expect(code({ kind: 'damaged', quantity: 1.5, reason: 'Half' })).toBe('ADJUSTMENT_INVALID');
    expect(code({ kind: 'damaged', quantity: 1, reason: '  ' })).toBe('ADJUSTMENT_INVALID');
    // In characters, as the database's char_length: two emoji are too short, three are enough.
    expect(code({ kind: 'damaged', quantity: 1, reason: '👍👍' })).toBe('ADJUSTMENT_INVALID');
    expect(code({ kind: 'damaged', quantity: 1, reason: '👍👍👍' })).toBeNull();
    expect(code({ kind: 'damaged', quantity: 1, reason: '👍'.repeat(500) })).toBeNull();
    expect(code({ kind: 'received', quantity: 1, reason: 'Lorry', observedAt: at('06:00') })).toBe(
      'ADJUSTMENT_INVALID',
    );
    expect(
      code({ kind: 'damaged', quantity: 1, reason: 'Wet' }, { ...stock, stockTracked: false }),
    ).toBe('STOCK_UNTRACKED');
  });

  it('refuses on hand below what checkouts hold', () => {
    expect(belowReserved(4, 3)?.code).toBe('STOCK_BELOW_RESERVED');
    expect(belowReserved(4, 4)).toBeNull();
  });
});

describe('connector runs (§3.1)', () => {
  it('keeps a failure code the table accepts, whatever its spelling', () => {
    expect(failureCode('NUMBER_NOT_ISSUED')).toBe('NUMBER_NOT_ISSUED');
    expect(failureCode('sku_unknown')).toBe('sku_unknown');
    expect(failureCode('9-bad code!')).toBe('bad_code_');
    expect(failureCode('___')).toBe('UNKNOWN');
    expect(failureCode('X'.repeat(80))).toHaveLength(60);
  });
});
