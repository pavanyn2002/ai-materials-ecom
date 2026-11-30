// k6 load test of Wave 2's surfaces (R1-62, R1-52 repeated for the storefront and Seller Hub;
// docs/rehearsals/wave2.md): the storefront's catalogue, product pages, search and cart, and a
// seller's day in Seller Hub (orders, offers, stock, insights). `pnpm load:setup` first, then
// `pnpm load:wave2` (MULTIPLIER=10 by default: ten times the expected Wave 2 peak hour; DURATION=5m).
// As wave1.js, r2.js and r3.js: an open model per traffic class, requests straight to the services,
// one X-Forwarded-For per virtual user.
import { check } from 'k6';
import http from 'k6/http';
import { Trend } from 'k6/metrics';

const F = JSON.parse(open('../../.local/load/fixtures.json'));
const MULTIPLIER = Number(__ENV.MULTIPLIER || 10);
const DURATION = __ENV.DURATION || '5m';
const CATEGORY = 'smoke-site-materials';
const PRODUCT = 'smoke-floor-tile';

/**
 * Requests per hour at the expected Wave 2 peak (owner to confirm, with Q1): R1's 360 visits in the
 * peak hour, each browsing two category pages and three product pages and searching twice; 15% view
 * a cart four times and change it twice (R2's model). Twenty active sellers check orders every five
 * minutes and open each, read their offers twice an hour and update stock six times an hour, and
 * read their insights three times an hour.
 */
