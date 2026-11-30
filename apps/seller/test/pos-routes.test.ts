// The counter's route handlers (seller-pos.md §4.1, S7): the tablet's state as the signed-in
// seller; blocks and syncs only from Seller Hub's own JSON, for the business still signed in.
// The session and core-api are faked.
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as blocks } from '../src/app/api/pos/blocks/route';
import { GET as state } from '../src/app/api/pos/state/route';
import { POST as sync } from '../src/app/api/pos/sync/route';

const fake = vi.hoisted(() => ({ apiSeller: vi.fn(), post: vi.fn(), get: vi.fn() }));

vi.mock('../src/lib/config', () => ({ env: () => ({ SELLER_URL: 'https://seller.example' }) }));
vi.mock('../src/lib/session', () => ({
  apiSeller: fake.apiSeller,
  coreApi: () => ({ POST: fake.post, GET: fake.get }),
}));

const SELLER_URL = 'https://seller.example';
const ORG = 'org_0123456789ABCDEFGHJKMNPQRS';
const DEVICE = 'pdv_0123456789ABCDEFGHJKMNPQRS';
const seller = { token: 't', userId: 'usr_1', org: { id: ORG, name: 'Kaveri' }, isOwner: false };
const own = (path: string, body: unknown) =>
  new NextRequest(`${SELLER_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: SELLER_URL },
    body: JSON.stringify(body),
  });
const ok = (data: unknown) => ({
  data,
  error: undefined,
  response: new Response(null, { status: 200 }),
});
const failed = (status: number, code: string) => ({
  data: undefined,
  error: { error: { code } },
  response: new Response(null, { status }),
});

beforeEach(() => {
  for (const fn of Object.values(fake)) fn.mockReset();
  fake.apiSeller.mockResolvedValue({ seller });
});

describe('GET /api/pos/state', () => {
  const ask = (deviceId = DEVICE) =>
    state(new NextRequest(`${SELLER_URL}/api/pos/state?deviceId=${deviceId}`));

  it('answers the business, settings, the tablet and its shop’s catalogue', async () => {
    fake.get.mockImplementation(async (path: string) => {
      if (path === '/v1/orgs/{orgId}/pos')
        return ok({ settings: { prefix: 'KBS' }, heading: null, devices: [] });
      if (path === '/v1/orgs/{orgId}/pos/devices/{deviceId}')
        return ok({ id: DEVICE, locationId: 'slo_1', blocks: [] });
      return ok({ at: 'now', items: [] });
    });
    const res = await ask();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      session: { orgId: ORG, orgName: 'Kaveri', userId: 'usr_1' },
      settings: { prefix: 'KBS' },
      heading: null,
      device: { id: DEVICE, locationId: 'slo_1', blocks: [] },
      catalogue: { at: 'now', items: [] },
    });
    expect(fake.get.mock.calls[2]![1]).toEqual({
      params: { path: { orgId: ORG }, query: { locationId: 'slo_1' } },
    });
  });

  it('refuses a bad device id, passes the session through, and says what core-api said', async () => {
    expect((await ask('nope')).status).toBe(400);
    fake.apiSeller.mockResolvedValueOnce({
      response: NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401 }),
    });
    expect((await ask()).status).toBe(401);
    fake.get.mockResolvedValue(failed(404, 'NOT_FOUND'));
    const res = await ask();
    expect([res.status, await res.json()]).toEqual([404, { error: 'NOT_FOUND' }]);
    fake.get.mockImplementation(async (path: string) =>
      path === '/v1/orgs/{orgId}/pos/catalogue' ? failed(503, 'DOWN') : ok({ locationId: 'slo_1' }),
    );
    expect((await ask()).status).toBe(503);
    fake.get.mockImplementation(async (path: string) =>
      path === '/v1/orgs/{orgId}/pos/devices/{deviceId}' ? failed(404, 'NOT_FOUND') : ok({}),
    );
    expect((await ask()).status).toBe(404);
  });
});

describe('POST /api/pos/blocks and /api/pos/sync', () => {
  it('refuse another origin before reading the session', async () => {
    for (const handler of [blocks, sync]) {
      const res = await handler(
        new NextRequest(`${SELLER_URL}/api/pos/sync`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
          body: '{}',
        }),
      );
      expect(res.status).toBe(403);
    }
    expect(fake.apiSeller).not.toHaveBeenCalled();
  });

  it('refuse a malformed body and a business switched meanwhile', async () => {
    expect((await blocks(own('/api/pos/blocks', { orgId: ORG, deviceId: 'x' }))).status).toBe(422);
    expect(
      (await sync(own('/api/pos/sync', { orgId: ORG, deviceId: DEVICE, bills: [] }))).status,
    ).toBe(422);
    const other = 'org_9999999999ABCDEFGHJKMNPQRS';
    expect((await blocks(own('/api/pos/blocks', { orgId: other, deviceId: DEVICE }))).status).toBe(
      409,
    );
    expect(
      (await sync(own('/api/pos/sync', { orgId: other, deviceId: DEVICE, bills: [{}] }))).status,
    ).toBe(409);
    fake.apiSeller.mockResolvedValue({
      response: NextResponse.json({ error: 'UNAUTHENTICATED' }, { status: 401 }),
    });
    expect(
      (await sync(own('/api/pos/sync', { orgId: ORG, deviceId: DEVICE, bills: [{}] }))).status,
    ).toBe(401);
    expect((await blocks(own('/api/pos/blocks', { orgId: ORG, deviceId: DEVICE }))).status).toBe(
      401,
    );
  });

  it('draw a block and send the bills as the signed-in seller', async () => {
    fake.post.mockResolvedValueOnce(ok({ id: 'pnb_1' }));
    const drawn = await blocks(own('/api/pos/blocks', { orgId: ORG, deviceId: DEVICE }));
    expect([drawn.status, await drawn.json()]).toEqual([201, { id: 'pnb_1' }]);
    expect(fake.post.mock.calls[0]).toEqual([
      '/v1/orgs/{orgId}/pos/devices/{deviceId}/blocks',
      { params: { path: { orgId: ORG, deviceId: DEVICE } } },
    ]);
    fake.post.mockResolvedValueOnce(ok({ results: [], device: { blocks: [] } }));
    const sent = await sync(
      own('/api/pos/sync', {
        orgId: ORG,
        deviceId: DEVICE,
        bills: [{ number: 'KBS/2627/000001' }],
      }),
    );
    expect(sent.status).toBe(200);
    expect(fake.post.mock.calls[1]![1]).toEqual({
      params: { path: { orgId: ORG, deviceId: DEVICE } },
      body: { bills: [{ number: 'KBS/2627/000001' }] },
    });
    fake.post.mockResolvedValue(failed(409, 'BLOCKS_ENOUGH'));
    const refused = await blocks(own('/api/pos/blocks', { orgId: ORG, deviceId: DEVICE }));
    expect([refused.status, await refused.json()]).toEqual([409, { error: 'BLOCKS_ENOUGH' }]);
    const down = await sync(own('/api/pos/sync', { orgId: ORG, deviceId: DEVICE, bills: [{}] }));
    expect(down.status).toBe(409);
  });
});
