// The site as an app (docs/design/pwa.md §4, §5.3, A7): web push in the worker (the same file as
// Pro's), /api/push registering this browser for web only, and the camera allowed on search by
// photo alone. The session and Comms are faked.
import { existsSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import config from '../next.config';
import { DELETE, POST } from '../src/app/api/push/route';

const fake = vi.hoisted(() => ({ token: vi.fn(), post: vi.fn(), delete: vi.fn() }));

vi.mock('../src/lib/config', () => ({ env: () => ({ WEB_URL: 'https://web.example' }) }));
vi.mock('../src/lib/account/session', () => ({
  sessionToken: fake.token,
  comms: () => ({ POST: fake.post, DELETE: fake.delete }),
}));

const file = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
/** The other apps' copies of the push worker this tree holds (a product's tree has one app less). */
const twins = (apps: string[]) =>
  apps
    .map((app) => new URL(`../../${app}/public/sw-push.js`, import.meta.url))
    .filter((url) => existsSync(url))
    .map((url) => readFileSync(url, 'utf8'));
const SUBSCRIPTION = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
};
const write = (method: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request('https://web.example/api/push', {
    method,
    headers: { origin: 'https://web.example', 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  fake.token.mockReset().mockResolvedValue('tok');
  fake.post.mockReset().mockResolvedValue({ data: { id: 'psb_1' }, response: { status: 201 } });
  fake.delete.mockReset().mockResolvedValue({ response: { status: 204 } });
});

describe('the site as an app', () => {
  it('pushes with the same worker code as Pro and Seller Hub', () => {
    for (const twin of twins(['pro', 'seller'])) expect(file('../public/sw-push.js')).toBe(twin);
    expect(file('../public/sw.js')).toContain("importScripts('/sw-push.js')");
  });

  it('registers and forgets this browser for web, from its own pages only', async () => {
    expect((await POST(write('POST', { ...SUBSCRIPTION, label: 'Safari on iPhone' }))).status).toBe(
      201,
    );
    expect(fake.post).toHaveBeenCalledWith('/v1/me/push-subscriptions', {
      body: { ...SUBSCRIPTION, label: 'Safari on iPhone', app: 'web' },
    });
    expect((await DELETE(write('DELETE', { endpoint: SUBSCRIPTION.endpoint }))).status).toBe(204);
    const elsewhere = write('POST', SUBSCRIPTION, { origin: 'https://evil.example' });
    expect((await POST(elsewhere)).status).toBe(403);
    const form = write('POST', SUBSCRIPTION, { 'content-type': 'text/plain' });
    expect((await POST(form)).status).toBe(415);
    expect((await POST(write('POST', { endpoint: 'nope' }))).status).toBe(422);
    const shortKey = { ...SUBSCRIPTION, keys: { ...SUBSCRIPTION.keys, p256dh: 'B'.repeat(16) } };
    expect((await POST(write('POST', shortKey))).status).toBe(422);
    fake.token.mockResolvedValue(undefined);
    expect((await POST(write('POST', SUBSCRIPTION))).status).toBe(401);
    expect(fake.post).toHaveBeenCalledTimes(1);
  });

  it('allows the camera on search by photo only (A7)', async () => {
    const rules = (await config.headers?.()) ?? [];
    const policyFor = (path: string) =>
      rules
        .filter((rule) => rule.source === '/:path*' || rule.source === path)
        .flatMap((rule) => rule.headers)
        .filter((header) => header.key === 'Permissions-Policy')
        .map((header) => header.value)
        .at(-1);
    expect(policyFor('/search/photo')).toContain('camera=(self)');
    expect(policyFor('/account/projects')).toContain('camera=()');
    expect(rules.filter((rule) => JSON.stringify(rule).includes('camera=(self)'))).toHaveLength(1);
  });

  // Search is the shop's: a tree without Materials has no search page.
  it.runIf(existsSync(new URL('../src/app/search/page.tsx', import.meta.url)))(
    'reaches search by photo with a whole page load, so its camera policy applies (A7)',
    () => {
      // A document keeps the Permissions-Policy it loaded with: a client-side move from /search
      // would leave the camera off.
      const search = file('../src/app/search/page.tsx');
      expect(search).toContain('<a href="/search/photo">');
      expect(search).not.toContain('<Link href="/search/photo"');
    },
  );
});
