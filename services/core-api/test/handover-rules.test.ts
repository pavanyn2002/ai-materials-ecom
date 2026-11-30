// Store pickup and proof of handover's rules (docs/design/handover.md P1–P6, H1–H6; plan
// TD-19), pure: an identity document kept as its kind and last four only, a pickup slot within
// the counter's hours, the counter's check of who collects, a handover's position and method,
// and the dispute window.
import { AppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { handoverRules } from '../src/modules/commerce';

const {
  bookingOf,
  counterCheck,
  disputeOpen,
  disputeReasonOf,
  idLast4Of,
  methodOf,
  sameDocument,
  whereOf,
} = handoverRules;

const codeOf = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error instanceof AppError ? error.code : String(error);
  }
  return null;
};
const LIMITS = {
  today: '2026-11-14',
  lastDay: '2026-11-28',
  opensHour: 9,
  closesHour: 19,
  idCheck: true,
};
const slot = { slotDate: '2026-11-15', slotFrom: '10:00', slotTo: '12:00' };

describe('an identity document (P2)', () => {
  it('keeps the last four letters or digits only, and refuses a whole number', () => {
    expect(idLast4Of('ab-12')).toBe('AB12');
    expect(idLast4Of(' 1 2 3 4 ')).toBe('1234');
    expect(codeOf(() => idLast4Of('1234 5678 9012'))).toBe('ID_INVALID');
    expect(codeOf(() => idLast4Of('12'))).toBe('ID_INVALID');
    expect(codeOf(() => idLast4Of('12#4'))).toBe('ID_INVALID');
  });

  it('matches by kind and last four', () => {
    const given = { kind: 'driving_licence' as const, last4: 'X123' };
    expect(sameDocument(given, { kind: 'driving_licence', last4: 'X123' })).toBe(true);
    expect(sameDocument(given, { kind: 'aadhaar', last4: 'X123' })).toBe(false);
    expect(sameDocument(given, { kind: 'driving_licence', last4: 'X124' })).toBe(false);
  });
});

describe('a pickup booking (P1, P2)', () => {
  it('is a day within the window and a time within the counter’s hours', () => {
    expect(bookingOf({ ...slot, collector: 'self' }, LIMITS)).toEqual({
      ...slot,
      collector: 'self',
      collectorName: null,
      collectorPhone: null,
      collectorIdKind: null,
      collectorIdLast4: null,
      vehicleNumber: null,
    });
    const bad = (over: Record<string, unknown>) =>
      codeOf(() => bookingOf({ ...slot, collector: 'self', ...over } as never, LIMITS));
    expect(bad({ slotDate: '2026-11-13' })).toBe('BOOKING_INVALID');
    expect(bad({ slotDate: '2026-11-29' })).toBe('BOOKING_INVALID');
    expect(bad({ slotFrom: '08:30' })).toBe('BOOKING_INVALID');
    expect(bad({ slotTo: '19:30' })).toBe('BOOKING_INVALID');
    expect(bad({ slotFrom: '12:00', slotTo: '11:00' })).toBe('BOOKING_INVALID');
    expect(bad({ collector: 'cousin' })).toBe('BOOKING_INVALID');
    expect(bad({ vehicleNumber: 'not a plate' })).toBe('BOOKING_INVALID');
    expect(bad({ idKind: 'pan' })).toBe('BOOKING_INVALID');
  });

  it('names another collector with their document while identity is checked', () => {
    const other = {
      ...slot,
      collector: 'other',
      collectorName: ' Ravi Kumar ',
      collectorPhone: '98765 43210',
      idKind: 'driving_licence',
      idLast4: 'k123',
      vehicleNumber: 'ka 01 ab 1234',
    };
    expect(bookingOf(other, LIMITS)).toMatchObject({
      collector: 'other',
      collectorName: 'Ravi Kumar',
      collectorPhone: '9876543210',
      collectorIdKind: 'driving_licence',
      collectorIdLast4: 'K123',
      vehicleNumber: 'KA01AB1234',
    });
    expect(codeOf(() => bookingOf({ ...other, idKind: null, idLast4: null }, LIMITS))).toBe(
      'BOOKING_INVALID',
    );
    // With the business's identity check off, a name is enough.
    expect(
      bookingOf({ ...other, idKind: null, idLast4: null }, { ...LIMITS, idCheck: false }),
    ).toMatchObject({ collectorIdKind: null, collectorIdLast4: null });
    expect(codeOf(() => bookingOf({ ...other, collectorName: 'R' }, LIMITS))).toBe(
      'BOOKING_INVALID',
    );
    expect(codeOf(() => bookingOf({ ...other, collectorPhone: '12345' }, LIMITS))).toBe(
      'BOOKING_INVALID',
    );
    // Collecting oneself keeps no third person's details.
    expect(bookingOf({ ...other, collector: 'self' }, LIMITS)).toMatchObject({
      collectorName: null,
      collectorPhone: null,
    });
  });
});

