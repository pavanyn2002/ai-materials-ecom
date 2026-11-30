// Seller Hub as an app (docs/design/pwa.md §4, §5.3, §6): the counter's manifest with its
// shortcuts, web push in the worker (the same file as Pro's), and /api/push registering this
// browser for Seller Hub only. The session and Comms are faked.
import { existsSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../src/app/api/push/route';
import { sellerManifest } from '../src/lib/pwa';

const fake = vi.hoisted(() => ({ token: vi.fn(), post: vi.fn() }));

vi.mock('../src/lib/config', () => ({ env: () => ({ SELLER_URL: 'https://seller.example' }) }));
vi.mock('../src/lib/session', () => ({
  sessionToken: fake.token,
  comms: () => ({ POST: fake.post }),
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
const post = (origin: string, body: unknown) =>
  new Request('https://seller.example/api/push', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  fake.token.mockReset().mockResolvedValue('tok');
  fake.post.mockReset().mockResolvedValue({ data: { id: 'psb_1' }, response: { status: 201 } });
});

describe('Seller Hub as an app', () => {
  it('opens on the counter, with shortcuts to the orders, the payouts and the counter', () => {
    const manifest = sellerManifest();
    expect(manifest).toMatchObject({ id: '/', start_url: '/pos', display: 'standalone' });
    expect(manifest.shortcuts?.map((s) => s.url)).toEqual(['/orders', '/payouts', '/pos']);
  });

  it('pushes with the same worker code as Pro and the site, with its own icon', () => {
    for (const twin of twins(['pro', 'web'])) expect(file('../public/sw-push.js')).toBe(twin);
    const worker = file('../public/sw.js');
    expect(worker).toContain("importScripts('/sw-push.js')");
    expect(worker.indexOf("self.PUSH_ICON = '/icon-192.png'")).toBeLessThan(
      worker.indexOf('importScripts('),
    );
  });

  it('registers this browser for Seller Hub, from its own pages only', async () => {
    expect((await POST(post('https://seller.example', SUBSCRIPTION))).status).toBe(201);
    expect(fake.post).toHaveBeenCalledWith('/v1/me/push-subscriptions', {
      body: { ...SUBSCRIPTION, app: 'seller' },
    });
    expect((await POST(post('https://evil.example', SUBSCRIPTION))).status).toBe(403);
    const longAuth = { ...SUBSCRIPTION, keys: { ...SUBSCRIPTION.keys, auth: 'a'.repeat(40) } };
    expect((await POST(post('https://seller.example', longAuth))).status).toBe(422);
    fake.token.mockResolvedValue(undefined);
    expect((await POST(post('https://seller.example', SUBSCRIPTION))).status).toBe(401);
    expect(fake.post).toHaveBeenCalledTimes(1);
  });
});
