// The city registry's forms (docs/design/cities.md §4.4): PIN prefixes from a text field, a new
// city checked before core-api, the states to choose from, and what a city still needs.
import { describe, expect, it } from 'vitest';
import {
  citiesMessage,
  prefixesFrom,
  readinessGaps,
  readNewCity,
  STATE_OPTIONS,
  stateOptions,
  statesFrom,
  STATUS_BADGE,
} from '../src/lib/cities';
import { GST_STATES } from '@platform/contracts/gst-states';
import { errorText, noticeText } from '../src/lib/messages';

describe('city forms', () => {
  it('reads PIN prefixes separated by commas, spaces or lines, each once', () => {
    expect(prefixesFrom('500, 501\n500 5020')).toEqual(['500', '501', '5020']);
    expect(prefixesFrom('')).toEqual([]);
    expect(prefixesFrom('50')).toBeNull();
    expect(prefixesFrom('050')).toBeNull();
    expect(prefixesFrom('5000000')).toBeNull();
    expect(
      prefixesFrom(Array.from({ length: 51 }, (_, i) => String(100 + i)).join(',')),
    ).toBeNull();
  });

  it('checks a new city before core-api does', () => {
    expect(
      readNewCity({ slug: 'navi-mumbai', name: ' Navi Mumbai ', stateCode: '27', prefixes: '400' }),
    ).toEqual({
      ok: true,
      body: { slug: 'navi-mumbai', name: 'Navi Mumbai', stateCode: '27', pincodePrefixes: ['400'] },
    });
    for (const bad of [
      { slug: 'Navi', name: 'Navi', stateCode: '27', prefixes: '' },
      { slug: 'navi', name: 'N', stateCode: '27', prefixes: '' },
      { slug: 'navi', name: 'Navi', stateCode: '25', prefixes: '' },
      { slug: 'navi', name: 'Navi', stateCode: '27', prefixes: '4' },
    ]) {
      expect(readNewCity(bad).ok).toBe(false);
    }
  });

  it('lists the states by name with their codes', () => {
    expect(STATE_OPTIONS).toContainEqual({ value: '36', label: 'Telangana (36)' });
    expect(STATE_OPTIONS.find((s) => s.value === '25')).toBeUndefined();
    expect(STATUS_BADGE.planned.label).toBe('Coming soon');
  });

  it('offers and accepts a territory the list in force adds (adaptability.md §4.1)', () => {
    const added = { code: '39', name: 'New Territory', kind: 'ut', addressCode: 'NT' };
    const states = statesFrom({ 'tax.gst.states': [...GST_STATES, added] });
    expect(stateOptions(states)).toContainEqual({ value: '39', label: 'New Territory (39)' });
    const city = { slug: 'new-town', name: 'New Town', stateCode: '39', prefixes: '' };
    expect(readNewCity(city).ok).toBe(false);
    expect(readNewCity(city, states).ok).toBe(true);
    // No usable list in the answer: the shipped one, without 96 and 97 (not places a city is in).
    const shipped = statesFrom({ 'tax.gst.states': 'nonsense' });
    expect(stateOptions(shipped)).toEqual(STATE_OPTIONS);
    expect(STATE_OPTIONS.map((s) => s.value)).not.toContain('97');
    expect(readNewCity({ ...city, stateCode: 'KA' }, states).ok).toBe(false);
  });

  it('says what a city still needs', () => {
    expect(
      readinessGaps({
        city: { status: 'planned', stateCode: '33', pincodePrefixes: [] },
        registration: null,
        packages: 0,
      }),
    ).toEqual([
      'No GSTIN registered in Tamil Nadu',
      'No PIN prefixes: places match by name only',
      'No packages priced here yet',
    ]);
    expect(
      readinessGaps({
        city: { status: 'live', stateCode: '36', pincodePrefixes: ['500'] },
        registration: { gstin: '36AAAAA0000A1Z5' },
        packages: null,
      }),
    ).toEqual([]);
  });

  it('says what saving a person’s cities did, with the cache in mind (cities.md C7)', () => {
    expect(citiesMessage({ allCities: false, cities: ['hyderabad'], pending: false })).toBe(
      'Cities saved: hyderabad. Their queues follow within about a minute.',
    );
    expect(citiesMessage({ allCities: false, cities: ['hyderabad'], pending: true })).toMatch(
      /second admin approves/,
    );
    expect(citiesMessage({ allCities: true, cities: [], pending: false })).toBe(
      'Cities saved: every city.',
    );
  });

  it('puts the registry’s answers in words', () => {
    expect(errorText('CITY_NOT_REGISTERED')).toMatch(/state:<code>/);
    expect(noticeText('city_launched')).toMatch(/invoiced from its state’s GSTIN/);
  });
});
