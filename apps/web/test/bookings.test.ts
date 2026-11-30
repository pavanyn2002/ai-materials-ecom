// The customer's own booking (scheduling.md S4, S5; G1, TP-12): which they may move or cancel
// here, and the move and cancel forms' values.
import { describe, expect, it } from 'vitest';
import {
  bookingIdOf,
  cancelReasonOf,
  changeable,
  changeableType,
  newStartOf,
} from '../src/lib/account/bookings';

const NOW = new Date('2026-10-13T06:00:00Z');
const BOOKING = `bkg_${'A'.repeat(26)}`;
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe('a customer’s own booking', () => {
  it('changes here while confirmed and not started, for consultations and inspections', () => {
    const booking = { type: 'site_visit', status: 'confirmed', startsAt: '2026-10-14T08:30:00Z' };
    expect(changeable(booking, NOW)).toBe(true);
    expect(changeable({ ...booking, type: 'consult' }, NOW)).toBe(true);
    expect(changeable({ ...booking, type: 'quick_job' }, NOW)).toBe(false);
    expect(changeable({ ...booking, status: 'rescheduled' }, NOW)).toBe(false);
    expect(changeable({ ...booking, startsAt: '2026-10-13T05:00:00Z' }, NOW)).toBe(false);
    expect(changeableType('viewing')).toBe(false);
  });

  it('reads the booking, the new start and the reason from the forms', () => {
    expect(bookingIdOf(form({ bookingId: BOOKING }))).toBe(BOOKING);
    expect(bookingIdOf(form({ bookingId: 'bkg_1' }))).toBeNull();
    expect(newStartOf(form({ startsAt: '2026-10-14T09:00:00.000Z' }))).toBe(
      '2026-10-14T09:00:00.000Z',
    );
    expect(newStartOf(form({ startsAt: '2026-10-14T14:30' }))).toBeNull();
    expect(newStartOf(form({}))).toBeNull();
    expect(cancelReasonOf(form({ reason: '  Away that week  ' }))).toBe('Away that week');
    expect(cancelReasonOf(form({ reason: 'no' }))).toBeNull();
    expect(cancelReasonOf(form({ reason: 'x'.repeat(501) }))).toBeNull();
  });
});
