// City names (configuration.md §10 S4, R2-75): one spelling rule for the settings, one reading of
// them for the apps, and one comparison wherever two cities meet.
import { describe, expect, it } from 'vitest';
import {
  CITY_PATTERN,
  cityKey,
  findCity,
  hasCity,
  homeCityOf,
  nextDayCitiesOf,
  sameCity,
} from '../src/cities';

describe('cities', () => {
  it('compares trimmed, single-spaced and in lower case', () => {
    expect(cityKey('  Navi   Mumbai ')).toBe('navi mumbai');
    expect(sameCity('Bengaluru', ' bengaluru')).toBe(true);
    expect(sameCity('Bengaluru', 'Chennai')).toBe(false);
    expect(findCity(['Bengaluru', 'Chennai'], 'chennai')).toBe('Chennai');
    expect(findCity(['Bengaluru'], undefined)).toBeUndefined();
    expect(findCity(['Bengaluru'], '')).toBeUndefined();
    expect(hasCity(['Navi Mumbai'], 'navi  mumbai')).toBe(true);
  });

  it('spells a setting’s city as addresses do', () => {
    const fits = (city: string) => new RegExp(CITY_PATTERN).test(city);
    expect(['Bengaluru', 'Navi Mumbai', 'St. Thomas Mount', 'Vasco-da-Gama'].every(fits)).toBe(
      true,
    );
    expect([' Bengaluru', 'Pune ', 'Navi  Mumbai', 'B', 'Pune1', 'x'.repeat(81)].some(fits)).toBe(
      false,
    );
  });

  it('reads the settings as the registry may have saved them, else nothing', () => {
    expect(homeCityOf(' Chennai ')).toBe('Chennai');
    expect(homeCityOf(7)).toBeNull();
    expect(nextDayCitiesOf(['Chennai', 'Pune'])).toEqual(['Chennai', 'Pune']);
    // The registry refuses an empty list, so the apps never take one: the shipped city stands in.
    expect(nextDayCitiesOf([])).toBeNull();
    expect(nextDayCitiesOf('Chennai')).toBeNull();
    expect(nextDayCitiesOf(Array.from({ length: 21 }, () => 'Pune'))).toBeNull();
  });
});
