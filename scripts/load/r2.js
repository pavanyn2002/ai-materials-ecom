// k6 load test of R2's hot paths (R2-70, docs/design/security-and-load.md §10): search by photo,
// the cart with promotions, and the POS's sync. `pnpm load:setup` first, then `pnpm load:r2`
// (MULTIPLIER=10 by default: ten times the expected launch peak hour; DURATION=5m). As
// wave1.js: an open model per traffic class, requests straight to the services, and one
// X-Forwarded-For per virtual user, as the load balancer would send it.
//
// POS_PART and POS_PARTS split the run's tablets between runs on one set of fixtures: a bill
// number is used once, so two runs never share a tablet.
import { check } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Trend } from 'k6/metrics';

const F = JSON.parse(open('../../.local/load/fixtures.json'));
const PHOTO = open('../../.local/load/photo.png', 'b');
const MULTIPLIER = Number(__ENV.MULTIPLIER || 10);
const DURATION = __ENV.DURATION || '5m';
const POS_PART = Number(__ENV.POS_PART || 0);
const POS_PARTS = Number(__ENV.POS_PARTS || 1);
const R2 = F.r2;

/**
 * Requests per hour at the expected launch peak (design §10.1; owner to confirm). 360 visits in
 * the peak hour: one in ten searches by photo twice; 15% reach a cart, view it four times and
 * change it twice, one in three of them typing a coupon. 40 counters bill 15 times each, synced
 * as they go, catch up once with ten offline bills, and refresh their catalogue every 10 minutes.
 */
const LAUNCH_PEAK_PER_HOUR = {
  photo: 72,
  cartRead: 216,
  cartWrite: 126,
  posSync: 600,
  posBatch: 40,
  posRead: 240,
};
/** Bills in an offline catch-up. */
const BATCH = 10;

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

/** One customer per virtual user where it can, so carts rarely change under each other. */
const customer = () => F.tokens.customers[__VU % F.tokens.customers.length];
const pos = `${F.coreApi}/v1/orgs/${R2.pos.orgId}/pos`;
const DEVICES = R2.pos.devices.filter((_, i) => i % POS_PARTS === POS_PART);

/**
 * The next unused numbers: each call takes a slot from the test's own counter, so no two calls
 * send one number, and its tablet is the slot's (a tablet bills only from its own blocks).
 */
function numbers(count) {
  const slot = exec.scenario.iterationInTest;
  const device = DEVICES[slot % DEVICES.length];
  // posSync takes one number per slot from the front of a tablet's list, posBatch ten from the
  // back, so the two scenarios' counters never meet on a tablet.
  const round = Math.floor(slot / DEVICES.length);
  const list = device.numbers;
  const taken =
    count === 1
      ? [list[round]]
      : list.slice(list.length - (round + 1) * count, list.length - round * count);
  if (taken.some((n) => n === undefined)) throw new Error('out of POS numbers: run load:setup');
  return { device: device.id, numbers: taken };
}

const bill = (number) => ({
  clientId: uuid(),
  number,
  billedAt: new Date().toISOString(),
  lines: R2.pos.bill.lines,
  tenders: [{ method: 'cash', amountPaise: R2.pos.bill.totalPaise }],
  totals: R2.pos.bill.totals,
});

