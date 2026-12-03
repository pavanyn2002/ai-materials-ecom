// k6 load test of R3's hot paths (R3-11, docs/design/security-and-load.md §15): sponsored search
// (every first page of search and each collection runs the auction), clicks on sponsored results
// through the storefront, and multi-city traffic (the city registry, packages and prices in each
// live city, quotes in each). `pnpm load:setup` first, then `pnpm load:r3` (MULTIPLIER=10 by
// default: ten times the expected launch peak hour; DURATION=5m). As wave1.js and r2.js: an open
// model per traffic class, requests straight to the services (clicks to the storefront, which
// reports them to core-api), and one X-Forwarded-For per virtual user.
//
// The budget probe: at the start, a burst of concurrent clicks on the probe campaign, whose day
// budget covers a handful; the teardown checks that the day's spend never passed the budget
// (sponsored-placement.md §5: "spend never exceeds the day's budget under concurrent clicks").
import { check, sleep } from 'k6';
import http from 'k6/http';
import { Counter, Trend } from 'k6/metrics';

const F = JSON.parse(open('../../.local/load/fixtures.json'));
const R3 = F.r3;
const MULTIPLIER = Number(__ENV.MULTIPLIER || 10);
const DURATION = __ENV.DURATION || '5m';
/** Clicks in the probe's burst, and how many at once. */
const PROBE_CLICKS = Number(__ENV.PROBE_CLICKS || 60);
const PROBE_VUS = Number(__ENV.PROBE_VUS || 20);

/**
 * Requests per hour at the expected launch peak (design §15.1; owner to confirm). R1's 360 visits
 * in the peak hour: each searches twice (every first page runs the auction) and opens one
 * collection; one in twenty sponsored impressions is clicked. A third of visitors open the city
 * chooser, half read a city's packages and a quarter price one; 40 quotes an hour across cities.
 */
