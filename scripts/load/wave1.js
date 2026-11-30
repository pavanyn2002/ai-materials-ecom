// k6 load test for Wave 1 (R1-52, docs/design/security-and-load.md §3). `pnpm load:setup` first,
// then `pnpm load:run` (MULTIPLIER=10 by default: ten times the expected launch peak hour).
// Each traffic class is an open model (constant arrival rate), so a slow service shows up as
// latency and dropped iterations, not as fewer requests. Requests go straight to the services;
// the PRD §16 budgets are API budgets (the public site's pages are cached by Next and measured by
// Lighthouse). Every simulated client sends its own X-Forwarded-For, as the load balancer would.
import { check } from 'k6';
import http from 'k6/http';
import { Trend } from 'k6/metrics';

const F = JSON.parse(open('../../.local/load/fixtures.json'));
const MULTIPLIER = Number(__ENV.MULTIPLIER || 10);
const DURATION = __ENV.DURATION || '5m';

/**
 * Requests per hour at the expected launch peak (design §3.1; owner to confirm): 3,000 visits a
 * day, 12% of them in the peak hour, four pages a visit and three API reads a page uncached;
 * 150 active customers, 60 vendors and 15 staff.
 */
const LAUNCH_PEAK_PER_HOUR = {
  visitor: 4_320,
  estimator: 216,
  lead: 7,
  customer: 480,
  customerWrite: 40,
  vendor: 600,
  vendorWrite: 60,
  staff: 3_600,
  search: 360,
  finance: 300,
};

const today = () => new Date().toISOString().slice(0, 10);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const digits = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

const CUSTOMER = F.tokens.vendor; // The smoke run's customer is the demo vendor's owner.
const customerToken = () => pick(F.tokens.customers);
const ACTIVE = F.vendorProjects.filter((p) => p.status === 'contracted').map((p) => p.id);
const VENDOR_PROJECTS = F.vendorProjects.map((p) => p.id);
const org = `${F.coreApi}/v1/orgs/${F.vendorOrgId}`;
const search = () => pick(['tile', 'paint', 'demo', 'vendor', 'kitchen', 'plumb']);