describe('the counter (P3, P4)', () => {
  const named = {
    collector: 'other' as const,
    collectorName: 'Ravi Kumar',
    collectorIdKind: 'driving_licence' as const,
    collectorIdLast4: 'K123',
  };

  it('hands over to a named collector only with the document the buyer gave', () => {
    expect(
      counterCheck(
        named,
        { name: 'Ravi', idKind: 'driving_licence', idLast4: 'k123' },
        true,
        'The buyer',
      ),
    ).toEqual({
      authorized: true,
      check: {
        receivedBy: 'Ravi',
        receiverRole: 'collector',
        idKind: 'driving_licence',
        idLast4: 'K123',
      },
    });
    expect(
      counterCheck(named, { name: 'Ravi', idKind: 'aadhaar', idLast4: 'K123' }, true, 'The buyer'),
    ).toEqual({ authorized: false });
    expect(counterCheck(named, { name: 'Ravi' }, true, 'The buyer')).toEqual({ authorized: false });
    expect(counterCheck(named, undefined, true, 'The buyer')).toEqual({ authorized: false });
    // The identity check off: the code is the buyer's authorisation.
    expect(counterCheck(named, undefined, false, 'The buyer')).toMatchObject({
      authorized: true,
      check: { receivedBy: 'Ravi Kumar', receiverRole: 'collector' },
    });
  });

  it('without a named collector, whoever brings the code collects; what was shown is evidence', () => {
    expect(counterCheck(null, undefined, true, 'The buyer')).toEqual({
      authorized: true,
      check: { receivedBy: 'The buyer', receiverRole: 'buyer', idKind: null, idLast4: null },
    });
    expect(
      counterCheck(
        { collector: 'self', collectorName: null, collectorIdKind: null, collectorIdLast4: null },
        { name: 'Asha', idKind: 'pan', idLast4: '9z9z' },
        true,
        'The buyer',
      ),
    ).toMatchObject({ authorized: true, check: { receivedBy: 'Asha', idLast4: '9Z9Z' } });
    expect(codeOf(() => counterCheck(null, { name: 'Asha', idKind: 'pan' }, true, 'x'))).toBe(
      'COLLECTOR_INVALID',
    );
    expect(
      codeOf(() =>
        counterCheck(null, { name: 'Asha', idKind: 'pan', idLast4: '123456' }, true, 'x'),
      ),
    ).toBe('ID_INVALID');
  });
});

describe('a handover’s proof (H1, H6)', () => {
  it('keeps a position on the globe, rounded to six places', () => {
    expect(whereOf({ lat: 12.97159876, lng: 77.59456789 })).toEqual({
      lat: 12.971599,
      lng: 77.594568,
    });
    expect(whereOf(undefined)).toBeNull();
    expect(codeOf(() => whereOf({ lat: 91, lng: 0 }))).toBe('WHERE_INVALID');
    expect(codeOf(() => whereOf({ lat: Number.NaN, lng: 0 }))).toBe('WHERE_INVALID');
  });

  it('names its strongest proof: a code, a signature, else photos', () => {
    const none = { codeVerified: false, signatureMediaId: null, photoIds: [] };
    expect(methodOf({ ...none, codeVerified: true, photoIds: ['med_1'] })).toBe('code');
    expect(methodOf({ ...none, signatureMediaId: 'med_2', photoIds: ['med_1'] })).toBe('signature');
    expect(methodOf({ ...none, photoIds: ['med_1'] })).toBe('photo');
    expect(codeOf(() => methodOf(none))).toBe('PROOF_PHOTOS_INVALID');
  });

  it('may be disputed within the window, with words', () => {
    const at = new Date('2026-11-14T10:00:00Z');
    expect(disputeOpen(at, new Date('2026-11-17T10:00:00Z'), 72)).toBe(true);
    expect(disputeOpen(at, new Date('2026-11-17T10:00:01Z'), 72)).toBe(false);
    expect(disputeReasonOf('  Not our goods: wrong shade.  ')).toBe('Not our goods: wrong shade.');
    expect(codeOf(() => disputeReasonOf('no'))).toBe('REASON_INVALID');
  });
});
