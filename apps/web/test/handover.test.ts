// A buyer's store pickup, proof of handover and vehicle check (handover.md V7, P1–P6, H5, H6;
// plan TD-19): the booking form's reader (the document's last four only), a dispute's reader,
// a handover and a vehicle check in each language, and the page's notices.
import { describe, expect, it } from 'vitest';
import { freightNote } from '../src/lib/account/fulfilment';
import {
  bookingFrom,
  disputeFrom,
  handoverErrorNotice,
  handoverNotice,
  handoverText,
} from '../src/lib/account/handover';

const form = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });
const SLOT = { slotDate: '2026-11-15', slotFrom: '10:00', slotTo: '12:00' };
const money = (paise: string) => `₹${Number(paise) / 100}`;

describe('the booking form', () => {
  it('reads a slot and who collects, with only the last four of their document', () => {
    expect(bookingFrom(form({ ...SLOT, collector: 'self' }))).toEqual({
      ...SLOT,
      collector: 'self',
    });
    expect(
      bookingFrom(
        form({
          ...SLOT,
          collector: 'other',
          collectorName: ' Ravi Kumar ',
          collectorPhone: '98765 43210',
          idKind: 'driving_licence',
          idLast4: 'k1-23',
          vehicleClass: 'pickup_truck',
          vehicleNumber: 'ka 01 ab 1234',
          version: '2',
        }),
      ),
    ).toEqual({
      ...SLOT,
      collector: 'other',
      collectorName: 'Ravi Kumar',
      collectorPhone: '9876543210',
      idKind: 'driving_licence',
      idLast4: 'K123',
      vehicleClass: 'pickup_truck',
      vehicleNumber: 'KA01AB1234',
      version: 2,
    });
  });

  it('refuses a whole document number, half a document, or a slot that ends first', () => {
    const other = { ...SLOT, collector: 'other', collectorName: 'Ravi' };
    expect(
      bookingFrom(form({ ...other, idKind: 'aadhaar', idLast4: '1234 5678 9012' })),
    ).toBeNull();
    expect(bookingFrom(form({ ...other, idKind: 'aadhaar' }))).toBeNull();
    expect(bookingFrom(form({ ...other, collectorName: 'R' }))).toBeNull();
    expect(bookingFrom(form({ ...SLOT, slotTo: '09:00', collector: 'self' }))).toBeNull();
    expect(bookingFrom(form({ ...SLOT, collector: 'cousin' }))).toBeNull();
  });

  it('reads a dispute with enough words', () => {
    expect(disputeFrom('  Nobody named Ravi works here.  ')).toBe('Nobody named Ravi works here.');
    expect(disputeFrom('wrong')).toBeNull();
  });
});

describe('the words', () => {
  const handover = {
    kind: 'pickup' as const,
    dispatchId: null,
    method: 'code' as const,
    receivedBy: 'Ravi Kumar',
    collectorId: { kind: 'driving_licence' as const, last4: 'K123' },
  };

  it('says who took the goods and how, in each language', () => {
    expect(handoverText(handover, '15 Nov, 10:30', 'en')).toBe(
      'Collected at the counter on 15 Nov, 10:30 to Ravi Kumar, checked by code. They showed a document ending K123.',
    );
    expect(
      handoverText(
        {
          ...handover,
          kind: 'delivery',
          dispatchId: 'odp_1',
          method: 'signature',
          collectorId: null,
        },
        'today',
        'en',
      ),
    ).toBe('A part was delivered on today to Ravi Kumar, signed for.');
    for (const locale of ['hi', 'kn'] as const) {
      const text = handoverText(handover, 'x', locale);
      expect(text).toContain('Ravi Kumar');
      expect(text).toContain('K123');
      expect(text).not.toContain('Collected');
    }
  });

  it('says what the vehicle check asks, before payment', () => {
    const freight = {
      unloading: 'buyer' as const,
      unloadingPaise: '0',
      vehicleFits: false,
      vehicle: {
        status: 'unsuitable' as const,
        needed: 'truck' as const,
        vehicle: 'truck' as const,
        siteLargest: 'mini_truck' as const,
        load: null,
        reasons: ['site_too_small' as const],
      },
    };
    expect(freightNote(freight, money, 'en')).toBe(
      'Your own people unload: unloading is not in the freight. As it stands, no vehicle we can send brings this to the site: it needs a larger vehicle than reaches the site. Our team may call you; you can change the site details or the order.',
    );
    expect(
      freightNote(
        {
          unloading: 'collected',
          unloadingPaise: '0',
          vehicleFits: null,
          vehicle: { ...freight.vehicle, status: 'review', reasons: ['heavy_piece'] },
        },
        money,
        'en',
      ),
    ).toBe('Before it leaves, the vehicle is checked: a piece is too heavy to unload by hand.');
    expect(freightNote(freight, money, 'hi')).toContain('साइट');
  });

  it('has a notice for each code the page comes back with', () => {
    expect(handoverNotice('booked')).toBe('booked');
    expect(handoverNotice('nonsense')).toBeNull();
    expect(handoverErrorNotice('BOOKING_CHANGED')).toBe('changed');
    expect(handoverErrorNotice('DISPUTE_WINDOW_CLOSED')).toBe('closed');
    expect(handoverErrorNotice(undefined)).toBe('failed');
  });
});
