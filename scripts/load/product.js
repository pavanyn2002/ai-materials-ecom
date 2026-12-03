// k6 load test of the product's procurement, TX and TP surfaces (FG-30, docs/design/security-and-load.md
// §18): a business buying for its site (its BOQ, the supplier ranking, an RFQ's bids compared,
// purchase approvals and orders, invoice matching, supplier credit and statements, and its
// supplier's side of them); a contractor's site work (schedule, permits, labour, design, financing
// and equipment hire); and the customer's view of a contracted project (the quotes compared with
// the fair-price band, the delay forecast, versions, files and the notification centre).
// `pnpm load:setup` first, then `pnpm load:product` (MULTIPLIER=10 by default: ten times the expected
// launch peak hour; DURATION=5m). As r2.js and r3.js: an open model per traffic class, requests
// straight to the services (core-api, and Comms for the notification centre), and one
// X-Forwarded-For per virtual user.
//
// Writes repeat safely: a BOQ is uploaded for the site and discarded at once, the site BOQ's
// need-by dates are put again unchanged, a labour need is posted and cancelled, and a rental is
// quoted (a quote keeps nothing).
import { check } from 'k6';
import http from 'k6/http';
import { Trend } from 'k6/metrics';

const F = JSON.parse(open('../../.local/load/fixtures.json'));
// Each product's part where the edition has it (load-setup.ts): procurement is Materials', the
// site work and the customer's project Projects'. A part that is null runs none of its classes.
const P = F.product.procurement ?? {};
const W = F.product.work ?? {};
const COMMS = F.product.comms;
const MULTIPLIER = Number(__ENV.MULTIPLIER || 10);
const DURATION = __ENV.DURATION || '5m';

/**
 * Requests per hour at the expected launch peak (design §18.1; owner to confirm, with Q1), from
 * R1's peak hour (§3.1): 360 visits, 40 customer sessions and 30 Pro sessions. Businesses buying
 * for sites are taken as 30 sessions too, their suppliers as 15. Each signed-in page asks for the
 * unread count: 100 sessions of four pages, and one look at the list each.
 */
