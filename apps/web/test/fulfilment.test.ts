// A buyer's side of fulfilment (supplier-fulfilment.md F1, F2, F6, F7; TD-09): the site details
// form's reader and the words for a consignment's freight, in each language.
import { describe, expect, it } from 'vitest';
import {
  extraKindText,
  extraStatusText,
  freightNote,
  fulfilmentNotice,
  hasFulfilmentNews,
  siteFactsFrom,
  troubleText,
} from '../src/lib/account/fulfilment';

const form = (values: Record<string, string>) => ({ get: (name: string) => values[name] });
const SITE = {
  unloadingBy: 'supplier',
  floor: '2',
  lift: 'none',
  largestVehicle: 'three_wheeler',
  hoursFrom: '09:00',
  hoursTo: '18:00',
  instructions: ' Gate 2. ',
  version: '0',
};
const money = (paise: string) => `₹${Number(paise) / 100}`;

describe('the site details form', () => {
  it('reads what the site says', () => {
    expect(siteFactsFrom(form(SITE))).toEqual({
      unloadingBy: 'supplier',
      floor: 2,
      lift: 'none',
      largestVehicle: 'three_wheeler',
      hoursFrom: '09:00',
      hoursTo: '18:00',
      instructions: 'Gate 2.',
      version: 0,
    });
    expect(
      siteFactsFrom(form({ ...SITE, floor: '-1', hoursFrom: '', hoursTo: '', instructions: '' })),
    ).toMatchObject({ floor: -1, hoursFrom: null, hoursTo: null, instructions: null });
  });

  it('refuses what cannot be', () => {
    for (const change of [
      { unloadingBy: 'nobody' },
      { lift: 'crane' },
      { largestVehicle: 'ship' },
      { floor: '1.5' },
      { floor: '' },
      { version: 'x' },
      { hoursTo: '' },
      { hoursFrom: '18:00', hoursTo: '09:00' },
      { hoursFrom: '9am' },
      { instructions: 'x'.repeat(501) },
    ]) {
      expect(siteFactsFrom(form({ ...SITE, ...change }))).toBeNull();
    }
  });
});

describe('the freight explained', () => {
  it('says what unloading comes to, or why it is left out', () => {
    expect(
      freightNote(
        { unloading: 'included', unloadingPaise: '28500', vehicleFits: true },
        money,
        'en',
      ),
    ).toBe('Includes ₹285 before GST for unloading by the delivery crew, as this site asks.');
    expect(
      freightNote({ unloading: 'not_stated', unloadingPaise: '0', vehicleFits: null }, money, 'en'),
    ).toBe('Unloading is not included. Add this address’s site details to have it quoted.');
    expect(
      freightNote({ unloading: 'buyer', unloadingPaise: '0', vehicleFits: false }, money, 'en'),
    ).toBe(
      'Your own people unload: unloading is not in the freight. The vehicle for this load is larger than the site details say reaches it; our team may call you.',
    );
    expect(
      freightNote({ unloading: 'collected', unloadingPaise: '0', vehicleFits: null }, money, 'en'),
    ).toBeNull();
    expect(freightNote(null, money, 'en')).toBeNull();
  });

  it('says it in Hindi and Kannada', () => {
    const included = { unloading: 'included', unloadingPaise: '28500', vehicleFits: true } as const;
    expect(freightNote(included, money, 'hi')).toContain('₹285');
    expect(freightNote(included, money, 'hi')).toMatch(/[ऀ-ॿ]/);
    expect(freightNote(included, money, 'kn')).toMatch(/[ಀ-೿]/);
  });
});

describe('an order’s troubles and extra charges', () => {
  it('names each in the buyer’s words', () => {
    expect(extraKindText('redelivery', 'en')).toBe('Delivering again');
    expect(extraStatusText('proposed', 'en')).toBe('Waiting for your decision');
    expect(extraStatusText('approved', 'en')).toBe('You approved it');
    expect(troubleText('supplier_delay', 'en')).toBe(
      'The seller reported a delay. Our team is following it up.',
    );
    // A kind the buyer is not told of has no line.
    expect(troubleText('late', 'en')).toBeNull();
  });

  it('shows the block only when there is something to say', () => {
    const quiet = { expectedDate: null, troubles: [], extras: [] };
    expect(hasFulfilmentNews(quiet as never)).toBe(false);
    expect(hasFulfilmentNews({ ...quiet, expectedDate: '2026-10-19' } as never)).toBe(true);
  });

  it('reads only its own notice codes from the address', () => {
    expect(fulfilmentNotice('approved')).toBe('approved');
    expect(fulfilmentNotice('<script>')).toBeNull();
    expect(fulfilmentNotice(undefined)).toBeNull();
  });
});
