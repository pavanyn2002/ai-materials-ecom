// Buyer-chosen transport for the buyer (docs/design/buyer-transport.md T10–T15; TD-30): each way
// at checkout in each language (its price with GST and earliest day, a truck that needs a look, or
// why it is not on offer), the choices carried in the link and the order, a placed order's way and
// asks, and the ask's form reader.
import { describe, expect, it } from 'vitest';
import {
  askable,
  askFrom,
  choiceToken,
  chosenToken,
  optionWords,
  orderTransportWords,
  pickToken,
  transportChoices,
  transportPicks,
  wayText,
  type ConsignmentTransport,
  type OrderTransport,
  type TransportOption,
} from '../src/lib/account/transport';

const money = (paise: string) => `₹${Number(paise) / 100}`;
const day = (date: string) => date;
const SELLER = 'org_01M4T00000000000000000SEC1';
const LOCATION = 'slo_01M4T0000000000000000000A1';
const LOCALES = ['en', 'hi', 'kn'] as const;

const option = (over: Partial<TransportOption>): TransportOption => ({
  mode: 'seller',
  vehicleClass: null,
  available: true,
  reasons: [],
  freightPaise: '30000',
  gstPaise: '5400',
  totalPaise: '35400',
  earliestDate: '2026-12-01',
  windowFrom: '09:00',
  windowTo: '18:00',
  check: null,
  ...over,
});
const transport: ConsignmentTransport = {
  band: 'city',
  options: [
    option({ mode: 'courier', available: false, reasons: ['not_parcel'], totalPaise: null }),
    option({}),
    option({
      mode: 'truck',
      vehicleClass: 'mini_truck',
      freightPaise: '150000',
      gstPaise: '27000',
      totalPaise: '177000',
      check: 'review',
      reasons: ['site_not_stated'],
    }),
  ],
  chosen: { mode: 'truck', vehicleClass: 'mini_truck' },
  asked: null,
};
const part = { sellerOrgId: SELLER, locationId: LOCATION, transport };

describe('the ways at checkout (T10)', () => {
  it('says each way, its price and day, a truck needing a look, and why one is not on offer', () => {
    for (const locale of LOCALES) {
      const truck = optionWords(transport.options[2]!, money, day, locale);
      expect(truck.label.length).toBeGreaterThan(0);
      expect(truck.detail).toContain('₹1770');
      expect(truck.detail).toContain('2026-12-01');
      const courier = optionWords(transport.options[0]!, money, day, locale);
      expect(courier.detail).not.toContain('₹');
    }
    expect(optionWords(transport.options[2]!, money, day, 'en')).toEqual({
      label: 'Truck: Mini truck, for this order alone',
      detail:
        '₹1770 with GST, earliest 2026-12-01, 09:00–18:00. The load or the site needs a look before it leaves.',
    });
    expect(optionWords(transport.options[0]!, money, day, 'en').detail).toBe(
      'Not on offer: it is more than a parcel.',
    );
    expect(wayText({ mode: 'truck', vehicleClass: 'truck' }, 'en')).toBe(
      'Truck: HCV or trailer, for this order alone',
    );
    expect(optionWords(option({ mode: 'pickup', totalPaise: '0' }), money, day, 'en').detail).toBe(
      'No charge, earliest 2026-12-01, 09:00–18:00.',
    );
  });

  it('carries the choices in the link, well-formed and one per part', () => {
    const token = choiceToken(part, { mode: 'truck', vehicleClass: 'mini_truck' });
    expect(token).toBe(`${SELLER}~${LOCATION}~truck~mini_truck`);
    expect(chosenToken(part)).toBe(token);
    expect(
      choiceToken(
        { sellerOrgId: SELLER, locationId: null },
        { mode: 'seller', vehicleClass: null },
      ),
    ).toBe(`${SELLER}~city~seller`);
    const other = `${SELLER}~${LOCATION}~seller`;
    expect(transportChoices([token, 'nonsense', `${SELLER}~city~truck`])).toEqual([token]);
    // The last named for a part wins; a comma-joined link reads the same.
    expect(transportChoices([token, other])).toEqual([other]);
    expect(transportChoices(`${token},${other}`)).toEqual([other]);
    expect(transportChoices(undefined)).toEqual([]);
  });

  it('places the order with each part’s way and total, read back from the form', () => {
    const pick = pickToken(part, transport)!;
    expect(pick).toBe(`${SELLER}~${LOCATION}~truck~mini_truck~177000`);
    expect(transportPicks([pick, 'junk', `${SELLER}~city~seller~-1`])).toEqual([
      {
        sellerOrgId: SELLER,
        locationId: LOCATION,
        mode: 'truck',
        vehicleClass: 'mini_truck',
        totalPaise: '177000',
      },
    ]);
    expect(pickToken(part, { ...transport, chosen: null })).toBeNull();
  });
});

describe('a placed order’s way (T14, T15)', () => {
  const view: OrderTransport = {
    mode: 'truck',
    vehicleClass: 'mini_truck',
    band: 'city',
    earliestDate: '2026-12-01',
    windowFrom: '09:00',
    windowTo: '18:00',
    check: 'review',
    version: 1,
    freightPaise: '150000',
    freightGstPaise: '27000',
    options: transport.options,
    changes: [
      {
        id: 'tcr_01M4T00000000000000000TCR1',
        fromMode: 'truck',
        fromVehicle: 'mini_truck',
        toMode: 'seller',
        toVehicle: null,
        status: 'declined',
        note: 'Our tempo is booked.',
        askedAt: '2026-11-25T10:00:00.000Z',
        decidedAt: '2026-11-25T11:00:00.000Z',
      },
    ],
  };

  it('says the way, the freight as paid and each ask with the supplier’s words', () => {
    for (const locale of LOCALES) {
      const lines = orderTransportWords(view, money, day, locale);
      expect(lines).toHaveLength(4);
      expect(lines[1]).toContain('₹1500');
      expect(lines[3]).toContain('Our tempo is booked.');
    }
    expect(orderTransportWords(view, money, day, 'en')[2]).toBe(
      'Declined by the supplier: Truck: Mini truck, for this order alone to The seller’s own delivery.',
    );
  });

  it('offers the seller’s other ways shown at placement, none while one is asked or for a courier', () => {
    expect(askable(view).map((o) => o.mode)).toEqual(['seller']);
    const open = { ...view, changes: [{ ...view.changes[0]!, status: 'asked' as const }] };
    expect(askable(open)).toEqual([]);
    expect(askable({ ...view, mode: 'courier', vehicleClass: null })).toEqual([]);
  });

  it('reads the ask’s form', () => {
    const form = (way: string, version = '1') => {
      const data = new FormData();
      data.set('way', way);
      data.set('version', version);
      return data;
    };
    expect(askFrom(form('seller'))).toEqual({ mode: 'seller', version: 1 });
    expect(askFrom(form('truck~truck', '2'))).toEqual({
      mode: 'truck',
      vehicleClass: 'truck',
      version: 2,
    });
    expect(askFrom(form('truck~two_wheeler'))).toBeNull();
    expect(askFrom(form('courier'))).toBeNull();
    expect(askFrom(form('seller', ''))).toBeNull();
  });
});
