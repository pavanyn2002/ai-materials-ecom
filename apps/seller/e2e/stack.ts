// The local stack as the suite's other actors see it: Ops, the buyer, the aggregator and the
// carrier act through the APIs, the seller through Seller Hub. Codes come from Mailpit.
import { createHmac, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { createPaymentsClient } from '@platform/contracts/clients/payments';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

const local = (file: string) =>
  JSON.parse(readFileSync(new URL(`../../../.local/${file}`, import.meta.url), 'utf8'));

type Env = Record<string, Record<string, string>>;
const env = local('env.json') as Env;
const IDENTITY = env.ops?.IDENTITY_URL ?? 'http://localhost:4001';
const CORE_API = env.ops?.CORE_API_URL ?? 'http://localhost:4002';
const OPS = env.ops?.OPS_URL ?? 'http://localhost:3003';
const PAYMENTS = env.ops?.PAYMENTS_URL ?? 'http://localhost:4004';
const seed = local('seed.json') as { smokeClient: { clientId: string; clientSecret: string } };
const DOTENV = new URL('../../../.env', import.meta.url);
const dotenv = existsSync(DOTENV) ? readFileSync(DOTENV, 'utf8') : '';
const MAILPIT = `http://localhost:${/^MAILPIT_PORT=(\d+)/m.exec(dotenv)?.[1] ?? '8025'}`;

/** A 1×1 PNG, as a seller's photo. */
export const PNG = Buffer.from(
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

export const mailMark = async (address: string) =>
  new Set((await messagesTo(address)).map((m) => m.ID));

/** The six digits of the first new message whose subject matches (a sign-in code by default). */
export async function codeFor(
  address: string,
  seen: Set<string>,
  subject: RegExp = /code/i,
): Promise<string> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    for (const fresh of (await messagesTo(address)).filter((m) => !seen.has(m.ID))) {
      const message = (await (await fetch(`${MAILPIT}/api/v1/message/${fresh.ID}`)).json()) as {
        Subject: string;
        Text: string;
      };
      const code = subject.test(message.Subject) ? /\b(\d{6})\b/.exec(message.Text)?.[1] : null;
      if (code) return code;
    }
    await sleep(500);
  }
  throw new Error(`no code mailed to ${address}`);
}

/** Staff sign in through the mock IdP, following redirects by hand to keep the cookies. */
export async function staffToken(): Promise<string> {
  const returnTo = `${OPS}/auth/callback`;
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
    if (next.href.startsWith(returnTo)) {
      const exchanged = await createIdentityClient({ baseUrl: IDENTITY }).POST(
        '/v1/auth/staff/exchange',
        { body: { code: next.searchParams.get('code') ?? '' } },
      );
      return exchanged.data!.sessionToken;
    }
    url = next.href;
  }
  throw new Error('staff sign-in did not finish');
}

export const coreApi = (token: string) =>
  createCoreApiClient({ baseUrl: CORE_API, getToken: () => token });
export const identityApi = (token: string) =>
  createIdentityClient({ baseUrl: IDENTITY, getToken: () => token });