const PEAK_PER_HOUR = {
  category: 720,
  product: 1080,
  search: 720,
  cartView: 216,
  cartChange: 126,
  sellerOrders: 240,
  sellerOrder: 240,
  sellerOffers: 40,
  sellerStock: 120,
  sellerInsights: 60,
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const customer = () => F.tokens.customers[__VU % F.tokens.customers.length];
const shopper = () => `198.51.${100 + (__VU % 100)}.${(__ITER % 250) + 1}`;
const SELLER = F.r2.pos;
const sellerUrl = (path) => `${F.coreApi}/v1/orgs/${SELLER.orgId}${path}`;

/** Every request: its class, budget kind and how to build it (from setup's data). */
const ROUTES = {
  'storefront.category': [
    'category',
    'read',
    () => ['GET', `${F.coreApi}/v1/catalogue/categories/${CATEGORY}/products?city=Bengaluru`],
  ],
  'storefront.product': [
    'product',
    'read',
    () => ['GET', `${F.coreApi}/v1/catalogue/products/${PRODUCT}?city=Bengaluru`],
  ],
  'storefront.search': [
    'search',
    'search',
    () => ['GET', `${F.r2.search}/v1/search/products?q=${pick(['tile', 'vitrified', 'adhesive'])}`],
  ],
  'cart.view': ['cartView', 'read', () => ['GET', `${F.coreApi}/v1/cart`, null, customer()]],
  'cart.line': [
    'cartChange',
    'write',
    () => [
      'PUT',
      `${F.coreApi}/v1/cart/lines/${F.r2.cart.variantId}`,
      { quantity: 1 + Math.floor(Math.random() * 5), offerId: F.r2.cart.offerId },
      customer(),
    ],
  ],
  'seller.orders': [
    'sellerOrders',
    'read',
    () => ['GET', sellerUrl('/seller-orders'), null, SELLER.token],
  ],
  'seller.order': [
    'sellerOrder',
    'read',
    (d) =>
      d.orderIds.length
        ? ['GET', sellerUrl(`/seller-orders/${pick(d.orderIds)}`), null, SELLER.token]
        : ['GET', sellerUrl('/seller-orders'), null, SELLER.token],
  ],
  'seller.offers': [
    'sellerOffers',
    'read',
    () => ['GET', sellerUrl('/offers'), null, SELLER.token],
  ],
  'seller.stock': [
    'sellerStock',
    'write',
    (d) => [
      'PUT',
      sellerUrl('/offers'),
      { ...d.offer, stock: 500 + Math.floor(Math.random() * 500) },
      SELLER.token,
    ],
  ],
  'seller.insights': [
    'sellerInsights',
    'read',
    () => ['GET', sellerUrl('/insights'), null, SELLER.token],
  ],
};

const metricOf = (name) => `route_${name.replaceAll('.', '_')}`;
const trends = Object.fromEntries(
  Object.keys(ROUTES).map((name) => [name, new Trend(metricOf(name), true)]),
);
const routesOf = (cls) =>
  Object.entries(ROUTES)
    .filter(([, [c]]) => c === cls)
    .map(([name]) => name);

const scenarios = {};
for (const cls of Object.keys(PEAK_PER_HOUR)) {
  scenarios[cls] = {
    executor: 'constant-arrival-rate',
    rate: Math.max(1, Math.round(PEAK_PER_HOUR[cls] * MULTIPLIER)),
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
    'http_req_duration{kind:search}': ['p(95)<200'],
    'http_req_duration{kind:read}': ['p(95)<300'],
    'http_req_duration{kind:write}': ['p(95)<800'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max', 'count'],
};

/** The seller's offer to update stock on, as it is, and their orders to open. */
export function setup() {
  const auth = { headers: { authorization: `Bearer ${SELLER.token}` } };
  const offers = JSON.parse(http.get(sellerUrl('/offers'), auth).body).offers || [];
  // A located offer (a price list's city-wide one has no stock to update), kept as it is but its stock.
  const located = offers.filter((o) => o.locationId);
  const found = located.find((o) => o.variantId === F.r2.cart.variantId) || located[0];
  if (!found)
    throw new Error('the smoke seller has no located offer: run pnpm smoke and load:setup');
  const orders = JSON.parse(http.get(sellerUrl('/seller-orders'), auth).body).orders || [];
  return {
    offer: {
      variantId: found.variantId,
      locationId: found.locationId,
      pricePaise: found.pricePaise,
      ...(found.mrpPaise ? { mrpPaise: found.mrpPaise } : {}),
      unit: found.unit,
      leadDays: found.leadDays,
      minQuantity: found.minQuantity,
      ...(found.maxQuantity ? { maxQuantity: found.maxQuantity } : {}),
      ...(found.lowStockThreshold ? { lowStockThreshold: found.lowStockThreshold } : {}),
    },
    orderIds: orders.slice(0, 50).map((o) => o.id),
  };
}

export function run(data) {
  const name = pick(routesOf(__ENV.CLASS));
  const [, kind, build] = ROUTES[name];
  const [method, url, body, token] = build(data);
  const res = http.request(method, url, body ? JSON.stringify(body) : null, {
    headers: {
      'x-forwarded-for': shopper(),
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    redirects: 0,
    tags: { name, kind },
  });
  trends[name].add(res.timings.duration);
  const ok = check(res, { [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
  if (!ok && __ENV.LOG_FAILURES)
    console.warn(`${name} ${res.status} ${String(res.body).slice(0, 300)}`);
}

const ms = (v) => (v === undefined ? '-' : v.toFixed(0).padStart(6));

export function handleSummary(data) {
  const lines = [
    `Wave 2 storefront and Seller Hub at ${MULTIPLIER}x the launch peak, ${DURATION}`,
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
          : `${result.values['p(95)'].toFixed(0)} ms`;
      lines.push(`${outcome.ok ? 'PASS' : 'FAIL'}  ${metric} ${rule}  (${value})`);
    }
  }
  const dropped = data.metrics.dropped_iterations?.values.count ?? 0;
  lines.push(`requests ${data.metrics.http_reqs.values.count}, dropped iterations ${dropped}`);
  return {
    stdout: `${lines.join('\n')}\n`,
    [`.local/load/summary-wave2-${MULTIPLIER}x.json`]: JSON.stringify(data, null, 2),
  };
}
