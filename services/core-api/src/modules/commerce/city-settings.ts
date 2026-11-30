// Cities as settings (docs/design/configuration.md §10 S4, R2-75): the home city a listing's facts,
// an installation estimate and the site start from until a customer names their own, and the
// cities where a seller that offers it delivers samples the next working day. The defaults are the
// constants they replaced (C10). The spelling rule and the comparison are @platform/contracts'
// (`cities.ts`), shared with the site and Seller Hub.
import { CITY_PATTERN, cityKey, NEXT_DAY_CITIES_MAX } from '@platform/contracts/cities';
import { defineGroup, defineSetting, listOf, text } from '../settings';
import { LISTING_CITY } from './offer-rules';
import { SAMPLE_NEXT_DAY_CITY } from './sample-rules';

const common = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'commerce:manage',
  scopes: ['default'],
  public: true,
} as const;

export const HOME_CITY = defineSetting({
  ...common,
  key: 'commerce.cities.home',
  type: text(80, CITY_PATTERN),
  unit: 'text',
  default: LISTING_CITY,
  group: 'Storefront › Cities',
  label: 'Home city',
  help: 'The city listings show prices and delivery for, and the site starts in, until a customer names their own. Name a city the site serves: otherwise the site starts in the first city it serves.',
});

export const NEXT_DAY_SAMPLE_CITIES = defineSetting({
  ...common,
  key: 'commerce.samples.next_day_cities',
  type: listOf(text(80, CITY_PATTERN), NEXT_DAY_CITIES_MAX),
  unit: 'text',
  default: [SAMPLE_NEXT_DAY_CITY],
  group: 'Storefront › Samples',
  label: 'Next-day sample cities',
  help: 'Where a seller that offers it delivers samples the next working day, when it ships from the same city. At least one, each once.',
});

export const citySettings = [HOME_CITY, NEXT_DAY_SAMPLE_CITIES] as const;

/**
 * §2: the next-day cities name at least one city, each once however it is spelled, so the site,
 * Seller Hub and checkout never meet an empty list (which Seller Hub and the site would each read
 * differently).
 */
export const citySettingGroups = [
  defineGroup({
    keys: [NEXT_DAY_SAMPLE_CITIES],
    check: (values) => {
      const cities = values[NEXT_DAY_SAMPLE_CITIES.key] as string[];
      if (cities.length === 0) return ['next-day samples need at least one city'];
      return new Set(cities.map(cityKey)).size === cities.length ? [] : ['a city is listed twice'];
    },
  }),
];
