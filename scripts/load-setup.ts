// `pnpm load:setup` (R1-52, R2-70, R3-11 and FG-30, docs/design/security-and-load.md §3, §10, §15
// and §18): prepares the k6 load tests on the local stack after `pnpm smoke`. Signs in the actors the test plays (the smoke run's customer and
// vendor, a pool of new customers, staff) and finds the ids their requests use, then writes
// `.local/load/fixtures.json` for the k6 scripts. Sessions are reused while Identity knows them,
// so a rerun spends no codes. Each product's fixtures (`scripts/editions/`) are made where the
// edition has the product, as the smoke run's steps are (`smokeEdition`); the other's are null.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createCoreApiClient } from '../packages/contracts/src/clients/core-api/index';
import { createIdentityClient } from '../packages/contracts/src/clients/identity/index';
import { shopLoad, workLoad } from './editions/index';
import type { LoadContext, LoadPart } from './load-kit';
import { port, ROOT } from './local-env';
import { check, sleep, smokeEdition } from './smoke-kit';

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
const EDITION = smokeEdition(env['core-api']?.PLATFORM_EDITION);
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
const categories = await coreApi(vendor).GET('/v1/catalogue/categories');

// Each product's fixtures where the edition has it (docs/design/editions.md §7): Projects' (Wave 1's
// projects, packages and vendor page; FG-30's site work), Materials' (R2's and R3's hot paths;
// FG-30's procurement).
const context: LoadContext = {
  identity,
  coreApi,
  session: cachedSession,
  staff: coreApi(staff),
  customers: customers.map((token) => coreApi(token)),
  vendorToken: vendor,
  vendorOrgId: seed.vendorOrgId,
  sellerOrgId: seed.sellerOrgId,
  payments: PAYMENTS,
  mockSecret: env.payments?.MOCK_WEBHOOK_SECRET ?? '',
  search: SEARCH,
  web: WEB,
  photoPath: `${ROOT}/.local/load/photo.png`,
  categorySlugs: (categories.data?.categories ?? []).map((c) => c.slug),
  projects: EDITION.projects,
};
mkdirSync(`${ROOT}/.local/load`, { recursive: true });
const parts: LoadPart[] = [];
if (EDITION.projects) parts.push(await workLoad(context));
if (EDITION.materials) parts.push(await shopLoad(context));

const fixtures = {
  identity: IDENTITY,
  coreApi: CORE_API,
  payments: PAYMENTS,
  vendorOrgId: seed.vendorOrgId,
  vendorSlug: null,
  tokens: { vendor, staff, customers },
  customerProjectIds: [],
  vendorProjects: [],
  packages: [],
  categorySlugs: context.categorySlugs,
  r2: null,
  r3: null,
  ...Object.assign({}, ...parts.map((p) => p.fixtures)),
  product: {
    comms: COMMS,
    procurement: null,
    work: null,
    ...Object.assign({}, ...parts.map((p) => p.product)),
  },
};
writeFileSync(`${ROOT}/.local/load/fixtures.json`, JSON.stringify(fixtures, null, 2));
process.stdout.write(
  `load:setup (${EDITION.edition}): ${customers.length + 1} customers; ` +
    `${parts.map((p) => p.summary).join('; ')}\n`,
);
