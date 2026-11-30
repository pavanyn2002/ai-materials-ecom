// `pnpm load:setup` (R1-52, R2-70, R3-11 and FG-30, docs/design/security-and-load.md §3, §10, §15
// and §18): prepares the k6 load tests on the local stack after `pnpm smoke`. Signs in the actors the test plays (the smoke run's customer and
// vendor, a pool of new customers, staff) and finds the ids their requests use, then writes
// `.local/load/fixtures.json` for `pnpm load:run`. Sessions are reused while Identity knows them,
// so a rerun spends no codes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createCoreApiClient } from '../packages/contracts/src/clients/core-api/index';
import { createIdentityClient } from '../packages/contracts/src/clients/identity/index';
import { prepareProcurement } from './load-product-procurement';
import { prepareWork } from './load-product-work';
import { port, ROOT } from './local-env';
import { prepareR2 } from './load-r2';
import { prepareR3 } from './load-r3';
import { check, sleep } from './smoke-kit';

/** New customers the test signs in, beside the smoke run's: distinct sessions, distinct caches. */
const CUSTOMERS = Number(process.env.LOAD_CUSTOMERS ?? 30);

if (!existsSync(`${ROOT}/.local/env.json`)) {
  process.stderr.write('load:setup: run `pnpm db:reset`, `pnpm dev` and `pnpm smoke` first.\n');
  process.exit(2);
}
type Env = Record<string, Record<string, string>>;
const env = JSON.parse(readFileSync(`${ROOT}/.local/env.json`, 'utf8')) as Env;
const seed = JSON.parse(readFileSync(`${ROOT}/.local/seed.json`, 'utf8')) as {
  vendorOrgId: string;
  sellerOrgId: string;
};
const IDENTITY = env.ops?.IDENTITY_URL ?? 'http://localhost:4001';
const CORE_API = env.ops?.CORE_API_URL ?? 'http://localhost:4002';
const PAYMENTS = env.ops?.PAYMENTS_URL ?? 'http://localhost:4004';
const OPS = env.ops?.OPS_URL ?? 'http://localhost:3003';
const COMMS = env.ops?.COMMS_URL ?? 'http://localhost:4003';
const SEARCH = env.web?.SEARCH_URL ?? 'http://localhost:4006';
const WEB = env.web?.WEB_URL ?? 'http://localhost:3000';
const MAILPIT = `http://localhost:${port('MAILPIT_PORT', 8025)}`;
const SESSIONS = `${ROOT}/.local/e2e-sessions`;

const identity = (token?: string) =>
  createIdentityClient({ baseUrl: IDENTITY, ...(token ? { getToken: () => token } : {}) });
const coreApi = (token: string) =>
  createCoreApiClient({ baseUrl: CORE_API, getToken: () => token });

async function mailIds(address: string): Promise<string[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`);
  return ((await res.json()) as { messages: { ID: string }[] }).messages.map((m) => m.ID);
}

/** Signs `email` in with the code Identity mails (Mailpit), waiting out a cooldown once. */
async function signIn(email: string): Promise<string> {
  const seen = new Set(await mailIds(email));
  const request = () =>
    identity().POST('/v1/auth/otp/request', { body: { kind: 'email', value: email } });
  let challenge = await request();
  const wait = challenge.error?.error.details?.retryAfterSeconds;
  if (typeof wait === 'number') {
    await sleep((wait + 1) * 1000);
    challenge = await request();
  }
  check(challenge.data, `code for ${email}: ${JSON.stringify(challenge.error)}`);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const fresh = (await mailIds(email)).find((id) => !seen.has(id));
    if (fresh) {
      const { Text } = (await (await fetch(`${MAILPIT}/api/v1/message/${fresh}`)).json()) as {
        Text: string;
      };
      const code = /\b(\d{6})\b/.exec(Text)?.[1];
      check(code, `no code in the mail to ${email}`);
      const session = await identity().POST('/v1/auth/otp/verify', {
        body: { challengeId: challenge.data.challengeId, code, adultDeclared: true },
      });
      check(session.data, `sign-in ${email}: ${JSON.stringify(session.error)}`);
      return session.data.sessionToken;
    }
    await sleep(250);
  }
  throw new Error(`no code mailed to ${email}`);
}

/** A session for `email`, kept beside the e2e suite's and reused while Identity knows it. */
async function cachedSession(email: string): Promise<string> {
  const file = `${SESSIONS}/${email}.txt`;
  const saved = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
  if (saved && (await identity(saved).GET('/v1/me')).data) return saved;
  const token = await signIn(email);
  mkdirSync(SESSIONS, { recursive: true });
  writeFileSync(file, token);
  return token;
}

/** Staff sign in through the mock IdP, following redirects by hand to keep the cookies. */
async function staffToken(): Promise<string> {
  const returnTo = `${OPS}/auth/callback`;
  let url = `${IDENTITY}/v1/auth/staff/start?returnTo=${encodeURIComponent(returnTo)}`;
  const cookies = new Map<string, string>();
  for (let hop = 0; hop < 10; hop += 1) {
    const res = await fetch(url, {
      redirect: 'manual',
      headers: { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const header of res.headers.getSetCookie()) {
      const [name, ...value] = (header.split(';')[0] ?? '').split('=');
      if (name) cookies.set(name.trim(), value.join('='));
    }
    const next = new URL(res.headers.get('location') ?? '', url);
    if (next.href.startsWith(returnTo)) {
      const exchanged = await identity().POST('/v1/auth/staff/exchange', {
        body: { code: next.searchParams.get('code') ?? '' },
      });
      check(exchanged.data, `staff exchange: ${JSON.stringify(exchanged.error)}`);
      return exchanged.data.sessionToken;
    }
    url = next.href;
  }
  throw new Error('staff sign-in did not finish');
}

const vendor = await cachedSession('vendor@example.com');
const staff = await staffToken();
const customers: string[] = [];
for (let n = 1; n <= CUSTOMERS; n += 1) {
  customers.push(await cachedSession(`load-${String(n).padStart(3, '0')}@example.com`));
}

// What the smoke run left: the vendor's own projects as a customer, the org's work, its page.
const asVendor = coreApi(vendor);
const orgPath = { params: { path: { orgId: seed.vendorOrgId } } };
const [projects, work, profile, packages, categories] = await Promise.all([
  asVendor.GET('/v1/projects'),
  asVendor.GET('/v1/orgs/{orgId}/projects', orgPath),
  asVendor.GET('/v1/orgs/{orgId}/network/profile', orgPath),
  asVendor.GET('/v1/packages', { params: { query: { city: 'bengaluru' } } }),
  asVendor.GET('/v1/catalogue/categories'),
]);
check(projects.data?.projects.length, 'the smoke customer has no projects: run `pnpm smoke`');
check(work.data, `vendor projects: ${JSON.stringify(work.error)}`);
check(profile.data?.slug, 'the demo vendor has no public page');
check(packages.data?.packages.length, 'no packages for bengaluru');
// Visitors read the vendor's public page, which shows only once the vendor publishes it (V7).
if (!profile.data.visible) {
  const { slug, displayName, about, sinceYear } = profile.data;
  const published = await asVendor.PUT('/v1/orgs/{orgId}/network/profile', {
    ...orgPath,
    body: { slug, displayName, about, sinceYear, published: true },
  });
  check(!published.error, `publishing the vendor's page: ${JSON.stringify(published.error)}`);
}

