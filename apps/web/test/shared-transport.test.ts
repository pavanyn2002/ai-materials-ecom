// Shared transport for the buyer (shared-transport.md S3, S10, S14; plan TD-24): the trip on
// offer at checkout in each language (each supplier's window and share against its own freight,
// the rule, the saving, or why it is not on offer), an order's shared trip, and the readers of the
// tick and the trip's freight the order is placed with.
import { describe, expect, it } from 'vitest';
import {
  offerWords,
  sharedChosen,
  sharedTripFrom,
  tripOnOffer,
  tripWords,
  type SharedTripView,
  type TripOffer,
} from '../src/lib/account/shared-transport';

const money = (paise: string) => `₹${Number(paise) / 100}`;
const day = (date: string) => date;

const offer: TripOffer = {
  status: 'offered',
  reasons: [],
  allocation: 'weight',
  vehicleClass: 'three_wheeler',
  tripFreightPaise: '1204000',
  tripGstPaise: '216720',
  ownFreightPaise: '1208000',
  savingPaise: '4000',
  pickupDate: '2026-10-22',
  promisedDate: '2026-10-23',
  stops: [
    {
      sellerOrgId: 'org_2',
      sellerName: 'Second Seller',
      locationId: 'slo_2',
      seq: 1,
      windowFrom: '09:00',
      windowTo: '10:00',
      weightGrams: 100_000,
      volumeLitres: 90,
      sharePaise: '401333',
      shareGstPaise: '72240',
      ownFreightPaise: '404000',
    },
    {
      sellerOrgId: 'org_1',
      sellerName: 'Tiles Depot',
      locationId: 'slo_1',
      seq: 2,
      windowFrom: '10:00',
      windowTo: '11:00',
      weightGrams: 200_000,
      volumeLitres: 180,
      sharePaise: '802667',
      shareGstPaise: '144480',
      ownFreightPaise: '804000',
    },
  ],
};

const trip: SharedTripView = {
  id: 'trp_1',
  checkoutId: 'chk_1',
  status: 'planned',
  city: 'Bengaluru',
  vehicleClass: 'three_wheeler',
  allocation: 'weight',
  freightPaise: '1204000',
  gstPaise: '216720',
  ownFreightPaise: '1208000',
  stopChargePaise: '0',
  pickupDate: '2026-10-22',
  promisedDate: '2026-10-23',
  version: 1,
  stops: [
    {
      orderId: 'mto_2',
      sellerOrgId: 'org_2',
      sellerName: 'Second Seller',
      seq: 1,
      windowFrom: '09:00',
      windowTo: '10:00',
      weightGrams: 100_000,
      volumeLitres: 90,
      sharePaise: '401333',
      shareGstPaise: '72240',
      ownFreightPaise: '404000',
      status: 'cancelled',
    },
    {
      orderId: 'mto_1',
      sellerOrgId: 'org_1',
      sellerName: 'Tiles Depot',
      seq: 2,
      windowFrom: '10:00',
      windowTo: '11:00',
      weightGrams: 200_000,
      volumeLitres: 180,
      sharePaise: '802667',
      shareGstPaise: '144480',
      ownFreightPaise: '804000',
      status: 'booked',
    },
  ],
};

describe('the trip on offer at checkout (S10)', () => {
  it('shows each supplier’s window and share against its own, the rule and the saving', () => {
    const words = offerWords(offer, money, day, 'en');
    expect(words.choosable).toBe(true);
    expect(words.lines).toEqual([
      'These suppliers agreed to send their goods to your site in one vehicle, collected in turn on 2026-10-22. Each order stays its own: its own delivery proof, receipt, refund and return.',
      'Vehicle: A three-wheeler.',
      '1. Second Seller: collected 09:00–10:00. Its share of the freight: ₹4013.33 before GST, instead of ₹4040 on its own.',
      '2. Tiles Depot: collected 10:00–11:00. Its share of the freight: ₹8026.67 before GST, instead of ₹8040 on its own.',
      'The freight is shared by each supplier’s weight.',
      'Freight for the shared vehicle: ₹12040 before GST, instead of ₹12080. You save ₹40.',
    ]);
    expect(offerWords({ ...offer, allocation: 'equal' }, money, day, 'en').lines).toContain(
      'The freight is shared equally.',
    );
  });

  it('says why it is not on offer, and offers no tick', () => {
    const words = offerWords(
      { ...offer, status: 'unavailable', reasons: ['too_few_suppliers', 'site_too_small'] },
      money,
      day,
      'en',
    );
    expect(words).toEqual({
      choosable: false,
      lines: [
        'One shared vehicle is not on offer for this order: fewer than two of its suppliers share vehicles; it needs a larger vehicle than reaches the site.',
      ],
    });
    expect(offerWords(null, money, day, 'en')).toEqual({ lines: [], choosable: false });
  });

  it('speaks Hindi and Kannada', () => {
    for (const locale of ['hi', 'kn'] as const) {
      const lines = offerWords(offer, money, day, locale).lines;
      expect(lines).toHaveLength(6);
      expect(lines.join(' ')).toContain('Tiles Depot');
      expect(lines.join(' ')).toContain('₹8026.67');
      expect(lines.join(' ')).not.toMatch(/The freight|Vehicle:/);
    }
  });
});

describe('an order’s shared trip (S13, S14)', () => {
  it('shows the trip and each stop with where it stands', () => {
    expect(tripWords(trip, money, day, 'en')).toEqual([
      'One vehicle collects from 2 suppliers on 2026-10-22. Freight: ₹12040 before GST, shared as you agreed. Planned.',
      'Vehicle: A three-wheeler.',
      '1. Second Seller, 09:00–10:00: share ₹4013.33 before GST. Cancelled: its share is refunded with its order.',
      '2. Tiles Depot, 10:00–11:00: share ₹8026.67 before GST. Booked on the shared vehicle.',
      'The freight is shared by each supplier’s weight.',
    ]);
    expect(tripWords(null, money, day, 'en')).toEqual([]);
    for (const locale of ['hi', 'kn'] as const) {
      expect(tripWords(trip, money, day, locale)).toHaveLength(5);
    }
  });
});

describe('the readers (S3)', () => {
  it('reads the tick and the trip’s freight', () => {
    expect(sharedChosen('1')).toBe(true);
    expect(sharedChosen(['1', '0'])).toBe(true);
    expect(sharedChosen('yes')).toBe(false);
    expect(sharedChosen(undefined)).toBe(false);
    expect(sharedTripFrom(' 1204000 ')).toBe('1204000');
    expect(sharedTripFrom('12.40')).toBeUndefined();
    expect(sharedTripFrom('-1')).toBeUndefined();
    expect(sharedTripFrom(null)).toBeUndefined();
  });

  it('chooses only a trip on offer or applied', () => {
    expect(tripOnOffer(offer)).toBe(offer);
    expect(tripOnOffer({ ...offer, status: 'applied' })?.status).toBe('applied');
    expect(tripOnOffer({ ...offer, status: 'unavailable' })).toBeNull();
    expect(tripOnOffer(undefined)).toBeNull();
  });
});
