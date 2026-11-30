// The city registry as the site reads it (docs/design/cities.md §4.4): core-api's answer or null,
// the live cities the site serves, the chooser's groups, a city page over its CMS page, and the
// cities the sitemap lists.
import { describe, expect, it } from 'vitest';
import {
  chooserGroups,
  cityPageOf,
  fetchRegistry,
  liveNames,
  sitemapCities,
  statusEyebrow,
  type RegistryCity,
} from '../src/lib/city-registry';
import type { City } from '../src/lib/types';

const city = (slug: string, name: string, status: RegistryCity['status'], stateCode = '29') => ({
  slug,
  name,
  stateCode,
  status,
  pincodePrefixes: ['560'],
});
const CITIES: RegistryCity[] = [
  city('hyderabad', 'Hyderabad', 'live', '36'),
  city('chennai', 'Chennai', 'planned', '33'),
  city('bengaluru', 'Bengaluru', 'live'),
  city('pune', 'Pune', 'paused', '27'),
];
const answer = (status: number, body: unknown) => async () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('the city registry', () => {
  it('reads core-api’s answer, and nothing it cannot trust', async () => {
    expect(await fetchRegistry('http://core.test', answer(200, { cities: CITIES }))).toEqual(
      CITIES,
    );
    expect(await fetchRegistry('http://core.test', answer(503, {}))).toBeNull();
    expect(
      await fetchRegistry('http://core.test', answer(200, { cities: [{ slug: 'x' }] })),
    ).toBeNull();
    expect(
      await fetchRegistry('http://core.test', async () => {
        throw new Error('down');
      }),
    ).toBeNull();
  });

  it('serves the live cities and groups the chooser', () => {
    expect(liveNames(CITIES)).toEqual(['Bengaluru', 'Hyderabad']);
    const groups = chooserGroups(CITIES);
    expect(groups.working.map((c) => c.slug)).toEqual(['bengaluru', 'hyderabad', 'pune']);
    expect(groups.soon.map((c) => c.slug)).toEqual(['chennai']);
    expect(statusEyebrow('planned', 'en')).toBe('Coming soon');
  });

  it('generates a city page over the CMS page, keeping its id and intro', () => {
    const doc = {
      id: 7,
      slug: 'hyderabad',
      name: 'Hyd',
      state: 'TS',
      served: false,
      intro: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-02-01T00:00:00.000Z',
    } as City;
    expect(cityPageOf(CITIES[0]!, doc)).toMatchObject({
      id: 7,
      name: 'Hyderabad',
      state: 'Telangana',
      served: true,
      status: 'live',
      updatedAt: '2026-02-01T00:00:00.000Z',
    });
    expect(cityPageOf(CITIES[1]!, null)).toMatchObject({
      id: -1,
      slug: 'chennai',
      state: 'Tamil Nadu',
      served: false,
      status: 'planned',
    });
  });

  it('lists the registry’s launched cities in the sitemap, then the CMS’s own', () => {
    const cms = [
      { id: 3, slug: 'mysuru', name: 'Mysuru', state: 'Karnataka', served: true } as City,
      { id: 7, slug: 'hyderabad', name: 'Hyd', state: 'TS', served: false } as City,
    ];
    expect(sitemapCities(CITIES, cms).map((c) => [c.slug, c.served])).toEqual([
      ['hyderabad', true],
      ['bengaluru', true],
      ['pune', false],
      ['mysuru', true],
    ]);
    expect(sitemapCities(null, cms)).toEqual(cms);
  });
});
