// Search's settings on core-api's register (configuration.md §10 S3; R2-74): the dispatch windows,
// the price bands and the synonyms in force, the shipped ones when core-api cannot answer or holds
// something that does not make sense, and a query that never waits; then a search that applies
// them (its index built with the register's synonyms).
import { fakeClock } from '@platform/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { DISPATCH_WINDOWS, offerPlan, PRICE_BANDS } from '../src/offer-filters';
import type { SearchResult } from '../src/query';
import {
  createSearchSettings,
  dispatchWindows,
  priceBandsInForce,
  SEARCH_SETTING_DEFAULTS,
  shippedSearchSettings,
  type SearchSettingKey,
} from '../src/settings';
import { SYNONYMS } from '../src/synonyms';
import { fakeCatalogue, startSearch, type TestSearch } from './harness';

type Values = Partial<Record<SearchSettingKey, unknown>>;

/** Settings over a register holding `values`, or one that cannot answer. */
function register(values: Values | 'down') {
  const reads: (readonly string[])[] = [];
  const settings = createSearchSettings({
    clock: fakeClock(new Date('2026-10-23T06:00:00.000Z')),
    read: async (keys) => {
      reads.push(keys);
      if (values === 'down') throw new Error('core-api down');
      return keys.flatMap((key) => (key in values ? [{ key, value: values[key] }] : []));
    },
  });
  return { settings, reads };
}

/** The values held after the background read a first call starts. */
async function held(values: Values) {
  const { settings } = register(values);
  await settings.list('search.offers.dispatch_windows_days');
  await new Promise((resolve) => setTimeout(resolve, 0));
  return settings;
}

describe('the values in force', () => {
  it('ships the constants the service had (C10)', () => {
    expect(SEARCH_SETTING_DEFAULTS).toEqual({
      'search.offers.dispatch_windows_days': [1, 3, 7],
      'search.offers.price_band_edges_paise': [50_000, 200_000, 1_000_000, 5_000_000],
      'search.synonyms.rules': [...SYNONYMS],
    });
  });

  it('reads the register’s windows and bands, and sets aside a list that does not rise', async () => {
    const settings = await held({
      'search.offers.dispatch_windows_days': [2, 5],
      'search.offers.price_band_edges_paise': [100_000, 900_000],
    });
    expect(await dispatchWindows(settings)).toEqual([2, 5]);
    expect(await priceBandsInForce(settings)).toEqual([
      { from: 0, to: 100_000 },
      { from: 100_000, to: 900_000 },
      { from: 900_000 },
    ]);
    const odd = await held({
      'search.offers.dispatch_windows_days': [5, 2],
      'search.offers.price_band_edges_paise': [],
    });
    expect(await dispatchWindows(odd)).toEqual(DISPATCH_WINDOWS);
    expect(await priceBandsInForce(odd)).toEqual(PRICE_BANDS);
  });

  it('answers a query at once with the shipped values while core-api cannot answer', async () => {
    const { settings, reads } = register('down');
    expect(await dispatchWindows(settings)).toEqual(DISPATCH_WINDOWS);
    expect(reads).toHaveLength(1);
    expect(await settings.synonyms()).toEqual(SYNONYMS);
    expect(await shippedSearchSettings.synonyms()).toEqual(SYNONYMS);
  });

  it('reads the synonyms afresh for a new index', async () => {
    const { settings, reads } = register({ 'search.synonyms.rules': ['mdf, fibreboard'] });
    expect(await settings.synonyms()).toEqual(['mdf, fibreboard']);
    expect(reads).toEqual([['search.synonyms.rules']]);
  });

  it('reads the synonyms afresh for a rebuild, and refuses to guess when core-api cannot answer', async () => {
    const up = register({ 'search.synonyms.rules': ['mdf, fibreboard'] });
    expect(await up.settings.freshSynonyms()).toEqual(['mdf, fibreboard']);
    await expect(register('down').settings.freshSynonyms()).rejects.toThrow(
      /synonyms could not be read from core-api \(core-api down\)/,
    );
  });

  it('keeps only a dispatch window in force', () => {
    expect(offerPlan({ dispatchWithin: '5' }, false, [2, 5])).toMatchObject({ dispatchWithin: 5 });
    expect(offerPlan({ dispatchWithin: '3' }, false, [2, 5])).toMatchObject({
      ignored: ['dispatchWithin=3'],
    });
  });
});

describe('a search on the register’s values', () => {
  let s: TestSearch | undefined;
  afterAll(async () => {
    await s?.close();
  });

  it('counts the register’s bands, filters by its windows and indexes its synonyms', async () => {
    const catalogue = fakeCatalogue();
    const boards = catalogue.category({ slug: 'boards', name: 'Boards' });
    const mdf = catalogue.product({ title: 'Medium density fibreboard', categoryId: boards.id });
    catalogue.offer(mdf.id, { pricePaise: '150000', inStock: true, dispatchDays: 2 });
    const settings = await held({
      'search.offers.dispatch_windows_days': [2, 5],
      'search.offers.price_band_edges_paise': [100_000],
      'search.synonyms.rules': ['mdf => fibreboard'],
    });
    s = await startSearch({ catalogue, settings });
    await s.indexAll();
    const res = await s.client().GET('/v1/search/products', {
      params: { query: { q: 'mdf', dispatchWithin: '2' } as never },
    });
    const result = res.data as unknown as SearchResult;
    expect(result.hits.map((hit) => hit.id)).toEqual([mdf.id]);
    expect(result.price).toEqual([
      { from: 0, to: 100_000, count: 0 },
      { from: 100_000, to: null, count: 1 },
    ]);
    expect(result.ignored).toEqual([]);
  });
});

describe('a rebuild while core-api cannot answer', () => {
  let s: TestSearch | undefined;
  afterAll(async () => {
    await s?.close();
  });

  it('stops before changing anything, rather than keep the shipped synonyms', async () => {
    s = await startSearch({ settings: register('down').settings });
    const before = await s.search.index.behind(s.alias);
    await expect(s.search.rebuild()).rejects.toMatchObject({
      code: 'SETTINGS_UNAVAILABLE',
      status: 503,
    });
    expect(await s.search.index.behind(s.alias)).toEqual(before);
    expect(await s.search.index.versions()).toEqual(before);
  });
});