/** Every request the test makes: its traffic class, budget kind and how to build it. */
const ROUTES = {
  // Visitors: the photo is the body itself (visual-search.md §4); public, limited per client.
  'search.photo': [
    'photo',
    'photo',
    () => ['POST', `${R2.search}/v1/search/products/by-photo`, PHOTO, null, 'image/png'],
  ],
  // Customers: the cart prices its lines with the coupon and the automatic offer each time.
  'cart.view': ['cartRead', 'read', () => ['GET', `${F.coreApi}/v1/cart`, null, customer()]],
  'cart.line': [
    'cartWrite',
    'write',
    () => [
      'PUT',
      `${F.coreApi}/v1/cart/lines/${R2.cart.variantId}`,
      { quantity: 5 + Math.floor(Math.random() * 20), offerId: R2.cart.offerId },
      customer(),
    ],
  ],
  'cart.coupon': [
    'cartWrite',
    'write',
    () => ['PUT', `${F.coreApi}/v1/cart/coupon`, { code: R2.coupon }, customer()],
  ],
  // The seller's tablets: a bill synced as it is made, an offline catch-up, the catalogue.
  'pos.sync': [
    'posSync',
    'write',
    () => {
      const {
        device,
        numbers: [n],
      } = numbers(1);
      return ['POST', `${pos}/devices/${device}/sync`, { bills: [bill(n)] }, R2.pos.token];
    },
  ],
  'pos.sync.batch': [
    'posBatch',
    'write',
    () => {
      const { device, numbers: list } = numbers(BATCH);
      return ['POST', `${pos}/devices/${device}/sync`, { bills: list.map(bill) }, R2.pos.token];
    },
  ],
  'pos.catalogue': [
    'posRead',
    'read',
    () => ['GET', `${pos}/catalogue?locationId=${R2.pos.locationId}`, null, R2.pos.token],
  ],
};

/** k6 metric names take letters, digits and underscores only. */
const metricOf = (name) => `route_${name.replaceAll('.', '_')}`;
const trends = Object.fromEntries(
  Object.keys(ROUTES).map((name) => [name, new Trend(metricOf(name), true)]),
);
const routesOf = (cls) =>
  Object.entries(ROUTES)
    .filter(([, [c]]) => c === cls)
    .map(([name]) => name);

/** A sync answers 200 with a result per bill; every bill must be recorded, none refused. */
const recorded = (res) => {
  try {
    return JSON.parse(res.body).results.every((r) => r.outcome === 'recorded');
  } catch {
    return false;
  }
};

function call(name) {
  const [, kind, build] = ROUTES[name];
  const [method, url, body, token, type] = build();
  const binary = body instanceof ArrayBuffer;
  const headers = {
    'x-forwarded-for': `198.51.100.${(__VU % 250) + 1}`,
    ...(body ? { 'content-type': type || 'application/json' } : {}),
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
  const res = http.request(method, url, body && !binary ? JSON.stringify(body) : body, {
    headers,
    tags: { name, kind },
  });
  const ok = check(res, {
    [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300,
    ...(name.startsWith('pos.sync') ? { [`${name} recorded`]: recorded } : {}),
  });
  if (!ok && __ENV.LOG_FAILURES)
    console.warn(`${name} ${res.status} ${String(res.body).slice(0, 300)}`);
  trends[name].add(res.timings.duration);
}

const scenarios = {};
for (const cls of Object.keys(LAUNCH_PEAK_PER_HOUR)) {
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
    // R2-12's verify: photo queries under 300 ms p95; the PRD's API budgets for the rest.
    'http_req_duration{kind:photo}': ['p(95)<300'],
    'http_req_duration{kind:read}': ['p(95)<300'],
    'http_req_duration{kind:write}': ['p(95)<800'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max', 'count'],
};

export function run() {
  call(pick(routesOf(__ENV.CLASS)));
}

const ms = (v) => (v === undefined ? '-' : v.toFixed(0).padStart(6));

/** Per-route table and the budget lines, to stdout and to `.local/load/summary-r2-<n>x.json`. */
export function handleSummary(data) {
  const lines = [
    `R2 hot paths at ${MULTIPLIER}x the launch peak, ${DURATION}`,
    'route                       count   med    p95    p99    max',
  ];
  for (const name of Object.keys(ROUTES)) {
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
          : `${result.values['p(95)'].toFixed(0)} ms`;
      lines.push(`${outcome.ok ? 'PASS' : 'FAIL'}  ${metric} ${rule}  (${value})`);
    }
  }
  const dropped = data.metrics.dropped_iterations?.values.count ?? 0;
  lines.push(`requests ${data.metrics.http_reqs.values.count}, dropped iterations ${dropped}`);
  return {
    stdout: `${lines.join('\n')}\n`,
    [`.local/load/summary-r2-${MULTIPLIER}x.json`]: JSON.stringify(data, null, 2),
  };
}
