// The local stack as the suite's other actors see it: Ops and the vendor act through the APIs
// (their screens are R1-41 and R1-24), the customer through the app. Codes come from Mailpit.
import { createHmac, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { createPaymentsClient } from '@platform/contracts/clients/payments';
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import pg from 'pg';

const local = (file: string) =>
  JSON.parse(readFileSync(new URL(`../../../.local/${file}`, import.meta.url), 'utf8'));

type Env = Record<string, Record<string, string>>;
const env = local('env.json') as Env;
export const seed = local('seed.json') as {
  vendorOrgId: string;
  secondStaff: { email: string; secret: string };
};
const IDENTITY = env.ops?.IDENTITY_URL ?? 'http://localhost:4001';
const CORE_API = env.ops?.CORE_API_URL ?? 'http://localhost:4002';
const PAYMENTS = env['core-api']?.PAYMENTS_URL ?? 'http://localhost:4003';
export const OPS = env.ops?.OPS_URL ?? 'http://localhost:3003';
export const CMS = env.cms?.CMS_URL ?? 'http://localhost:3004';
export const PRO = env.pro?.PRO_URL ?? 'http://localhost:3001';
const DOTENV = new URL('../../../.env', import.meta.url);
const dotenv = existsSync(DOTENV) ? readFileSync(DOTENV, 'utf8') : '';
const MAILPIT = `http://localhost:${/^MAILPIT_PORT=(\d+)/m.exec(dotenv)?.[1] ?? '8025'}`;
/** The edition of this run (docs/design/editions.md §7): shared specs skip an absent product. */
export const EDITION = specEdition(process.env);
/** Where signing in lands (editions.md §4.4): the projects, or the orders without Projects. */
export const ACCOUNT_HOME = EDITION === 'materials' ? '/account/orders' : '/account/projects';
/** A 1×1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const messagesTo = async (address: string) =>
  (
    (await (
      await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`)
    ).json()) as { messages: { ID: string }[] }
  ).messages;

/** The ids of mail already sent to `address`, so the next code is told apart from older ones. */
export const mailMark = async (address: string) =>
  new Set((await messagesTo(address)).map((m) => m.ID));

/** The 6-digit code in the first mail to `address` that is not in `seen`. */
export async function codeFor(address: string, seen: Set<string>): Promise<string> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const fresh = (await messagesTo(address)).find((m) => !seen.has(m.ID));
    if (fresh) {
      const message = (await (await fetch(`${MAILPIT}/api/v1/message/${fresh.ID}`)).json()) as {
        Text: string;
      };
      const code = /\b(\d{6})\b/.exec(message.Text)?.[1];
      if (code) return code;
    }
    await sleep(500);
  }
  throw new Error(`no code mailed to ${address}`);
}

