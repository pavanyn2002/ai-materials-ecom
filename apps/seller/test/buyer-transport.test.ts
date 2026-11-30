// Transport options in Seller Hub (docs/design/buyer-transport.md T2, T13–T15; TD-30): the card's
// form reader (prices in rupees to paise, a way ticked or not, a missing version refused), what the
// card says, the order's way and the buyer's asks in the supplier's words, and the queue's line.
import { describe, expect, it } from 'vitest';
import {
  cardFrom,
  cardText,
  noteFrom,
  orderTransportLines,
  queueTransportLine,
  rupeesOf,
  type OrderTransport,
  type TransportCard,
} from '../src/lib/transport';

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const BASE = { version: '1', prepDays: '1', windowFrom: '9', windowTo: '18' };

describe('the card’s form (T2)', () => {
  it('reads the ways ticked and their prices per distance in paise', () => {
    const card = cardFrom(
      form({
        ...BASE,
        active: 'on',
        courier: 'on',
        own: 'on',
        'own.local': '200',
        'own.city': '300.50',
        'truck.mini_truck': 'on',
        'rate.mini_truck.city': '1,500',
        // A class not ticked is left out, whatever its prices say.
        'rate.truck.city': '4000',
      }),
    );
    expect(card).toEqual({
      active: true,
      courier: true,
      pickup: false,
      ownRates: { local: '20000', city: '30050', region: null, outstation: null },
      trucks: [
        {
          vehicleClass: 'mini_truck',
          rates: { local: null, city: '150000', region: null, outstation: null },
        },
      ],
      prepDays: 1,
      windowFrom: 9,
      windowTo: 18,
      version: 1,
    });
  });

  it('refuses a malformed price, a missing version or number, and sends an empty way for core-api to refuse', () => {
    expect(cardFrom(form({ ...BASE, own: 'on', 'own.city': 'abc' }))).toBeNull();
    expect(cardFrom(form({ ...BASE, own: 'on', 'own.city': '1.234' }))).toBeNull();
    expect(cardFrom(form({ ...BASE, version: '' }))).toBeNull();
    expect(cardFrom(form({ ...BASE, prepDays: '' }))).toBeNull();
    expect(cardFrom(form({ ...BASE, own: 'on' }))?.ownRates).toEqual({
      local: null,
      city: null,
      region: null,
      outstation: null,
    });
    expect(cardFrom(form(BASE))).toMatchObject({ active: false, ownRates: null, trucks: [] });
  });

  it('shows rupees back from paise, and says what the card offers', () => {
    expect(rupeesOf('30050')).toBe('300.50');
    expect(rupeesOf('150000')).toBe('1500');
    expect(rupeesOf(null)).toBe('');
    const card: TransportCard = {
      active: true,
      courier: true,
      pickup: true,
      ownRates: null,
      trucks: [
        {
          vehicleClass: 'pickup_truck',
          rates: { local: null, city: '1', region: null, outstation: null },
        },
      ],
      prepDays: 0,
      windowFrom: 9,
      windowTo: 18,
      version: 2,
    };
    expect(cardText(card)).toBe(
      'In force: buyers choose between our courier for parcels, LCV (pickup truck), store pickup.',
    );
    expect(cardText({ ...card, active: false })).toContain('Not in force');
  });
});

describe('an order’s way (T13–T15)', () => {
  const view: OrderTransport = {
    mode: 'truck',
    vehicleClass: 'mini_truck',
    band: 'city',
    earliestDate: '2026-12-01',
    windowFrom: '09:00',
    windowTo: '18:00',
    check: 'fits',
    version: 1,
    carriagePaise: '150000',
    changes: [
      {
        id: 'tcr_01M4T00000000000000000TCR1',
        fromMode: 'truck',
        fromVehicle: 'mini_truck',
        toMode: 'seller',
        toVehicle: null,
        status: 'asked',
        note: null,
        askedAt: '2026-11-25T10:00:00.000Z',
        decidedAt: null,
      },
    ],
  };

  it('says the way, the vehicle to send, the carriage and the ask', () => {
    const lines = orderTransportLines(view);
    expect(lines[0]).toContain('Mini truck, for this order alone');
    expect(lines[0]).toContain('09:00–18:00');
    expect(lines[1]).toContain('₹1,500');
    expect(lines[2]).toContain('Send this vehicle');
    expect(lines[3]).toBe(
      'The buyer asks to change Mini truck, for this order alone to Your own delivery.',
    );
    const courier = orderTransportLines({
      ...view,
      mode: 'courier',
      vehicleClass: null,
      carriagePaise: null,
      changes: [],
    });
    expect(courier).toHaveLength(1);
  });

  it('puts the way in the queue, with an ask waiting', () => {
    expect(
      queueTransportLine({
        mode: 'truck',
        vehicleClass: 'truck',
        earliestDate: '2026-12-01',
        changeAsked: true,
      }),
    ).toContain('the buyer asks to change it');
    expect(queueTransportLine(null)).toBeNull();
  });

  it('reads the supplier’s note', () => {
    expect(noteFrom('  Booked that day.  ')).toBe('Booked that day.');
    expect(noteFrom('')).toBeNull();
    expect(noteFrom('x'.repeat(301))).toBeUndefined();
  });
});