/** Every request the test makes: its traffic class, budget kind and how to build it. */
const ROUTES = {
  // Visitors and the estimator: public, no session.
  'catalogue.services': ['visitor', 'read', () => ['GET', `${F.coreApi}/v1/catalogue/services`]],
  'packages.list': ['visitor', 'read', () => ['GET', `${F.coreApi}/v1/packages?city=bengaluru`]],
  'pros.page': ['visitor', 'read', () => ['GET', `${F.coreApi}/v1/public/pros/${F.vendorSlug}`]],
  'catalogue.categories': [
    'visitor',
    'read',
    () => ['GET', `${F.coreApi}/v1/catalogue/categories`],
  ],
  'packages.price': [
    'estimator',
    'read',
    () => {
      const p = pick(F.packages);
      return [
        'GET',
        `${F.coreApi}/v1/packages/${p.slug}/price?city=bengaluru&quantity=${p.minQuantity}`,
      ];
    },
  ],
  'leads.create': [
    'lead',
    'write',
    () => [
      'POST',
      `${F.coreApi}/v1/leads`,
      {
        name: 'Load Test',
        phone: `+919${digits(9)}`,
        city: 'bengaluru',
        message: 'Load test lead (R1-52).',
        consent: true,
      },
    ],
  ],
  // Customers: the smoke run's customer on its projects, new customers on their lists.
  'identity.me': ['customer', 'read', () => ['GET', `${F.identity}/v1/me`, null, customerToken()]],
  'identity.consents': [
    'customer',
    'read',
    () => ['GET', `${F.identity}/v1/me/consents`, null, customerToken()],
  ],
  'projects.list': [
    'customer',
    'read',
    () => ['GET', `${F.coreApi}/v1/projects`, null, customerToken()],
  ],
  'quickjobs.list': [
    'customer',
    'read',
    () => ['GET', `${F.coreApi}/v1/quick-jobs`, null, customerToken()],
  ],
  'tickets.list': [
    'customer',
    'read',
    () => ['GET', `${F.coreApi}/v1/support/tickets`, null, customerToken()],
  ],
  'project.home': [
    'customer',
    'read',
    () => ['GET', `${F.coreApi}/v1/projects/${pick(F.customerProjectIds)}/home`, null, CUSTOMER],
  ],
  'project.messages': [
    'customer',
    'read',
    () => [
      'GET',
      `${F.coreApi}/v1/projects/${pick(F.customerProjectIds)}/messages`,
      null,
      CUSTOMER,
    ],
  ],
  'project.message.send': [
    'customerWrite',
    'write',
    () => [
      'POST',
      `${F.coreApi}/v1/projects/${pick(F.customerProjectIds)}/messages`,
      { body: 'Load test message (R1-52).', clientId: uuid() },
      CUSTOMER,
    ],
  ],
  'ticket.open': [
    'customerWrite',
    'write',
    () => [
      'POST',
      `${F.coreApi}/v1/support/tickets`,
      { kind: 'question', subject: 'Load test', message: 'Load test question (R1-52).' },
      customerToken(),
    ],
  ],
  // Vendors in Pro.
  'pro.today': ['vendor', 'read', () => ['GET', `${org}/projects/work`, null, F.tokens.vendor]],
  'pro.projects': ['vendor', 'read', () => ['GET', `${org}/projects`, null, F.tokens.vendor]],
  'pro.project': [
    'vendor',
    'read',
    () => ['GET', `${org}/projects/${pick(VENDOR_PROJECTS)}`, null, F.tokens.vendor],
  ],
  'pro.quickjobs': ['vendor', 'read', () => ['GET', `${org}/quick-jobs`, null, F.tokens.vendor]],
  'pro.statement': [
    'vendor',
    'read',
    () => ['GET', `${org}/network/statement`, null, F.tokens.vendor],
  ],
  'pro.update.post': [
    'vendorWrite',
    'write',
    () => [
      'POST',
      `${org}/projects/${pick(ACTIVE)}/updates`,
      {
        clientId: uuid(),
        workDate: today(),
        notes: 'Load test update (R1-52).',
        progressPct: 40,
        capturedAt: new Date().toISOString(),
      },
      F.tokens.vendor,
    ],
  ],
  'pro.message.send': [
    'vendorWrite',
    'write',
    () => [
      'POST',
      `${org}/projects/${pick(VENDOR_PROJECTS)}/messages`,
      { body: 'Load test reply (R1-52).', clientId: uuid() },
      F.tokens.vendor,
    ],
  ],
  // Ops staff: boards and queues, search, Finance.
  'ops.exceptions': [
    'staff',
    'read',
    () => ['GET', `${F.coreApi}/admin/projects/exceptions`, null, F.tokens.staff],
  ],
  'ops.projects': [
    'staff',
    'read',
    () => ['GET', `${F.coreApi}/admin/projects`, null, F.tokens.staff],
  ],
  'ops.project.home': [
    'staff',
    'read',
    () => [
      'GET',
      `${F.coreApi}/admin/projects/${pick(F.customerProjectIds)}/home`,
      null,
      F.tokens.staff,
    ],
  ],
  'ops.quickjobs': [
    'staff',
    'read',
    () => ['GET', `${F.coreApi}/admin/quick-jobs`, null, F.tokens.staff],
  ],
  'ops.leads': [
    'staff',
    'read',
    () => ['GET', `${F.coreApi}/admin/crm/leads`, null, F.tokens.staff],
  ],
  'ops.tickets': [
    'staff',
    'read',
    () => ['GET', `${F.coreApi}/admin/support/tickets`, null, F.tokens.staff],
  ],
  'search.parties': [
    'search',
    'search',
    () => ['GET', `${F.coreApi}/admin/network/parties?q=${search()}`, null, F.tokens.staff],
  ],
  'search.orgs': [
    'search',
    'search',
    () => ['GET', `${F.identity}/admin/orgs?q=${search()}`, null, F.tokens.staff],
  ],
  'search.users': [
    'search',
    'search',
    () => ['GET', `${F.identity}/admin/users?email=vendor%40example.com`, null, F.tokens.staff],
  ],
  'finance.holds': [
    'finance',
    'read',
    () => ['GET', `${F.payments}/v1/holds?status=held`, null, F.tokens.staff],
  ],
  'finance.payouts': [
    'finance',
    'read',
    () => ['GET', `${F.payments}/v1/payouts`, null, F.tokens.staff],
  ],
  'finance.breaks': [
    'finance',
    'read',
    () => ['GET', `${F.payments}/v1/reconciliation/breaks`, null, F.tokens.staff],
  ],
};