/** Identity's staff sign-in through the mock IdP, by hand to keep the cookies: the hand-off URL. */
async function handOff(returnTo: string): Promise<URL> {
  let url = `${IDENTITY}/v1/auth/staff/start?returnTo=${encodeURIComponent(returnTo)}`;
  const cookies = new Map<string, string>();
  for (let hop = 0; hop < 10; hop += 1) {
    const res = await fetch(url, {
      redirect: 'manual',
      headers: { cookie: [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const header of res.headers.getSetCookie()) {
      const [name, ...value] = (header.split(';')[0] ?? '').split('=');
      if (name) cookies.set(name.trim(), value.join('='));
    }
    const next = new URL(res.headers.get('location') ?? '', url);
    if (next.href.startsWith(returnTo)) return next;
    url = next.href;
  }
  throw new Error('staff sign-in did not finish');
}

/** Staff sign in through the mock IdP; returns their session token. */
export async function staffToken(): Promise<string> {
  const back = await handOff(`${OPS}/auth/callback`);
  const exchanged = await createIdentityClient({ baseUrl: IDENTITY }).POST(
    '/v1/auth/staff/exchange',
    { body: { code: back.searchParams.get('code') ?? '' } },
  );
  return exchanged.data!.sessionToken;
}

/**
 * A second Ops member, through Identity's staff test hook (the mock IdP signs in one person), for
 * the money decisions a second person must approve (R1-52).
 */
export async function secondStaffToken(): Promise<string> {
  const res = await fetch(`${IDENTITY}/v1/auth/staff/test-session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-staff-test-secret': seed.secondStaff.secret },
    body: JSON.stringify({ email: seed.secondStaff.email }),
  });
  const body = (await res.json()) as { sessionToken?: string };
  if (!res.ok || !body.sessionToken) throw new Error(`second staff sign-in: HTTP ${res.status}`);
  return body.sessionToken;
}

/** Staff sign in to the CMS through its own callback (R1-44); returns its session cookie. */
export async function cmsCookie(): Promise<string> {
  const back = await handOff(`${CMS}/auth/callback`);
  const res = await fetch(back, { redirect: 'manual' });
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('cms_session='));
  if (!cookie) throw new Error(`CMS sign-in: HTTP ${res.status}`);
  return cookie.split(';')[0] ?? '';
}

/**
 * A published CMS document with this slug, made if missing (the CMS's REST API, as staff). The
 * pages the public site composes need a served city and a service page.
 */
export async function ensurePublished(
  cookie: string,
  collection: 'cities' | 'service-pages',
  doc: Record<string, unknown> & { slug: string },
): Promise<void> {
  const found = (await (
    await fetch(`${CMS}/api/${collection}?where[slug][equals]=${doc.slug}&depth=0`)
  ).json()) as { docs: unknown[] };
  if (found.docs.length > 0) return;
  const res = await fetch(`${CMS}/api/${collection}`, {
    method: 'POST',
    headers: { cookie, origin: CMS, 'content-type': 'application/json' },
    body: JSON.stringify({ ...doc, _status: 'published' }),
  });
  if (!res.ok) throw new Error(`CMS ${collection} ${doc.slug}: ${res.status} ${await res.text()}`);
}

/** A customer's session token by code (Mailpit), for tests that do not test signing in. */
export async function customerToken(email: string): Promise<string> {
  const identity = createIdentityClient({ baseUrl: IDENTITY });
  const seen = await mailMark(email);
  let challenge = await identity.POST('/v1/auth/otp/request', {
    body: { kind: 'email', value: email },
  });
  // A code asked moments ago (the smoke run's) holds the next one back for a few seconds.
  const wait = challenge.error?.error.details?.retryAfterSeconds;
  if (typeof wait === 'number') {
    await sleep((wait + 1) * 1000);
    challenge = await identity.POST('/v1/auth/otp/request', {
      body: { kind: 'email', value: email },
    });
  }
  if (!challenge.data) throw new Error(`code request: ${JSON.stringify(challenge.error)}`);
  const session = await identity.POST('/v1/auth/otp/verify', {
    body: {
      challengeId: challenge.data.challengeId,
      code: await codeFor(email, seen),
      adultDeclared: true,
    },
  });
  return session.data!.sessionToken;
}

/**
 * Signs the browser in as a customer with an API session (as Pro's `proSession`), reused across
 * runs while Identity still knows it, so reruns spend no codes (5 per contact in 15 minutes).
 */
export async function customerSession(context: BrowserContext, email: string, webUrl: string) {
  const token = await cachedToken(email, () => customerToken(email));
  await context.addCookies([
    { name: 'web_session', value: token, url: webUrl, httpOnly: true, sameSite: 'Lax' },
  ]);
  return token;
}

/**
 * A session token for `email`, kept in `.local/e2e-sessions/` (outside test-results/, which
 * Playwright empties every run) and reused while Identity still knows it.
 */
async function cachedToken(email: string, mint: () => Promise<string>): Promise<string> {
  const cache = new URL(`../../../.local/e2e-sessions/${email}.txt`, import.meta.url);
  const saved = existsSync(cache) ? readFileSync(cache, 'utf8').trim() : '';
  const identity = createIdentityClient({ baseUrl: IDENTITY, getToken: () => saved });
  if (saved && (await identity.GET('/v1/me')).data) return saved;
  const token = await mint();
  mkdirSync(new URL('../../../.local/e2e-sessions/', import.meta.url), { recursive: true });
  writeFileSync(cache, token);
  return token;
}

/** The demo vendor's session, reused across tests and runs (codes are limited per contact). */
export const cachedVendorToken = () => cachedToken('vendor@example.com', vendorToken);

/** The anchor seller's owner (the smoke run onboards it), its seller organisation active. */
export const cachedSellerToken = () =>
  cachedToken('seller@example.com', () => customerToken('seller@example.com'));

/** R1-13's second seller (the smoke run's marketplace step onboards it). */
export const cachedSecondSellerToken = () =>
  cachedToken('seller2@example.com', () => customerToken('seller2@example.com'));

/**
 * The mock carrier's pickup code as its driver holds it (logistics mock.ts `mockPickupCode`): six
 * digits of an HMAC under the webhook secret over the booking and the code's issue (five codes a
 * shipment, pickup-otp.md P4).
 */
function mockDriverCode(secret: string, providerRef: string, issuesLeft: number): string {
  const issue = 5 - issuesLeft;
  const mac = createHmac('sha256', secret).update(`pickup:${providerRef}:${issue}`).digest('hex');
  return (BigInt(`0x${mac.slice(0, 15)}`) % 1_000_000n).toString().padStart(6, '0');
}

/**
 * The mock carrier's signed tracking webhook (logistics.md §6), at the stack's time, as
 * `scripts/smoke-marketplace.ts` posts it: the mock's own poll replays fixed days ahead.
 */
export async function carrierEvents(
  staff: string,
  shipmentId: string,
  statuses: readonly ('picked_up' | 'in_transit' | 'out_for_delivery' | 'delivered')[],
) {
  const { data: shipment } = await coreApi(staff).GET('/admin/logistics/shipments/{id}', {
    params: { path: { id: shipmentId } },
  });
  if (!shipment) throw new Error(`shipment ${shipmentId} not found`);
  // The mock's booking ref carries its pickup day and transit days (logistics mock.ts).
  const providerRef = `mock_${shipment.id}_${shipment.pickupDate.replace(/-/g, '')}_${shipment.transitDays}`;
  // The driver's code at the seller's door first (pickup-otp.md P1): Ops enter it as a seller
  // reading it out, unless the seller already has.
  if (shipment.pickupCode.state === 'active') {
    const code = mockDriverCode(
      env['core-api']!.LOGISTICS_WEBHOOK_SECRET!,
      providerRef,
      shipment.pickupCode.issuesLeft,
    );
    const handed = await coreApi(staff).POST('/admin/logistics/shipments/{id}/pickup', {
      params: { path: { id: shipment.id } },
      body: { code },
    });
    if (!handed.data) throw new Error(`pickup code: ${JSON.stringify(handed.error)}`);
  }
  const now = Date.now();
  const body = JSON.stringify({
    events: statuses.map((status, i) => ({
      eventId: `${providerRef}:${status}:${randomUUID()}`,
      providerRef,
      status,
      at: new Date(now - (statuses.length - i) * 60_000).toISOString(),
      location: 'Bengaluru',
      note: null,
    })),
  });
  const timestamp = String(now);
  const signature = createHmac('sha256', env['core-api']!.LOGISTICS_WEBHOOK_SECRET!)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  const res = await fetch(`${CORE_API}/v1/webhooks/logistics/mock`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mock-timestamp': timestamp,
      'x-mock-signature': signature,
    },
    body,
  });
  if (!res.ok) throw new Error(`carrier webhook: HTTP ${res.status} ${await res.text()}`);
}

/**
 * The mock aggregator pays back every refund Payments has asked of it on these purposes' holds,
 * with its signed `refund.processed`, as `scripts/smoke-marketplace.ts` does: the mock settles a
 * refund only on that webhook. Returns how many it paid back.
 */
export async function refundsProcessed(
  staff: string,
  purposeRefs: readonly string[],
): Promise<number> {
  const payments = createPaymentsClient({ baseUrl: PAYMENTS, getToken: () => staff });
  let paid = 0;
  for (const purposeRef of purposeRefs) {
    const { data } = await payments.GET('/v1/holds', { params: { query: { purposeRef } } });
    for (const hold of data?.holds ?? []) {
      const detail = await payments.GET('/v1/holds/{holdId}', {
        params: { path: { holdId: hold.id } },
      });
      for (const refund of detail.data?.refunds ?? []) {
        if (refund.status !== 'requested' && refund.status !== 'instructed') continue;
        const body = JSON.stringify({
          id: `evt_e2e_${randomUUID()}`,
          type: 'refund.processed',
          data: {
            type: 'refund.processed',
            refundId: refund.id,
            providerRefundRef: `rfnd_e2e_${refund.id}`,
          },
        });
        const timestamp = String(Date.now());
        const signature = createHmac('sha256', env.payments!.MOCK_WEBHOOK_SECRET!)
          .update(`${timestamp}.${body}`)
          .digest('hex');
        const res = await fetch(`${PAYMENTS}/v1/webhooks/mock`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-mock-timestamp': timestamp,
            'x-mock-signature': signature,
          },
          body,
        });
        if (!res.ok) throw new Error(`refund webhook: HTTP ${res.status} ${await res.text()}`);
        paid += 1;
      }
    }
  }
  return paid;
}

/** The demo vendor's owner signs in with a code. */
export async function vendorToken(): Promise<string> {
  const identity = createIdentityClient({ baseUrl: IDENTITY });
  const seen = await mailMark('vendor@example.com');
  let challenge = await identity.POST('/v1/auth/otp/request', {
    body: { kind: 'email', value: 'vendor@example.com' },
  });
  const wait = challenge.error?.error.details?.retryAfterSeconds;
  if (typeof wait === 'number') {
    await sleep((wait + 1) * 1000);
    challenge = await identity.POST('/v1/auth/otp/request', {
      body: { kind: 'email', value: 'vendor@example.com' },
    });
  }
  const code = await codeFor('vendor@example.com', seen);
  const session = await identity.POST('/v1/auth/otp/verify', {
    body: { challengeId: challenge.data!.challengeId, code, adultDeclared: true },
  });
  return session.data!.sessionToken;
}

export const coreApi = (token: string) =>
  createCoreApiClient({ baseUrl: CORE_API, getToken: () => token });

export const identityApi = (token: string) =>
  createIdentityClient({ baseUrl: IDENTITY, getToken: () => token });

/** Uploads a photo (a PNG: the 1×1 one unless `body` is given) through Media's presigned PUT. */
export async function photo(
  token: string,
  purpose: 'site_photo' | 'proof_photo' | 'catalogue_image' | 'product_texture',
  orgId?: string,
  body: Buffer<ArrayBuffer> = PNG,
): Promise<string> {
  const api = coreApi(token);
  const upload = await api.POST('/v1/media/uploads', {
    body: {
      purpose,
      contentType: 'image/png',
      sizeBytes: body.byteLength,
      ...(orgId ? { orgId } : {}),
    },
  });
  if (!upload.data) throw new Error(`upload: ${JSON.stringify(upload.error)}`);
  await fetch(upload.data.upload.url, {
    method: 'PUT',
    headers: upload.data.upload.headers as Record<string, string>,
    body,
  });
  await api.POST('/v1/media/{mediaId}/complete', { params: { path: { mediaId: upload.data.id } } });
  return upload.data.id;
}

/** Signs the customer in through the app with a code from Mailpit. */
export async function signIn(page: Page, email: string) {
  await page.goto(ACCOUNT_HOME);
  await expect(page.getByRole('heading', { name: 'Follow your project' })).toBeVisible();
  await page.getByLabel('Email address or mobile number').fill(email);
  const seen = await mailMark(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await codeFor(email, seen));
  // A new account declares its holder is 18 or over (dpdp-loose-ends.md A1).
  await page.getByRole('checkbox', { name: 'I am 18 or over' }).check();
  await page.getByRole('button', { name: 'Sign in' }).click();
  if (EDITION === 'materials') await expect(page).toHaveURL(/\/account\/orders(\?|$)/);
  else await expect(page.getByRole('link', { name: 'Start a project' })).toBeVisible();
}

/**
 * The quick job's booked time arrives, as `scripts/smoke-quick-jobs.ts` makes it: a vendor
 * completes no earlier than 30 minutes before the time (R1-52), so the accepted job and its booking
 * move to start now in the local database, in one transaction without the triggers that rightly
 * refuse to move a booking. On the port `pnpm db:reset` gave the services.
 */
export async function startNow(jobId: string): Promise<void> {
  const url = new URL(process.env.ADMIN_DATABASE_URL ?? env['core-api']!.DATABASE_URL!);
  if (!process.env.ADMIN_DATABASE_URL) {
    url.username = 'postgres';
    url.password = 'postgres';
  }
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error(`startNow only moves jobs in a local database, not ${url.hostname}`);
  }
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(
      `with job as (
         select booking_id, starts_at - now() as shift from core_api.quick_jobs where id = $1
       ), booking as (
         update core_api.scheduling_bookings b
            set starts_at = b.starts_at - job.shift, ends_at = b.ends_at - job.shift,
                blocked_from = b.blocked_from - job.shift, blocked_until = b.blocked_until - job.shift
           from job where b.id = job.booking_id
       )
       update core_api.quick_jobs set starts_at = now() where id = $1`,
      [jobId],
    );
    await client.query('commit');
  } finally {
    await client.end();
  }
}

/**
 * A claim's revisit time arrives (warranties.md §3): the vendor completes a revisit only once it
 * has started (Scheduling's NOT_STARTED), and a revisit is booked at least half a day ahead, so
 * the request's visit and its booking move to a minute ago in the local database, as `startNow`
 * moves a quick job: in one transaction without the triggers that rightly refuse to move a booking.
 */
export async function revisitNow(requestId: string): Promise<void> {
  const url = new URL(process.env.ADMIN_DATABASE_URL ?? env['core-api']!.DATABASE_URL!);
  if (!process.env.ADMIN_DATABASE_URL) {
    url.username = 'postgres';
    url.password = 'postgres';
  }
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error(`revisitNow only moves revisits in a local database, not ${url.hostname}`);
  }
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    const moved = await client.query(
      `with visit as (
         select booking_id, visit_starts_at - (now() - interval '1 minute') as shift
           from core_api.aftersales_service_requests
          where id = $1 and booking_id is not null
       ), booking as (
         update core_api.scheduling_bookings b
            set starts_at = b.starts_at - visit.shift, ends_at = b.ends_at - visit.shift,
                blocked_from = b.blocked_from - visit.shift,
                blocked_until = b.blocked_until - visit.shift
           from visit where b.id = visit.booking_id
       )
       update core_api.aftersales_service_requests r
          set visit_starts_at = now() - interval '1 minute'
         from visit where r.id = $1`,
      [requestId],
    );
    if (moved.rowCount !== 1) throw new Error(`no booked revisit to move for ${requestId}`);
    await client.query('commit');
  } finally {
    await client.end();
  }
}

/**
 * Ends an erasure's cooling-off now (data-rights.md Q1), so the job runs it on its next turn, in
 * the local database `pnpm db:reset` made. Nothing else in the request changes.
 */
export async function eraseNow(userId: string): Promise<void> {
  const url = new URL(process.env.ADMIN_DATABASE_URL ?? env['core-api']!.DATABASE_URL!);
  if (!process.env.ADMIN_DATABASE_URL) {
    url.username = 'postgres';
    url.password = 'postgres';
  }
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error(`eraseNow only moves requests in a local database, not ${url.hostname}`);
  }
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query(
      `update core_api.privacy_requests set erase_after = now(), next_run_at = now()
        where user_id = $1 and kind = 'erasure' and status = 'cooling_off'`,
      [userId],
    );
  } finally {
    await client.end();
  }
}