const LAUNCH_PEAK_PER_HOUR = {
  sponsoredSearch: 720,
  collection: 360,
  adClick: 36,
  cityRead: 360,
  cityPackages: 180,
  cityPrice: 90,
  cityQuote: 40,
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
const customer = () => F.tokens.customers[__VU % F.tokens.customers.length];
/** One address per virtual user (and per scenario), as the load balancer would pass it. */
const shopper = () => `198.51.${100 + (__VU % 100)}.${(__ITER % 250) + 1}`;
/** A shopper's browser following a link: what the click route counts (bot filtering, §5). */
const NAVIGATION = {
  'user-agent':
    'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  'sec-fetch-user': '?1',
  'sec-fetch-site': 'same-origin',
};

const searchUrl = (q) => `${R3.search}/v1/search/products?q=${encodeURIComponent(q)}&page=1`;
const collectionUrl = (q) =>
  `${R3.search}/v1/search/sponsored?q=${encodeURIComponent(q)}&placement=collection`;

/** Every request the test makes: its traffic class, budget kind and how to build it. */
const ROUTES = {
  'search.sponsored': ['sponsoredSearch', 'search', () => ['GET', searchUrl(R3.keyword)]],
  'search.collection': ['collection', 'search', () => ['GET', collectionUrl(R3.keyword)]],
  'cities.list': ['cityRead', 'read', () => ['GET', `${F.coreApi}/v1/cities`]],
  'cities.one': [
    'cityRead',
    'read',
    () => ['GET', `${F.coreApi}/v1/cities/${pick(R3.cities).slug}`],
  ],
  'city.packages': [
    'cityPackages',
    'read',
    () => ['GET', `${F.coreApi}/v1/packages?city=${pick(R3.cities).slug}`],
  ],
  'city.price': [
    'cityPrice',
    'read',
    () => {
      const city = pick(R3.cities);
      const p = pick(city.packages);
      return [
        'GET',
        `${F.coreApi}/v1/packages/${p.slug}/price?city=${city.slug}&quantity=${p.minQuantity}`,
      ];
    },
  ],
  'city.quote': [
    'cityQuote',
    'write',
    () => {
      const city = pick(R3.cities);
      const p = pick(city.packages);
      return [
        'POST',
        `${F.coreApi}/v1/packages/${p.slug}/quotes`,
        { city: city.slug, quantity: p.minQuantity },
        customer(),
        { 'idempotency-key': uuid() },
      ];
    },
  ],
};

const metricOf = (name) => `route_${name.replaceAll('.', '_')}`;
const trends = Object.fromEntries(
  [...Object.keys(ROUTES), 'ads.click', 'probe.search', 'probe.click'].map((name) => [
    name,
    new Trend(metricOf(name), true),
  ]),
);
const impressions = new Counter('sponsored_impressions');
const routesOf = (cls) =>
  Object.entries(ROUTES)
    .filter(([, [c]]) => c === cls)
    .map(([name]) => name);

function request(name, kind, method, url, body, token, extra) {
  const headers = {
    'x-forwarded-for': shopper(),
    ...(body ? { 'content-type': 'application/json' } : {}),
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(extra || {}),
  };
  const res = http.request(method, url, body ? JSON.stringify(body) : null, {
    headers,
    redirects: 0,
    tags: { name, kind },
  });
  trends[name].add(res.timings.duration);
  return res;
}

function call(name) {
  const [, kind, build] = ROUTES[name];
  const [method, url, body, token, extra] = build();
  const res = request(name, kind, method, url, body, token, extra);
  const ok = check(res, { [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
  if (!ok && __ENV.LOG_FAILURES)
    console.warn(`${name} ${res.status} ${String(res.body).slice(0, 300)}`);
  if (name.startsWith('search.')) {
    try {
      impressions.add(JSON.parse(res.body).sponsored.length);
    } catch {
      // Counted as a failed check above when the answer is not JSON.
    }
  }
  return res;
}

/**
 * A shopper's click: a search that shows an ad, then the storefront's click route, which sends
 * the shopper to the product (303) and reports the click. No ad shown, no click (not a failure:
 * the auction may answer none). The probe's searches are its own (`probe.search`, kind `probe`):
 * twenty at once on a cold stack is the budget test's burst, not the traffic model, so they are
 * shown in the table but kept out of the search budget (LOAD-1, security-and-load.md §15).
 */
function click(name, query, searchName = 'search.sponsored', searchKind = 'search') {
  const page = request(searchName, searchKind, 'GET', searchUrl(query));
  let token;
  try {
    token = JSON.parse(page.body).sponsored[0]?.adToken;
  } catch {
    token = undefined;
  }
  if (!token) return;
  const res = request(
    name,
    'write',
    'GET',
    `${R3.web}/api/ads/click?t=${encodeURIComponent(token)}`,
    null,
    null,
    NAVIGATION,
  );
  const ok = check(res, { [`${name} redirects to the product`]: (r) => r.status === 303 });
  if (!ok && __ENV.LOG_FAILURES) console.warn(`${name} ${res.status}`);
}

const scenarios = {
  // The budget probe first: concurrent clicks on a campaign whose day covers only a few.
  probe: {
    executor: 'shared-iterations',
    vus: PROBE_VUS,
    iterations: PROBE_CLICKS,
    maxDuration: '2m',
    exec: 'probe',
  },
};
/** The multi-city traffic reads Projects' packages: none without Projects (load-r3.ts). */
const CITY_CLASSES = ['cityRead', 'cityPackages', 'cityPrice', 'cityQuote'];
for (const cls of Object.keys(LAUNCH_PEAK_PER_HOUR)) {
  if (R3.cities.length === 0 && CITY_CLASSES.includes(cls)) continue;
  scenarios[cls] = {
    executor: 'constant-arrival-rate',
    rate: Math.max(1, Math.round(LAUNCH_PEAK_PER_HOUR[cls] * MULTIPLIER)),
    timeUnit: '1h',
    duration: DURATION,
    preAllocatedVUs: 5,
    maxVUs: 60,
    exec: 'run',
    env: { CLASS: cls },
  };
}

export const options = {
  scenarios,
  thresholds: {
    // R1's search budget for every page that runs the auction; the PRD's API budgets for the rest.
    'http_req_duration{kind:search}': ['p(95)<200'],
    'http_req_duration{kind:read}': ['p(95)<300'],
    'http_req_duration{kind:write}': ['p(95)<800'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
    sponsored_impressions: ['count>0'],
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max', 'count'],
};

export function run() {
  if (__ENV.CLASS === 'adClick') return click('ads.click', R3.keyword);
  call(pick(routesOf(__ENV.CLASS)));
}

export function probe() {
  click('probe.click', R3.probeKeyword, 'probe.search', 'probe');
}

/** The probe's day: what was spent against its budget, read as its seller after the clicks land. */
export function teardown() {
  sleep(5);
  const res = http.get(`${F.coreApi}/v1/orgs/${R3.sellerOrgId}/ads/campaigns`, {
    headers: { authorization: `Bearer ${R3.sellerToken}` },
    tags: { name: 'teardown', kind: 'teardown' },
  });
  let day;
  try {
    day = JSON.parse(res.body).campaigns.find((c) => c.id === R3.probeCampaignId)?.today ?? null;
  } catch {
    day = null;
  }
  const budget = BigInt(R3.probeBudgetPaise);
  check(day, {
    'the probe campaign is readable': (d) => d !== null,
    'the probe never spent past its day budget': (d) =>
      d !== null && BigInt(d.spentPaise) <= budget && BigInt(d.budgetPaise) <= budget,
  });
  console.log(
    `probe: ${day ? `${day.clicks} counted clicks, ${day.spentPaise} of ${day.budgetPaise} paise spent` : 'unreadable'}`,
  );
}

const ms = (v) => (v === undefined ? '-' : v.toFixed(0).padStart(6));

/** Per-route table and the budget lines, to stdout and to `.local/load/summary-r3-<n>x.json`. */
export function handleSummary(data) {
  const lines = [
    `R3 hot paths at ${MULTIPLIER}x the launch peak, ${DURATION}`,
    'route                       count   med    p95    p99    max',
  ];
  for (const name of Object.keys(trends)) {
    const m = data.metrics[metricOf(name)];
    if (!m || !m.values.count) continue;
    const v = m.values;
    lines.push(
      `${name.padEnd(26)} ${String(v.count).padStart(6)} ${ms(v.med)} ${ms(v['p(95)'])} ${ms(v['p(99)'])} ${ms(v.max)}`,
    );
  }
  lines.push('');
  for (const [metric, result] of Object.entries(data.metrics)) {
    if (!result.thresholds) continue;
    for (const [rule, outcome] of Object.entries(result.thresholds)) {
      const value =
        metric === 'http_req_failed' || metric === 'checks'
          ? `${(result.values.rate * 100).toFixed(2)}%`
          : metric === 'sponsored_impressions'
            ? `${result.values.count}`
            : `${result.values['p(95)'].toFixed(0)} ms`;
      lines.push(`${outcome.ok ? 'PASS' : 'FAIL'}  ${metric} ${rule}  (${value})`);
    }
  }
  const dropped = data.metrics.dropped_iterations?.values.count ?? 0;
  lines.push(`requests ${data.metrics.http_reqs.values.count}, dropped iterations ${dropped}`);
  return {
    stdout: `${lines.join('\n')}\n`,
    [`.local/load/summary-r3-${MULTIPLIER}x.json`]: JSON.stringify(data, null, 2),
  };
}
