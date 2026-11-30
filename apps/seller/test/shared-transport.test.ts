// Shared transport in Seller Hub (shared-transport.md S2, S12, S14; plan TD-24): the opt-in's
// reader and words, and the supplier's own stop on a shared trip: its place, window, day and
// vehicle, what to do now, and nothing of other suppliers or money.
import { describe, expect, it } from 'vitest';
import { ERRORS, NOTICES } from '../src/lib/messages';
import {
  optInFrom,
  optInText,
  sharedTripLine,
  type SupplierTrip,
} from '../src/lib/shared-transport';

const form = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });

const trip: SupplierTrip = {
  pickupDate: '2026-10-22',
  stop: 2,
  stops: 3,
  windowFrom: '10:00',
  windowTo: '11:00',
  vehicleClass: 'mini_truck',
  status: 'planned',
  stopStatus: 'booked',
};

describe('the opt-in', () => {
  it('reads on or off with the version read, and refuses anything else', () => {
    expect(optInFrom(form({ optedIn: 'on', version: '0' }))).toEqual({
      optedIn: true,
      version: 0,
    });
    expect(optInFrom(form({ optedIn: 'off', version: '3' }))).toEqual({
      optedIn: false,
      version: 3,
    });
    expect(optInFrom(form({ optedIn: 'yes', version: '1' }))).toBeNull();
    expect(optInFrom(form({ optedIn: 'on', version: '-1' }))).toBeNull();
    expect(optInFrom(form({ optedIn: 'on', version: 'x' }))).toBeNull();
    expect(optInFrom(form({ optedIn: 'on' }))).toBeNull();
  });

  it('says what the choice means, and has its notice and error', () => {
    expect(optInText({ optedIn: true, version: 1 })).toContain('You share vehicles');
    expect(optInText({ optedIn: false, version: 0 })).toContain('do not share');
    expect(NOTICES.shared_transport_saved).toBeTruthy();
    expect(ERRORS['OPT_IN_CHANGED']).toBeTruthy();
  });
});

describe('the supplier’s stop on a shared trip (S12, S14)', () => {
  it('names its place, window, day and vehicle, and what to do now', () => {
    const line = sharedTripLine(trip);
    expect(line.tone).toBe('you');
    expect(line.text).toMatch(
      /^Stop 2 of 3 on one shared vehicle \(a mini truck\): collected 10:00–11:00 on /,
    );
    expect(line.text).toContain('have the goods packed for the window');
  });

  it('tells a stop that waits, travels apart, left or was cancelled', () => {
    expect(sharedTripLine({ ...trip, stopStatus: 'awaiting_acceptance' }).text).toContain(
      'Accept the order',
    );
    expect(sharedTripLine({ ...trip, stopStatus: 'off_trip' }).text).toContain('on its own');
    expect(sharedTripLine({ ...trip, stopStatus: 'collected' }).tone).toBe('done');
    expect(sharedTripLine({ ...trip, stopStatus: 'cancelled' }).tone).toBe('problem');
  });

  it('shows nothing of other suppliers or money', () => {
    expect(JSON.stringify(sharedTripLine(trip))).not.toMatch(/₹|paise|share of/i);
  });
});
