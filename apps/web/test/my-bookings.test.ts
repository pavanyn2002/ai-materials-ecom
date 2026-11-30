// The customer's bookings and their own consultation (scheduling.md §4, FS-06): soonest first,
// each state's tone, and the submit's idempotency key as the form carries it.
import { describe, expect, it } from 'vitest';
import { bookingTone, newStartOf, soonestFirst, submitKeyOf } from '../src/lib/account/bookings';

describe('the bookings list', () => {
  it('puts the soonest first and gives each state its tone', () => {
    const rows = soonestFirst([
      { id: 'b', startsAt: '2026-12-02T05:30:00.000Z' },
      { id: 'a', startsAt: '2026-11-28T05:30:00.000Z' },
    ]);
    expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
    expect(bookingTone('confirmed')).toBe('safe');
    expect(bookingTone('no_show')).toBe('problem');
    expect(bookingTone('completed')).toBe('done');
    expect(bookingTone('cancelled')).toBe('neutral');
  });
});

describe('booking a consultation', () => {
  it('takes a free time and the submit key the form was drawn with', () => {
    const form = new FormData();
    form.set('startsAt', '2026-11-28T05:30:00.000Z');
    form.set('submitKey', '6f1c2b8a-3d4e-4f5a-8b6c-7d8e9f0a1b2c');
    expect(newStartOf(form)).toBe('2026-11-28T05:30:00.000Z');
    expect(submitKeyOf(form)).toBe('6f1c2b8a-3d4e-4f5a-8b6c-7d8e9f0a1b2c');
    form.set('submitKey', 'not-a-key');
    expect(submitKeyOf(form)).toBeNull();
  });
});
