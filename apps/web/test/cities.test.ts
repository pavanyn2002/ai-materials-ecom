// The cities the site starts from (configuration.md §10 S4, R2-75): the settings' values, the
// shipped ones when they are missing or unusable, and what they decide on the pages.
import { describe, expect, it } from 'vitest';
import { citiesFrom, siteCitiesOf } from '../src/lib/public-settings';
import { estimateCity } from '../src/lib/estimate';
import { decodePlace } from '../src/lib/storefront/place';
import { sampleDeliveryText } from '../src/lib/storefront/samples';

describe('the site’s cities', () => {
  it('reads the home city and the next-day sample cities, or the shipped ones', () => {
    expect(
      citiesFrom({
        'commerce.cities.home': 'Chennai',
        'commerce.samples.next_day_cities': ['Chennai', 'Bengaluru'],
      }),
    ).toEqual({ home: 'Chennai', nextDaySamples: ['Chennai', 'Bengaluru'] });
    expect(citiesFrom({})).toEqual({ home: 'Bengaluru', nextDaySamples: ['Bengaluru'] });
    expect(
      citiesFrom({ 'commerce.cities.home': 7, 'commerce.samples.next_day_cities': 'Chennai' }),
    ).toEqual({ home: 'Bengaluru', nextDaySamples: ['Bengaluru'] });
    // An empty list is read as Seller Hub reads it: the shipped city (core-api refuses one).
    expect(citiesFrom({ 'commerce.samples.next_day_cities': [] }).nextDaySamples).toEqual([
      'Bengaluru',
    ]);
  });

  it('reads the cities with the other public settings, in one answer', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(url);
      return new Response(
        JSON.stringify({ values: { 'commerce.cities.home': 'Chennai' }, policies: {} }),
      );
    }) as unknown as typeof fetch;
    expect(await siteCitiesOf('http://core-api.test', fetchImpl)).toEqual({
      home: 'Chennai',
      nextDaySamples: ['Bengaluru'],
    });
    expect(calls).toEqual(['http://core-api.test/v1/settings/public']);
  });

  it('prices in the home city when the visitor asks for none it serves', () => {
    expect(estimateCity(undefined, ['Bengaluru', 'Chennai'], 'Chennai')).toBe('Chennai');
    expect(estimateCity('Bengaluru', ['Bengaluru', 'Chennai'], 'Chennai')).toBe('Bengaluru');
    // However the setting or the link spells it, the served city's own spelling.
    expect(estimateCity('bengaluru', ['Bengaluru', 'Chennai'], 'Chennai')).toBe('Bengaluru');
    expect(estimateCity(undefined, ['Bengaluru', 'Chennai'], 'chennai ')).toBe('Chennai');
    expect(decodePlace('chennai|560001', ['Bengaluru', 'Chennai'], 'Bengaluru').city).toBe(
      'Chennai',
    );
    expect(estimateCity(undefined, [], 'Chennai')).toBe('Chennai');
    expect(estimateCity(undefined, ['Mysuru'])).toBe('Mysuru');
  });

  it('promises next-day samples only in a next-day city', () => {
    const next = { nextDay: true };
    expect(sampleDeliveryText(next, 'chennai', 'en', ['Chennai'])).toBe(
      'Delivered free, the next working day',
    );
    expect(sampleDeliveryText(next, 'Bengaluru', 'en', ['Chennai'])).toBe(
      'Delivered free with your order',
    );
    expect(sampleDeliveryText(next, 'Bengaluru', 'en')).toBe(
      'Delivered free, the next working day',
    );
    expect(sampleDeliveryText({ nextDay: false }, 'Chennai', 'en', ['Chennai'])).toBe(
      'Delivered free with your order',
    );
  });
});
