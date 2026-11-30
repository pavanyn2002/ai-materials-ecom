// A site phone shared by staff (R1-52 APP-4), at Ops' routes: sign-out still redirects to sign-in
// and tells the browser to clear this origin's cache and storage, and a queued report or photo of
// another staff member is refused with 409 before it reaches core-api. The session is faked.
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as inspect } from '../src/app/api/field/[projectId]/inspection/route';
import { POST as upload } from '../src/app/api/uploads/route';
import { POST as signOut } from '../src/app/auth/signout/route';

const fake = vi.hoisted(() => ({
  logout: vi.fn(async () => ({})),
  core: vi.fn(),
}));

vi.mock('../src/lib/server', () => ({
  SESSION_COOKIE: 'ops_session',
  config: () => ({ OPS_URL: 'https://ops.example' }),
  sessionToken: async () => 'tok_1',
  identity: () => ({ POST: fake.logout }),
  staffOrNull: async () => ({
    token: 'tok_1',
    userId: 'usr_1',
    displayName: 'Asha',
    roles: ['ops'],
    permissions: ['projects:manage'],
  }),
  can: (staff: { permissions: string[] }, permission: string) =>
    staff.permissions.includes(permission),
  coreApi: () => ({ POST: fake.core }),
}));

const ORIGIN = 'https://ops.example';
const PROJECT = 'prj_0123456789ABCDEFGHJKMNPQRS';

const report = (userId: string) =>
  new NextRequest(`${ORIGIN}/api/field/${PROJECT}/inspection`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify({ clientId: crypto.randomUUID(), userId, answers: { water_ok: true } }),
  });
const params = { params: Promise.resolve({ projectId: PROJECT }) };

describe("Ops' routes on a shared phone", () => {
  beforeEach(() => fake.core.mockReset());

  it('signs out to the sign-in page and clears the cache and storage on the way', async () => {
    const res = await signOut(
      new NextRequest(`${ORIGIN}/auth/signout`, { method: 'POST', headers: { origin: ORIGIN } }),
    );
    expect(fake.logout).toHaveBeenCalledWith('/v1/auth/logout');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${ORIGIN}/login?signedOut=1`);
    expect(res.headers.get('clear-site-data')).toBe('"cache", "storage"');
    expect(res.headers.get('set-cookie')).toMatch(/^ops_session=;/);
  });

  it("refuses another staff member's report with 409 USER_CHANGED", async () => {
    const res = await inspect(report('usr_2'), params);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'USER_CHANGED' });
    expect(fake.core).not.toHaveBeenCalled();
  });

  it("files the signed-in staff member's own report", async () => {
    fake.core.mockResolvedValue({
      data: { inspection: { id: 'ins_1', complete: true } },
      response: { status: 201 },
    });
    const res = await inspect(report('usr_1'), params);
    expect(res.status).toBe(201);
    expect(fake.core.mock.calls[0]![1]).toMatchObject({ body: { answers: { water_ok: true } } });
    expect(fake.core.mock.calls[0]![1].body).not.toHaveProperty('userId');
  });

  it("refuses another staff member's queued photo before it is uploaded", async () => {
    const form = new FormData();
    form.set('purpose', 'site_photo');
    form.set('userId', 'usr_2');
    form.set('file', new File(['x'], 'p.png', { type: 'image/png' }));
    const res = await upload(
      new NextRequest(`${ORIGIN}/api/uploads`, {
        method: 'POST',
        headers: { origin: ORIGIN },
        body: form,
      }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'USER_CHANGED' });
    expect(fake.core).not.toHaveBeenCalled();
  });
});

// R1-52 APP-8: a sibling subdomain is the same site for the cookie, so a write must also carry
// Ops' own Origin, which browsers send on every POST; none at all is refused too.
describe('writes from anywhere but Ops', () => {
  beforeEach(() => fake.core.mockReset());

  const photo = (origin?: string) => {
    const form = new FormData();
    form.set('purpose', 'site_photo');
    form.set('file', new File(['x'], 'p.png', { type: 'image/png' }));
    return upload(
      new NextRequest(`${ORIGIN}/api/uploads`, {
        method: 'POST',
        headers: origin ? { origin } : {},
        body: form,
      }),
    );
  };
  const inspection = (origin?: string) =>
    inspect(
      new NextRequest(`${ORIGIN}/api/field/${PROJECT}/inspection`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) },
        body: '{}',
      }),
      { params: Promise.resolve({ projectId: PROJECT }) },
    );

  it.each([undefined, 'https://evil.example', 'https://ops.example.evil'])(
    'are refused from %s before core-api is called',
    async (origin) => {
      expect((await photo(origin)).status).toBe(403);
      expect((await inspection(origin)).status).toBe(403);
      expect(fake.core).not.toHaveBeenCalled();
    },
  );
});