const LAUNCH_PEAK_PER_HOUR = {
  // Procurement (TD, FS): the business and its supplier (Materials).
  boqRead: 90,
  boqRanking: 15,
  rfqRead: 60,
  approvalRead: 30,
  poRead: 60,
  matchingRead: 30,
  creditRead: 30,
  supplierRead: 30,
  boqUpload: 6,
  boqSchedule: 15,
  // TX: the contractor's site work, and what its customer sees of it (Projects).
  scheduleRead: 60,
  permitRead: 30,
  labourRead: 45,
  designRead: 30,
  financeRead: 20,
  rentalRead: 40,
  rentalQuote: 20,
  labourNeed: 4,
  // TP: the customer's project, both sides (Projects), and the notification centre.
  quoteCompare: 80,
  delayRead: 30,
  versionRead: 30,
  fileRead: 30,
  notifyCount: 400,
  notifyList: 100,
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
/** A day in India's calendar, `days` from today. */
const day = (days) =>
  new Date(Date.now() + 330 * 60_000 + days * 86_400_000).toISOString().slice(0, 10);
/** Midnight in India, `days` from today, as an instant. */
const istMidnight = (days) => `${day(days)}T00:00:00+05:30`;
const iso = (local) => new Date(local).toISOString();
/** One address per virtual user, as the load balancer would pass it. */
const client = () => `203.0.${113 + (__VU % 2)}.${(__VU % 250) + 1}`;

// Who calls: the business's owner and purchasers share its reads (the BOQ ranking's limit is per
// person); money is the owner's; the supplier, the vendor and the project's customer are one each.
const buyers = [P.ownerToken, ...(P.purchaserTokens ?? [])];
const buyer = () => buyers[__VU % buyers.length];
const owner = P.ownerToken;
const purchaser = () =>
  P.purchaserTokens?.length > 0 ? P.purchaserTokens[__VU % P.purchaserTokens.length] : owner;
const seller = P.sellerToken;
const vendor = W.vendorToken;
const customer = W.customerToken;

const api = F.coreApi;
const biz = `${api}/v1/orgs/${P.orgId}`;
const sup = `${api}/v1/orgs/${P.sellerOrgId}`;
const pro = `${api}/v1/orgs/${W.vendorOrgId}`;
const job = `${pro}/projects/${W.projectId}`;
const mine = `${api}/v1/projects/${W.projectId}`;
const span = () => `from=${day(0)}&to=${day(13)}`;
const month = () => day(0).slice(0, 7);

/** Every request the test makes: its traffic class, budget kind and how to build it. */
const ROUTES = {
  // ---- Procurement: the business ----
  'boq.list': ['boqRead', 'read', () => ['GET', `${api}/v1/boqs?orgId=${P.orgId}`, null, buyer()]],
  'boq.one': ['boqRead', 'read', () => ['GET', `${api}/v1/boqs/${P.boqId}`, null, buyer()]],
  'boq.schedule': [
    'boqRead',
    'read',
    () => ['GET', `${api}/v1/boqs/${P.boqId}/schedule`, null, buyer()],
  ],
  'boq.ranking': [
    'boqRanking',
    'read',
    () => ['GET', `${api}/v1/boqs/${P.boqId}/ranking?contextId=${P.contextId}`, null, buyer()],
  ],
  'rfq.list': ['rfqRead', 'read', () => ['GET', `${api}/v1/rfqs?orgId=${P.orgId}`, null, buyer()]],
  'rfq.one': ['rfqRead', 'read', () => ['GET', `${api}/v1/rfqs/${P.rfqId}`, null, buyer()]],
  'rfq.comparison': [
    'rfqRead',
    'read',
    () => ['GET', `${api}/v1/rfqs/${P.rfqId}/comparison`, null, buyer()],
  ],
  'approvals.list': [
    'approvalRead',
    'read',
    () => ['GET', `${biz}/purchase-approvals`, null, buyer()],
  ],
  'approvals.policy': [
    'approvalRead',
    'read',
    () => ['GET', `${biz}/purchase-policy`, null, buyer()],
  ],
  'po.list': ['poRead', 'read', () => ['GET', `${biz}/purchase-orders`, null, buyer()]],
  'po.one': [
    'poRead',
    'read',
    () => ['GET', `${biz}/purchase-orders/${P.purchaseOrderId}`, null, buyer()],
  ],
  'matching.order': [
    'matchingRead',
    'read',
    () => ['GET', `${biz}/matching/${P.orderId}`, null, buyer()],
  ],
  'matching.quotations': [
    'matchingRead',
    'read',
    () => ['GET', `${biz}/quotations`, null, buyer()],
  ],
  'credit.accounts': ['creditRead', 'read', () => ['GET', `${biz}/supplier-credit`, null, buyer()]],
  'credit.msme': [
    'creditRead',
    'read',
    () => ['GET', `${biz}/supplier-credit/msme-dues`, null, buyer()],
  ],
  'procurement.sites': [
    'creditRead',
    'read',
    () => ['GET', `${biz}/procurement-contexts`, null, buyer()],
  ],
  'trade.statement': [
    'creditRead',
    'read',
    () => ['GET', `${biz}/trade-statement?month=${month()}`, null, owner],
  ],
  'boq.upload': [
    'boqUpload',
    'write',
    () => [
      'POST',
      `${api}/v1/boqs`,
      {
        name: 'Load test upload (FG-30)',
        orgId: P.orgId,
        contextId: P.contextId,
        rows: P.uploadRows,
      },
      purchaser(),
      { 'idempotency-key': uuid() },
    ],
  ],
  'boq.need-by': [
    'boqSchedule',
    'write',
    () => ['PUT', `${api}/v1/boqs/${P.boqId}/schedule`, P.schedule, purchaser()],
  ],
  // ---- Procurement: the supplier's side ----
  'supplier.rfqs': ['supplierRead', 'read', () => ['GET', `${sup}/rfqs`, null, seller]],
  'supplier.po': [
    'supplierRead',
    'read',
    () => ['GET', `${sup}/seller-orders/${P.orderId}/purchase-order`, null, seller],
  ],
  'supplier.matching': [
    'supplierRead',
    'read',
    () => ['GET', `${sup}/seller-orders/${P.orderId}/matching`, null, seller],
  ],
  'supplier.statement': [
    'supplierRead',
    'read',
    () => ['GET', `${sup}/supplier-account/statement?month=${month()}`, null, seller],
  ],
  'supplier.credit': [
    'supplierRead',
    'read',
    () => ['GET', `${sup}/credit-accounts`, null, seller],
  ],
  // ---- TX: schedule, permits, labour, design, financing, equipment hire ----
  'schedule.vendor': ['scheduleRead', 'read', () => ['GET', `${job}/schedule`, null, vendor]],
  'schedule.crew-plan': [
    'scheduleRead',
    'read',
    () => ['GET', `${job}/schedule/crew-plan?${span()}`, null, vendor],
  ],
  'schedule.forecast': ['scheduleRead', 'read', () => ['GET', `${mine}/schedule`, null, customer]],
  'permits.vendor': ['permitRead', 'read', () => ['GET', `${job}/permits`, null, vendor]],
  'permits.customer': ['permitRead', 'read', () => ['GET', `${mine}/permits`, null, customer]],
  'labour.needs': ['labourRead', 'read', () => ['GET', `${pro}/labour/needs`, null, vendor]],
  'labour.candidates': [
    'labourRead',
    'read',
    () => ['GET', `${pro}/labour/needs/${W.needId}/candidates`, null, vendor],
  ],
  'labour.market': [
    'labourRead',
    'read',
    () => ['GET', `${pro}/labour/market?city=bengaluru`, null, vendor],
  ],
  'labour.profiles': ['labourRead', 'read', () => ['GET', `${pro}/labour/profiles`, null, vendor]],
  'labour.crew': ['labourRead', 'read', () => ['GET', `${pro}/network/crew`, null, vendor]],
  'labour.crew-days': [
    'labourRead',
    'read',
    () => ['GET', `${job}/crew-days?${span()}`, null, vendor],
  ],
  'design.designers': [
    'designRead',
    'read',
    () => ['GET', `${api}/v1/design/designers`, null, customer],
  ],
  'design.mine': [
    'designRead',
    'read',
    () => ['GET', `${api}/v1/design/engagements`, null, customer],
  ],
  'design.studio': ['designRead', 'read', () => ['GET', `${pro}/design/engagements`, null, vendor]],
  'finance.project': ['financeRead', 'read', () => ['GET', `${mine}/financing`, null, customer]],
  'finance.working-capital': [
    'financeRead',
    'read',
    () => ['GET', `${pro}/working-capital`, null, vendor],
  ],
  'rentals.browse': [
    'rentalRead',
    'read',
    () => ['GET', `${api}/v1/rentals/equipment?city=Bengaluru`, null, buyer()],
  ],
  'rentals.availability': [
    'rentalRead',
    'read',
    () => [
      'GET',
      `${api}/v1/rentals/equipment/${W.equipmentId}/availability?from=${encodeURIComponent(
        iso(istMidnight(0)),
      )}&to=${encodeURIComponent(iso(istMidnight(30)))}`,
      null,
      buyer(),
    ],
  ],
  'rentals.bookings': [
    'rentalRead',
    'read',
    () => ['GET', `${api}/v1/rentals/bookings`, null, buyer()],
  ],
  'rentals.owner': ['rentalRead', 'read', () => ['GET', `${pro}/rentals/equipment`, null, vendor]],
  'rentals.quote': [
    'rentalQuote',
    'write',
    () => [
      'POST',
      `${api}/v1/rentals/equipment/${W.equipmentId}/quote`,
      {
        unit: 'day',
        startsAt: iso(`${day(2)}T09:00:00+05:30`),
        endsAt: iso(`${day(4)}T09:00:00+05:30`),
        quantity: 1,
        withOperator: false,
        handoverMode: 'pickup',
      },
      buyer(),
    ],
  ],
  // ---- TP: the customer's project, the vendor's view of it, and the notification centre ----
  'quotes.comparison': [
    'quoteCompare',
    'read',
    () => ['GET', `${mine}/comparison`, null, customer],
  ],
  'quotes.rooms': [
    'quoteCompare',
    'read',
    () => ['GET', `${mine}/comparison/rooms`, null, customer],
  ],
  'quotes.price-bands': [
    'quoteCompare',
    'read',
    () => ['GET', `${mine}/price-bands`, null, customer],
  ],
  'delays.customer': ['delayRead', 'read', () => ['GET', `${mine}/delays`, null, customer]],
  'delays.vendor': ['delayRead', 'read', () => ['GET', `${job}/delays`, null, vendor]],
  'versions.customer': ['versionRead', 'read', () => ['GET', `${mine}/versions`, null, customer]],
  'versions.vendor': ['versionRead', 'read', () => ['GET', `${job}/versions`, null, vendor]],
  'files.customer': ['fileRead', 'read', () => ['GET', `${mine}/files`, null, customer]],
  'files.vendor': ['fileRead', 'read', () => ['GET', `${job}/files`, null, vendor]],
  'notify.count': [
    'notifyCount',
    'read',
    () => {
      const [token, app] = inbox();
      return ['GET', `${COMMS}/v1/me/notifications/unread-count?app=${app}`, null, token];
    },
  ],
  'notify.list': [
    'notifyList',
    'read',
    () => {
      const [token, app] = inbox();
      return ['GET', `${COMMS}/v1/me/notifications?app=${app}&limit=20`, null, token];
    },
  ],
};

/** Whose bell rings, in which app: the customer and the business on web, the vendor, the supplier. */
const inbox = () =>
  pick(
    [
      [customer, 'web'],
      [buyer(), 'web'],
      [vendor, 'pro'],
      [seller, 'seller'],
    ].filter(([token]) => token),
  );

/** The second half of two-request iterations: a BOQ discarded, a labour need cancelled. */
const FOLLOW_UPS = ['boq.discard', 'labour.need.post', 'labour.need.cancel'];

/** k6 metric names take letters, digits and underscores only. */
const metricOf = (name) => `route_${name.replaceAll('.', '_').replaceAll('-', '_')}`;
const trends = Object.fromEntries(
  [...Object.keys(ROUTES), ...FOLLOW_UPS].map((name) => [name, new Trend(metricOf(name), true)]),
);
const routesOf = (cls) =>
  Object.entries(ROUTES)
    .filter(([, [c]]) => c === cls)
    .map(([name]) => name);

function request(name, kind, method, url, body, token, extra) {
  const headers = {
    'x-forwarded-for': client(),
    ...(body ? { 'content-type': 'application/json' } : {}),
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(extra || {}),
  };
  const res = http.request(method, url, body ? JSON.stringify(body) : null, {
    headers,
    tags: { name, kind },
  });
  trends[name].add(res.timings.duration);
  const ok = check(res, { [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
  if (!ok && __ENV.LOG_FAILURES)
    console.warn(`${name} ${res.status} ${String(res.body).slice(0, 300)}`);
  return ok ? res : null;
}

function call(name) {
  const [, kind, build] = ROUTES[name];
  const [method, url, body, token, extra] = build();
  return request(name, kind, method, url, body, token, extra);
}

const idOf = (res) => {
  try {
    return JSON.parse(res.body).id;
  } catch {
    return undefined;
  }
};

/** A BOQ uploaded for the site and discarded at once: the business keeps at most 50 (boq.md §7). */
function uploadAndDiscard() {
  const id = idOf(call('boq.upload'));
  if (!id) return;
  request('boq.discard', 'write', 'DELETE', `${api}/v1/boqs/${id}`, null, purchaser());
}

/** A labour need posted and cancelled: the vendor keeps at most 50 open (labour-hiring.md). */
function postAndCancelNeed() {
  const body = { ...W.need, from: day(1), to: day(7) };
  const res = request('labour.need.post', 'write', 'POST', `${pro}/labour/needs`, body, vendor);
  const id = res && idOf(res);
  if (!id) return;
  request('labour.need.cancel', 'write', 'POST', `${pro}/labour/needs/${id}/cancel`, null, vendor);
}

/** The classes of each product's part: they run only where load-setup made that part. */
const PROCUREMENT_CLASSES = Object.keys(LAUNCH_PEAK_PER_HOUR).slice(
  0,
  Object.keys(LAUNCH_PEAK_PER_HOUR).indexOf('scheduleRead'),
);
const NOTIFY_CLASSES = ['notifyCount', 'notifyList'];
const runs = (cls) =>
  NOTIFY_CLASSES.includes(cls)
    ? Boolean(P.orgId || W.projectId)
    : PROCUREMENT_CLASSES.includes(cls)
      ? Boolean(P.orgId)
      : Boolean(W.projectId);

const scenarios = {};
for (const cls of Object.keys(LAUNCH_PEAK_PER_HOUR).filter(runs)) {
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
    // The PRD's API budgets (§3): reads 300 ms p95, writes 800 ms p95, under 1% failed.
    'http_req_duration{kind:read}': ['p(95)<300'],
    'http_req_duration{kind:write}': ['p(95)<800'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max', 'count'],
};

export function run() {
  if (__ENV.CLASS === 'boqUpload') return uploadAndDiscard();
  if (__ENV.CLASS === 'labourNeed') return postAndCancelNeed();
  call(pick(routesOf(__ENV.CLASS)));
}

const ms = (v) => (v === undefined ? '-' : v.toFixed(0).padStart(6));

/** Per-route table and the budget lines, to stdout and to `.local/load/summary-product-<n>x.json`. */
export function handleSummary(data) {
  const lines = [
    `Procurement, TX and TP at ${MULTIPLIER}x the launch peak, ${DURATION}`,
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
    [`.local/load/summary-product-${MULTIPLIER}x.json`]: JSON.stringify(data, null, 2),
  };
}
