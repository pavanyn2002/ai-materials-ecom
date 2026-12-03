// R3's part of `pnpm load:setup` (R3-11, docs/design/security-and-load.md §15): what
// `scripts/load/r3.js` needs for R3's hot paths on the local stack after `pnpm smoke`. The smoke
// seller advertises the item R2's fixtures found with two campaigns, approved by Ops: a "main" one
// bidding on one word of its title with a budget the run cannot spend, so sponsored search answers
// with an ad all through the run, and a "probe" bidding on two words with a budget of a few
// clicks, which a burst of concurrent clicks must not overspend (sponsored-placement.md §5). The
// second live city (Hyderabad, from the smoke run) gets its packages for the multi-city traffic;
// packages are Projects' (docs/design/editions.md §2.2), so without Projects there is none.
import type { createCoreApiClient } from '../packages/contracts/src/clients/core-api/index';
import { check } from './smoke-kit';

type CoreApi = ReturnType<typeof createCoreApiClient>;

/** The campaigns' names; a rerun finds them again and starts a new day's budget only. */
const MAIN_NAME = 'Load test sponsored search (R3-11)';
const PROBE_NAME = 'Load test budget probe (R3-11)';
/** Main: ₹6 a click on one word, ₹1,00,000 a day (the most a day may be; never reached). */
const MAIN_BID = '600';
const MAIN_BUDGET = '10000000';
/** Probe: ₹9 a click on two words, a ₹20 day: a handful of counted clicks at most. */
const PROBE_BID = '900';
const PROBE_BUDGET = '2000';
/** The second live city (cities.md; the smoke run launches it). */
const SECOND_CITY = 'hyderabad';

export interface R3Fixtures {
  web: string;
  search: string;
  sellerOrgId: string;
  sellerToken: string;
  /** One word of the item's title (main campaign) and two (the probe). */
  keyword: string;
  probeKeyword: string;
  probeCampaignId: string;
  probeBudgetPaise: string;
  categorySlugs: string[];
  cities: { slug: string; packages: { slug: string; minQuantity: string }[] }[];
}

/** Lower-case words of letters only, three or more, as Search's normal form keeps them. */
const wordsOf = (title: string) =>
  [...new Set(title.toLowerCase().split(/[^a-z]+/))].filter((w) => w.length >= 3);

const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/** The campaign of this name, created if missing, approved and serving. */
async function campaign(
  seller: CoreApi,
  staff: CoreApi,
  orgId: string,
  input: { name: string; offerId: string; keyword: string; bid: string; budget: string },
): Promise<string> {
  const org = { params: { path: { orgId } } };
  const listed = await seller.GET('/v1/orgs/{orgId}/ads/campaigns', org);
  check(listed.data, `campaigns: ${JSON.stringify(listed.error)}`);
  let found = listed.data.campaigns.find((c) => c.name === input.name && c.status !== 'ended');
  if (!found) {
    const made = await seller.POST('/v1/orgs/{orgId}/ads/campaigns', {
      ...org,
      body: {
        name: input.name,
        offerIds: [input.offerId],
        dailyBudgetPaise: input.budget,
        startsOn: today(),
        endsOn: null,
        keywords: [{ keyword: input.keyword, bidPaise: input.bid }],
        categories: [],
      },
    });
    check(made.data, `campaign ${input.name}: ${JSON.stringify(made.error)}`);
    found = made.data;
  }
  const id = found.id;
  if (found.status === 'draft') {
    const sent = await seller.POST('/v1/orgs/{orgId}/ads/campaigns/{id}/status', {
      params: { path: { orgId, id } },
      body: { move: 'submit', version: found.version },
    });
    check(sent.data, `submitting ${input.name}: ${JSON.stringify(sent.error)}`);
    found = sent.data;
  }
  if (found.status === 'review') {
    const approved = await staff.POST('/admin/ads/campaigns/{id}/review', {
      params: { path: { id } },
      body: { decision: 'approve', note: 'Load test (R3-11).', version: found.version },
    });
    check(approved.data, `approving ${input.name}: ${JSON.stringify(approved.error)}`);
    found = approved.data;
  }
  if (found.status === 'paused') {
    const resumed = await seller.POST('/v1/orgs/{orgId}/ads/campaigns/{id}/status', {
      params: { path: { orgId, id } },
      body: { move: 'resume', version: found.version },
    });
    check(resumed.data, `resuming ${input.name}: ${JSON.stringify(resumed.error)}`);
    found = resumed.data;
  }
  check(found.status === 'active', `${input.name} is ${found.status}, not active`);
  return id;
}

/** Prepares R3's fixtures: the two campaigns and the cities' packages. */
export async function prepareR3(input: {
  web: string;
  search: string;
  staff: CoreApi;
  seller: CoreApi;
  sellerToken: string;
  sellerOrgId: string;
  /** The seller's item R2's fixtures found (on sale at a location). */
  offerId: string;
  locationId: string;
  categorySlugs: string[];
  /** Whether the edition has Projects' packages: the multi-city traffic reads them. */
  packages: boolean;
}): Promise<R3Fixtures> {
  const { seller, staff, sellerOrgId } = input;
  const items = await seller.GET('/v1/orgs/{orgId}/pos/catalogue', {
    params: { path: { orgId: sellerOrgId }, query: { locationId: input.locationId } },
  });
  const item = items.data?.items.find((i) => i.offerId === input.offerId);
  check(item, `the seller's item ${input.offerId}: ${JSON.stringify(items.error)}`);
  const words = wordsOf(item.title);
  check(words.length >= 2, `the item's title has too few words to bid on: ${item.title}`);
  const [first, second] = words as [string, string];
  const keyword = first;
  const probeKeyword = `${first} ${second}`;
  await campaign(seller, staff, sellerOrgId, {
    name: MAIN_NAME,
    offerId: input.offerId,
    keyword,
    bid: MAIN_BID,
    budget: MAIN_BUDGET,
  });
  const probeCampaignId = await campaign(seller, staff, sellerOrgId, {
    name: PROBE_NAME,
    offerId: input.offerId,
    keyword: probeKeyword,
    bid: PROBE_BID,
    budget: PROBE_BUDGET,
  });

  return {
    web: input.web,
    search: input.search,
    sellerOrgId,
    sellerToken: input.sellerToken,
    keyword,
    probeKeyword,
    probeCampaignId,
    probeBudgetPaise: PROBE_BUDGET,
    categorySlugs: input.categorySlugs,
    cities: input.packages ? await citiesWithPackages(staff) : [],
  };
}

/** The live cities with their packages: the smoke run's second city among them. */
async function citiesWithPackages(staff: CoreApi): Promise<R3Fixtures['cities']> {
  const registry = await staff.GET('/v1/cities');
  const live = (registry.data?.cities ?? []).filter((c) => c.status === 'live');
  check(
    live.some((c) => c.slug === SECOND_CITY),
    `${SECOND_CITY} is not live: run \`pnpm smoke\``,
  );
  const cities = [];
  for (const city of live) {
    const { data } = await staff.GET('/v1/packages', { params: { query: { city: city.slug } } });
    const packages = (data?.packages ?? []).map((p) => ({
      slug: p.slug,
      minQuantity: p.minQuantity,
    }));
    if (packages.length > 0) cities.push({ slug: city.slug, packages });
  }
  check(cities.length >= 2, `packages in only ${cities.map((c) => c.slug).join(', ')}`);
  return cities;
}