/** k6 metric names take letters, digits and underscores only. */
const metricOf = (name) => `route_${name.replaceAll('.', '_')}`;
const trends = Object.fromEntries(
  Object.keys(ROUTES).map((name) => [name, new Trend(metricOf(name), true)]),
);
/**
 * A class's routes. A daily update needs a project under way, and the smoke run completes its
 * projects, so updates run only when there is one; replies go to any of the vendor's projects.
 */
const routesOf = (cls) =>
  Object.entries(ROUTES)
    .filter(([name, [c]]) => c === cls && (ACTIVE.length > 0 || name !== 'pro.update.post'))
    .map(([name]) => name);

function call(name) {
  const [, kind, build] = ROUTES[name];
  const [method, url, body, token] = build();
  const headers = {
    // One client address per virtual user, as the load balancer would forward it.
    'x-forwarded-for': `198.51.100.${(__VU % 250) + 1}`,
    ...(body ? { 'content-type': 'application/json' } : {}),
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
  const res = http.request(method, url, body ? JSON.stringify(body) : null, {
    headers,
    tags: { name, kind },
  });
  const ok = check(res, { [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
  // LOG_FAILURES=1 prints each refused request, to tell a broken route from a slow one.
  if (!ok && __ENV.LOG_FAILURES)
    console.warn(`${name} ${res.status} ${String(res.body).slice(0, 200)}`);
  trends[name].add(res.timings.duration);
}

/** One scenario per traffic class: an exec function and its arrival rate. */
const CLASSES = Object.keys(LAUNCH_PEAK_PER_HOUR).filter((cls) => routesOf(cls).length > 0);
const scenarios = {};
for (const cls of CLASSES) {
  scenarios[cls] = {
    executor: 'constant-arrival-rate',
    rate: Math.max(1, Math.round(LAUNCH_PEAK_PER_HOUR[cls] * MULTIPLIER)),
    timeUnit: '1h',
    duration: DURATION,
    preAllocatedVUs: 5,
    maxVUs: 100,
    exec: 'run',
    env: { CLASS: cls },
  };
}

export const options = {
  scenarios,
  thresholds: {
    'http_req_duration{kind:read}': ['p(95)<300'],
    'http_req_duration{kind:write}': ['p(95)<800'],
    'http_req_duration{kind:search}': ['p(95)<200'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max', 'count'],
};

export function run() {
  call(pick(routesOf(__ENV.CLASS)));
}

const ms = (v) => (v === undefined ? '-' : v.toFixed(0).padStart(6));

/** Per-route table and the budget lines, to stdout and to `.local/load/summary-<n>x.json`. */
export function handleSummary(data) {
  const lines = [
    `Wave 1 load test at ${MULTIPLIER}x the launch peak, ${DURATION}`,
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
    // Relative to the working directory: `pnpm load:run` runs from the repository root.
    [`.local/load/summary-${MULTIPLIER}x.json`]: JSON.stringify(data, null, 2),
  };
}