const fixtures = {
  identity: IDENTITY,
  coreApi: CORE_API,
  payments: PAYMENTS,
  vendorOrgId: seed.vendorOrgId,
  vendorSlug: profile.data.slug,
  tokens: { vendor, staff, customers },
  customerProjectIds: projects.data.projects.map((p) => p.id),
  vendorProjects: work.data.projects.map((p) => ({ id: p.id, status: p.status })),
  packages: packages.data.packages.map((p) => ({ slug: p.slug, minQuantity: p.minQuantity })),
  categorySlugs: (categories.data?.categories ?? []).map((c) => c.slug),
};
mkdirSync(`${ROOT}/.local/load`, { recursive: true });
// R2's hot paths (R2-70, scripts/load/r2.js): promotions, carts, POS tablets and a photo.
const sellerToken = await cachedSession('seller@example.com');
const r2 = await prepareR2({
  search: SEARCH,
  staff: coreApi(staff),
  seller: coreApi(sellerToken),
  sellerToken,
  sellerOrgId: seed.sellerOrgId,
  customers: customers.map((token) => coreApi(token)),
  photoPath: `${ROOT}/.local/load/photo.png`,
});
// R3's hot paths (R3-11, scripts/load/r3.js): sponsored search and clicks, multi-city traffic.
const r3 = await prepareR3({
  web: WEB,
  search: SEARCH,
  staff: coreApi(staff),
  seller: coreApi(sellerToken),
  sellerToken,
  sellerOrgId: seed.sellerOrgId,
  offerId: r2.cart.offerId,
  locationId: r2.pos.locationId,
  categorySlugs: fixtures.categorySlugs,
});
// The procurement, TX and TP paths (FG-30, scripts/load/product.js): a trade business buying
// for its site, and the demo vendor's contracted project with its site work.
const procurement = await prepareProcurement({
  identity,
  coreApi,
  session: cachedSession,
  staff: coreApi(staff),
  sellerToken,
  sellerOrgId: seed.sellerOrgId,
  tiles: r2.cart,
  payments: PAYMENTS,
  mockSecret: env.payments?.MOCK_WEBHOOK_SECRET ?? '',
});
const siteWork = await prepareWork({
  identity,
  coreApi,
  session: cachedSession,
  staff: coreApi(staff),
  vendorToken: vendor,
  vendorOrgId: seed.vendorOrgId,
});
const product = { comms: COMMS, procurement, work: siteWork };
writeFileSync(
  `${ROOT}/.local/load/fixtures.json`,
  JSON.stringify({ ...fixtures, r2, r3, product }, null, 2),
);
process.stdout.write(
  `load:setup: ${customers.length + 1} customers, ${fixtures.customerProjectIds.length} projects, ` +
    `${fixtures.vendorProjects.length} vendor projects, ${fixtures.packages.length} packages; ` +
    `R2: ${r2.pos.devices.length} POS tablets, coupon ${r2.coupon}; ` +
    `R3: ads on "${r3.keyword}" and "${r3.probeKeyword}", ${r3.cities.length} cities; ` +
    `product: business ${procurement.orgId} with ${procurement.purchaserTokens.length} purchasers, ` +
    `purchase order ${procurement.purchaseOrderId}, project ${siteWork.projectId}\n`,
);
