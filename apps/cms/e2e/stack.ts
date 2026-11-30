// The local stack as the CMS suite sees it: the apps' addresses from `.local/env.json`, staff
// sign-in in the browser, the CMS's REST API as the signed-in editor, and a non-staff person's
// session (the demo vendor's, by a code from Mailpit).
// shortcut: the session helpers repeat web's e2e/stack.ts (apps may not import each
// other); they share its session cache, so the suites spend no extra sign-in codes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { expect, type APIResponse, type Page } from '@playwright/test';

const local = (file: string) =>
  JSON.parse(readFileSync(new URL(`../../../.local/${file}`, import.meta.url), 'utf8'));

type Env = Record<string, Record<string, string> | undefined>;
const env = local('env.json') as Env;
export const seed = local('seed.json') as { vendorOrgId: string };

export const CMS = env.cms?.CMS_URL ?? 'http://localhost:3004';
export const WEB = env.web?.WEB_URL ?? 'http://localhost:3000';
const IDENTITY = env.ops?.IDENTITY_URL ?? 'http://localhost:4001';
const CORE_API = env.ops?.CORE_API_URL ?? 'http://localhost:4002';
const DOTENV = new URL('../../../.env', import.meta.url);
const dotenv = existsSync(DOTENV) ? readFileSync(DOTENV, 'utf8') : '';
const MAILPIT = `http://localhost:${/^MAILPIT_PORT=(\d+)/m.exec(dotenv)?.[1] ?? '8025'}`;

export const VENDOR_EMAIL = 'vendor@example.com';

export const coreApi = (token: string) =>
  createCoreApiClient({ baseUrl: CORE_API, getToken: () => token });

/** A short unique slug part, so reruns on one stack never collide. */
export const unique = () =>
  `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/**
 * Staff sign in as an editor: the proxy sends a visitor without a session to Identity's staff
 * sign-in, the mock IdP signs in the seeded admin, and the CMS's callback lands on the admin.
 */
export async function signIn(page: Page) {
  await page.goto('/admin');
  await expect(page).toHaveURL(new RegExp(`^${CMS}/admin/?$`));
  // The media library is in every edition (a product's own collections hide in the other one).
  await expect(page.locator('#nav-media')).toBeAttached();
}

/** Who the CMS takes the browser's session for (Payload's `me`), or null. */
export async function editorOf(page: Page) {
  const res = await page.request.get(`${CMS}/api/editors/me`);
  const body = (await res.json()) as { user: { identityUserId: string } | null };
  return body.user;
}

/** The browser's CMS session, which is the editor's Identity staff session (C6). */
export async function staffSession(page: Page): Promise<string> {
  const cookie = (await page.context().cookies(CMS)).find((c) => c.name === 'cms_session');
  if (!cookie) throw new Error('not signed in to the CMS');
  return cookie.value;
}

/** A write to the CMS's REST API as the browser's editor, from the CMS's own origin. */
export async function cmsWrite(
  page: Page,
  method: 'POST' | 'PATCH',
  path: string,
  data: Record<string, unknown>,
): Promise<APIResponse> {
  return page.request.fetch(`${CMS}${path}`, { method, headers: { origin: CMS }, data });
}

/** Makes a draft in a collection through the API (only drafts skip the publish hooks). */
export async function draft(page: Page, collection: string, data: Record<string, unknown>) {
  const res = await cmsWrite(page, 'POST', `/api/${collection}?draft=true`, {
    ...data,
    _status: 'draft',
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { doc: { id: number } }).doc.id;
}

/** The toast Payload shows after a save. */
export const toast = (page: Page) => page.locator('.payload-toast-container');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const messagesTo = async (address: string) =>
  (
    (await (
      await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`)
    ).json()) as { messages: { ID: string }[] }
  ).messages;

async function codeFor(address: string, seen: Set<string>): Promise<string> {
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

/** A person's session token by a code sent to their email (Mailpit holds it). */
async function codeSession(email: string): Promise<string> {
  const identity = createIdentityClient({ baseUrl: IDENTITY });
  const seen = new Set((await messagesTo(email)).map((m) => m.ID));
  let challenge = await identity.POST('/v1/auth/otp/request', {
    body: { kind: 'email', value: email },
  });
  // A code asked moments ago holds the next one back for a few seconds.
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
  if (!session.data) throw new Error(`code sign-in: ${JSON.stringify(session.error)}`);
  return session.data.sessionToken;
}

/**
 * The demo vendor's session, kept in `.local/e2e-sessions/` with web's and reused while Identity
 * still knows it (codes are limited per contact).
 */
export async function vendorToken(): Promise<string> {
  const cache = new URL(`../../../.local/e2e-sessions/${VENDOR_EMAIL}.txt`, import.meta.url);
  const saved = existsSync(cache) ? readFileSync(cache, 'utf8').trim() : '';
  const identity = createIdentityClient({ baseUrl: IDENTITY, getToken: () => saved });
  if (saved && (await identity.GET('/v1/me')).data) return saved;
  const token = await codeSession(VENDOR_EMAIL);
  mkdirSync(new URL('../../../.local/e2e-sessions/', import.meta.url), { recursive: true });
  writeFileSync(cache, token);
  return token;
}
