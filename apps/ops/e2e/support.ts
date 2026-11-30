// Shared steps for the Ops end-to-end specs: the local stack's files, the axe check, staff
// sign-in, a customer's session and core-api as staff, and a reconciliation break for the
// Finance queue.
import { createHmac, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { specEdition } from '@platform/kernel/edition-specs';
import { expect, type Page } from '@playwright/test';

const local = (file: string) =>
  JSON.parse(readFileSync(new URL(`../../../.local/${file}`, import.meta.url), 'utf8'));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const DOTENV = new URL('../../../.env', import.meta.url);
const dotenv = existsSync(DOTENV) ? readFileSync(DOTENV, 'utf8') : '';
const MAILPIT = `http://localhost:${/^MAILPIT_PORT=(\d+)/m.exec(dotenv)?.[1] ?? '8025'}`;

/** The staff session the browser holds after `signIn`, to check results through core-api. */
export async function staffSession(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find((c) => c.name === 'ops_session');
  if (!cookie) throw new Error('not signed in to Ops');
  return cookie.value;
}

export const coreApi = (token: string) =>
  createCoreApiClient({ baseUrl: local('env.json').ops.CORE_API_URL, getToken: () => token });
export const identityApi = (token: string) =>
  createIdentityClient({ baseUrl: local('env.json').ops.IDENTITY_URL, getToken: () => token });

const messagesTo = async (address: string) =>
  (
    (await (
      await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`)
    ).json()) as { messages: { ID: string }[] }
  ).messages;

/**
 * A customer signs in with a code by email, through the API (Mailpit holds the code).
 * shortcut: the same as Pro's e2e/stack.ts (apps may not import each other); share it in a test
 * package if a third app needs it.
 */
export async function userToken(email: string): Promise<string> {
  const identity = createIdentityClient({ baseUrl: local('env.json').ops.IDENTITY_URL });
  const seen = new Set((await messagesTo(email)).map((m) => m.ID));
  const challenge = await identity.POST('/v1/auth/otp/request', {
    body: { kind: 'email', value: email },
  });
  for (let attempt = 0; attempt < 40; attempt += 1) {
    for (const fresh of (await messagesTo(email)).filter((m) => !seen.has(m.ID))) {
      const message = (await (await fetch(`${MAILPIT}/api/v1/message/${fresh.ID}`)).json()) as {
        Subject: string;
        Text: string;
      };
      const code = /code/i.test(message.Subject) ? /\b(\d{6})\b/.exec(message.Text)?.[1] : null;
      if (!code) continue;
      const session = await identity.POST('/v1/auth/otp/verify', {
        body: { challengeId: challenge.data!.challengeId, code, adultDeclared: true },
      });
      return session.data!.sessionToken;
    }
    await sleep(500);
  }
  throw new Error(`no code mailed to ${email}`);
}

/**
 * The signed-in admin's own calendar, taking inspections and consultations and open all day every
 * day, so a run finds free times whatever the hour (the smoke run opens the same one).
 */
export async function fieldCalendar(staff: string): Promise<{ id: string; name: string }> {
  const me = await identityApi(staff).GET('/admin/me');
  expect(me.data, JSON.stringify(me.error)).toBeTruthy();
  const ops = coreApi(staff);
  const listed = await ops.GET('/admin/scheduling/resources', {
    params: { query: { kind: 'staff' } },
  });
  let calendar = listed.data?.resources.find((r) => r.ref === me.data!.userId);
  if (!calendar) {
    const opened = await ops.POST('/admin/scheduling/resources', {
      body: {
        kind: 'staff',
        ref: me.data!.userId,
        name: 'E2E field team',
        skills: ['consult', 'site_visit'],
        status: 'active',
      },
    });
    expect(opened.data, JSON.stringify(opened.error)).toBeTruthy();
    calendar = opened.data!;
  } else if (!calendar.skills.includes('site_visit') || calendar.status !== 'active') {
    const changed = await ops.PUT('/admin/scheduling/resources/{id}', {
      params: { path: { id: calendar.id } },
      body: {
        name: calendar.name,
        skills: [...new Set([...calendar.skills, 'consult' as const, 'site_visit' as const])],
        status: 'active',
      },
    });
    expect(changed.data, JSON.stringify(changed.error)).toBeTruthy();
    calendar = changed.data!;
  }
  const hours = await ops.PUT('/admin/scheduling/resources/{id}/hours', {
    params: { path: { id: calendar.id } },
    body: {
      hours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startMinute: 0, endMinute: 1440 })),
    },
  });
  expect(hours.response.status, JSON.stringify(hours.error)).toBe(200);
  return { id: calendar.id, name: calendar.name };
}

export async function noSeriousViolations(page: Page) {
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

/**
 * Signs in as the seeded admin and waits for the landing page to settle: under `next dev` the
 * page reloads once its first compile lands, and a link clicked before then is lost.
 */
export async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Sign in with your company account' }).click();
  await expect(page.getByRole('navigation', { name: 'Ops modules' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
}

/**
 * The hold purpose of the payment a break is made on: an order's, or without Materials a quick
 * job's (Payments refuses the absent product's purposes, editions.md §4.3).
 */
const MISMATCH_PURPOSE = specEdition(process.env) === 'projects' ? 'quick_job' : 'order';

/** Puts one break in the Finance queue: a capture for less than was asked (AMOUNT_MISMATCH). */
export async function openAmountMismatch() {
  const env = local('env.json');
  const seed = local('seed.json');
  const token = await fetch(`${env.ops.IDENTITY_URL}/internal/service-token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(seed.smokeClient),
  }).then((r) => r.json());
  const intent = await fetch(`${env.ops.PAYMENTS_URL}/v1/payment-intents`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token.accessToken}`,
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({
      customerRef: seed.customerId,
      purpose: MISMATCH_PURPOSE,
      purposeRef: `e2e_${Date.now()}`,
      amountPaise: '50000',
    }),
  }).then((r) => r.json());
  if (!intent.intent) throw new Error(`payment intent: ${JSON.stringify(intent)}`);
  const body = JSON.stringify({
    id: `evt_e2e_${randomUUID()}`,
    type: 'payment.captured',
    data: {
      type: 'payment.captured',
      providerOrderRef: intent.intent.providerOrderRef,
      providerPaymentRef: `pay_e2e_${Date.now()}`,
      amountPaise: '49000',
    },
  });
  const timestamp = String(Date.now());
  const signature = createHmac('sha256', env.payments.MOCK_WEBHOOK_SECRET)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  const res = await fetch(`${env.ops.PAYMENTS_URL}/v1/webhooks/mock`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-mock-timestamp': timestamp,
      'x-mock-signature': signature,
    },
    body,
  });
  expect(res.ok).toBe(true);
}