/** A buyer's session token by code (Mailpit): the buyer's side runs through the APIs here. */
export async function customerToken(email: string): Promise<string> {
  const identity = createIdentityClient({ baseUrl: IDENTITY });
  const seen = await mailMark(email);
  const challenge = await identity.POST('/v1/auth/otp/request', {
    body: { kind: 'email', value: email },
  });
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
 * Payments as the smoke run's service client (it reads and releases holds), for what Payments'
 * auto-release job would do 7 days after delivery.
 */
export async function paymentsService() {
  const token = await createIdentityClient({ baseUrl: IDENTITY }).POST('/internal/service-token', {
    body: seed.smokeClient,
  });
  if (!token.data) throw new Error(`service token: ${JSON.stringify(token.error)}`);
  return createPaymentsClient({ baseUrl: PAYMENTS, getToken: () => token.data.accessToken });
}

/** Signs and posts a webhook the way the mock aggregator does (payments.md §6). */
export async function aggregator(event: Record<string, unknown>) {
  const body = JSON.stringify({ id: `evt_e2e_${randomUUID()}`, type: event.type, data: event });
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
  const json = (await res.json()) as { outcome?: string };
  expect(json.outcome, `webhook ${String(event.type)}`).toBe('processed');
}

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

/** The pickup code the mock carrier's driver shows the seller's staff for a shipment now. */
export async function driverPickupCode(staff: string, shipmentId: string): Promise<string> {
  const { data: shipment } = await coreApi(staff).GET('/admin/logistics/shipments/{id}', {
    params: { path: { id: shipmentId } },
  });
  if (!shipment) throw new Error(`shipment ${shipmentId} not found`);
  const providerRef = `mock_${shipment.id}_${shipment.pickupDate.replace(/-/g, '')}_${shipment.transitDays}`;
  return mockDriverCode(
    env['core-api']!.LOGISTICS_WEBHOOK_SECRET!,
    providerRef,
    shipment.pickupCode.issuesLeft,
  );
}

/**
 * The mock carrier's signed tracking webhook (logistics.md §6), at the stack's time, as
 * `scripts/smoke-marketplace.ts` posts it.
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

/** A new person signs up to Seller Hub with a code from Mailpit, and lands on /setup. */
export async function signUp(page: Page, email: string) {
  await page.goto('/sign-in');
  await expect(
    page.getByRole('heading', { name: 'Your catalogue, stock and orders' }),
  ).toBeVisible();
  await noSeriousViolations(page);
  const seen = await mailMark(email);
  await page.getByLabel('Email address or mobile number').fill(email);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(await codeFor(email, seen));
  // A new account declares its holder is 18 or over (dpdp-loose-ends.md A1).
  await page.getByRole('checkbox', { name: 'I am 18 or over' }).check();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Set up your business' })).toBeVisible();
}

/**
 * A person already signed in (a token from `customerToken`) opens Seller Hub without the sign-in
 * page: Identity allows five codes per contact in 15 minutes.
 */
export async function sellerSession(page: Page, token: string) {
  await page.context().addCookies([
    {
      name: 'seller_session',
      value: token,
      url: process.env.SELLER_URL ?? 'http://localhost:3002',
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
}

/** The seller's Identity session, from Seller Hub's cookie: for reading its organisation. */
export async function sessionOf(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find((c) => c.name === 'seller_session');
  if (!cookie) throw new Error('not signed in to Seller Hub');
  return cookie.value;
}

/** No serious or critical accessibility violation (WCAG 2.1 AA, ui-direction §8). */
export async function noSeriousViolations(page: Page) {
  // Reduced motion, so text is not read halfway through its entrance (ui-direction.md §6).
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  const serious = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

/** The page fits at every width the checklist names: no sideways scroll (ui-direction.md §8). */
export async function fitsEveryWidth(page: Page) {
  const size = page.viewportSize();
  for (const width of [320, 375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `page wider than ${width}px by ${overflow}px`).toBeLessThanOrEqual(0);
  }
  if (size) await page.setViewportSize(size);
}

/** An EAN-13 with its check digit. */
export function ean13(first12: string): string {
  const sum = [...first12].reduce((acc, d, i) => acc + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return `${first12}${(10 - (sum % 10)) % 10}`;
}

/** Polls until `probe` returns something, or fails after `ms`. */
export async function eventually<T>(
  what: string,
  probe: () => Promise<T | undefined>,
  ms = 60_000,
): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(1_000);
  }
}

/**
 * Waits until core-api counts the seller eligible (network.md I2). Its network poll takes a payout
 * account's activation from Payments a moment after the aggregator's webhook; until then a cart
 * line of the seller's has `seller_ineligible` (no promotion, no price), and an offer saved
 * meanwhile stays unlisted in Search until its next offer event (storefront-gaps.md §5).
 */
export async function untilEligible(token: string, orgId: string): Promise<void> {
  await eventually('the seller eligible to sell', async () => {
    const view = await coreApi(token).GET('/v1/orgs/{orgId}/network', {
      params: { path: { orgId } },
    });
    return view.data?.eligibility.eligible ? true : undefined;
  });
}
