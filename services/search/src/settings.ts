// Search's settings on core-api's register (docs/design/configuration.md §6, §10 S3; R2-74): the
// dispatch windows the storefront filters by, the price bands it counts, and the synonyms. Read
// through `GET /internal/settings/values` as Payments and Comms read theirs, kept 30 seconds; a
// query never waits on core-api: the values held answer, else the shipped defaults (C10), and a
// value that does not make sense here (a list not rising) is set aside for the shipped one.
import type { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { createRemoteSettings, type Clock, type RemoteSettings } from '@platform/kernel';
import { DISPATCH_WINDOWS, PRICE_BANDS, type PriceBand } from './offer-filters';
import { SYNONYMS } from './synonyms';

/** The price bands' edges in paise: each band runs from one edge to the next, the last open. */
const SHIPPED_EDGES = PRICE_BANDS.slice(1).map((band) => band.from);

export const SEARCH_SETTING_DEFAULTS = {
  'search.offers.dispatch_windows_days': [...DISPATCH_WINDOWS] as number[],
  'search.offers.price_band_edges_paise': SHIPPED_EDGES,
  'search.synonyms.rules': [...SYNONYMS],
};
export type SearchSettingKey = keyof typeof SEARCH_SETTING_DEFAULTS;
export interface SearchSettings extends Pick<RemoteSettings<SearchSettingKey>, 'list'> {
  /**
   * The synonyms for the first index a starting service makes: read afresh, else the values held,
   * else the shipped ones, so a start never waits on core-api.
   */
  synonyms(): Promise<readonly string[]>;
  /**
   * The synonyms read afresh, for a rebuild: an index lives with its synonyms, so one built while
   * core-api cannot answer must not take the shipped ones silently (`SynonymsUnavailable`).
   * Absent without core-api (tests, tools): a rebuild then takes `synonyms`.
   */
  freshSynonyms?(): Promise<readonly string[]>;
}

/** Why a rebuild stops: the synonyms it would keep for the index's whole life cannot be read. */
export class SynonymsUnavailable extends Error {
  constructor(cause: unknown) {
    super(
      `the synonyms could not be read from core-api (${(cause as Error)?.message ?? String(cause)}); nothing was changed, try again`,
    );
    this.name = 'SynonymsUnavailable';
  }
}

export function createSearchSettings(deps: {
  read: (keys: readonly SearchSettingKey[]) => Promise<readonly { key: string; value: unknown }[]>;
  clock: Clock;
  onError?: (error: unknown) => void;
}): Required<SearchSettings> & Pick<RemoteSettings<SearchSettingKey>, 'invalidate'> {
  const remote = createRemoteSettings<SearchSettingKey>({
    defaults: SEARCH_SETTING_DEFAULTS,
    clock: deps.clock,
    read: deps.read,
    onError: deps.onError,
  });
  async function freshSynonyms(): Promise<readonly string[]> {
    let row: { key: string; value: unknown } | undefined;
    try {
      [row] = await deps.read(['search.synonyms.rules']);
    } catch (error) {
      throw new SynonymsUnavailable(error);
    }
    if (!isRules(row?.value)) throw new SynonymsUnavailable(new Error('no list of synonyms'));
    return row.value;
  }
  return {
    list: remote.list,
    invalidate: remote.invalidate,
    freshSynonyms,
    async synonyms() {
      try {
        const [row] = await deps.read(['search.synonyms.rules']);
        if (isRules(row?.value)) return row.value;
      } catch (error) {
        deps.onError?.(error);
      }
      return synonymsIn(remote);
    },
  };
}

/** Reads the keys through core-api's internal route, with Search's service token. */
export const coreApiSettingsRead =
  (client: ReturnType<typeof createCoreApiClient>) =>
  async (
    keys: readonly SearchSettingKey[],
  ): Promise<readonly { key: string; value: unknown }[]> => {
    const res = await client.GET('/internal/settings/values', {
      params: { query: { keys: keys.join(',') } },
    });
    if (!res.data) throw new Error(`settings read failed: HTTP ${res.response.status}`);
    return res.data.values;
  };

/** The shipped values alone: for Search built without core-api, as tests and tools are. */
export const shippedSearchSettings: SearchSettings = {
  list: async <T>(key: SearchSettingKey) => SEARCH_SETTING_DEFAULTS[key] as T[],
  synonyms: async () => SYNONYMS,
};

/** Whole numbers, each above the one before it (the registry's group check holds them so). */
const rising = (values: readonly unknown[]): values is number[] =>
  values.length > 0 &&
  values.every(
    (v, i) =>
      typeof v === 'number' &&
      Number.isSafeInteger(v) &&
      v > 0 &&
      (i === 0 || v > (values[i - 1] as number)),
  );

/** The dispatch windows in force: rising whole days, or the shipped ones. */
export async function dispatchWindows(settings: SearchSettings): Promise<readonly number[]> {
  const windows = await settings.list<unknown>('search.offers.dispatch_windows_days');
  return rising(windows) ? windows : DISPATCH_WINDOWS;
}

/** The price bands in force, from their rising edges, or the shipped ones. */
export async function priceBandsInForce(settings: SearchSettings): Promise<readonly PriceBand[]> {
  const edges = await settings.list<unknown>('search.offers.price_band_edges_paise');
  if (!rising(edges)) return PRICE_BANDS;
  return [0, ...edges].map((from, i) => (i < edges.length ? { from, to: edges[i]! } : { from }));
}

const isRules = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((rule) => typeof rule === 'string');

/** The synonyms held: the register's last read, or the shipped ones. */
async function synonymsIn(settings: Pick<SearchSettings, 'list'>): Promise<readonly string[]> {
  const rules = await settings.list<unknown>('search.synonyms.rules');
  return isRules(rules) ? rules : SYNONYMS;
}
