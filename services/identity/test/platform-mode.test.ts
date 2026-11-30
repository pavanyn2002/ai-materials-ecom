// The deployment mode in Identity (docs/design/platform-mode.md §2, §5, TV-01): a company
// deployment takes no vendor or seller signup, and staff open those businesses for someone,
// inviting the owner, who signs in with that contact and accepts. Allowed in either mode.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { outboxEvents } from '../src/db/schema';
import { selfServeKindsFor, SELF_SERVE_ORG_KINDS } from '../src/orgs/service';
import { provisionStaff } from '../src/staff/service';
import type { StaffRole } from '../src/roles';
import { OPS_URL, startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness({ staffSso: true });
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

let staffCounter = 0;
async function staffToken(roles: StaffRole[]) {
  staffCounter += 1;
  const email = `mode${staffCounter}@example.in`;
  await provisionStaff(
    h.service.db,
    h.deps.crypto,
    { email, displayName: `Staff ${staffCounter}`, roles },
    h.clock,
  );
  const start = await h.app.inject({
    method: 'GET',
    url: `/v1/auth/staff/start?returnTo=${encodeURIComponent(`${OPS_URL}/auth/callback`)}`,
  });
  const callback = new URL(
    h.idp.authorize(start.headers.location as string, {
      sub: `mode-sub-${staffCounter}`,
      email,
      amr: ['mfa'],
    }),
  );
  const back = await h.app.inject({ method: 'GET', url: `${callback.pathname}${callback.search}` });
  const code = new URL(back.headers.location as string).searchParams.get('code') as string;
  const { data } = await h.client().POST('/v1/auth/staff/exchange', { body: { code } });
  return data?.sessionToken as string;
}

async function signIn(value: string) {
  h.clock.advance(31_000);
  const kind = value.includes('@') ? 'email' : 'phone';
  const { data } = await h.client().POST('/v1/auth/otp/request', { body: { kind, value } });
  const verified = await h.client().POST('/v1/auth/otp/verify', {
    body: {
      challengeId: data?.challengeId as string,
      code: h.sender.last()?.code as string,
      adultDeclared: true,
    },
  });
  return verified.data?.sessionToken as string;
}

const openOrg = (token: string, payload: Record<string, unknown>) =>
  h.app.inject({
    method: 'POST',
    url: '/admin/orgs',
    headers: { authorization: `Bearer ${token}` },
    payload,
  });

describe('self-serve kinds by mode (platform-mode.md §2)', () => {
  it('opens every kind in saas and only households and trade buyers in company', () => {
    expect(selfServeKindsFor('saas', 'combined')).toEqual(SELF_SERVE_ORG_KINDS);
    expect(selfServeKindsFor('company', 'combined')).toEqual(['household', 'trade_buyer']);
  });

  it('refuses a vendor’s own signup in company mode and keeps households open', async () => {
    const app = await buildApp({
      ...h.deps,
      selfServeKinds: selfServeKindsFor('company', 'combined'),
    });
    try {
      const token = await signIn('+919900000101');
      const post = (kind: string) =>
        app.inject({
          method: 'POST',
          url: '/v1/orgs',
          headers: { authorization: `Bearer ${token}` },
          payload: { kind, displayName: 'Kumar Builders' },
        });
      for (const kind of ['vendor', 'seller']) {
        const closed = await post(kind);
        expect(closed.statusCode).toBe(403);
        expect(closed.json().error.code).toBe('SIGNUP_CLOSED');
      }
      expect((await post('household')).statusCode).toBe(201);
    } finally {
      await app.close();
    }
  });
});

describe('staff open a partner’s business (platform-mode.md §5)', () => {
  it('opens a vendor business, invites its owner, who accepts and owns it', async () => {
    const admin = await staffToken(['admin']);
    const opened = await openOrg(admin, {
      kind: 'vendor',
      displayName: 'Kumar Tiling',
      owner: { kind: 'phone', value: '+91 99000 00102' },
    });
    expect(opened.statusCode, opened.body).toBe(201);
    const { org, invitation } = opened.json();
    expect(org).toMatchObject({ kind: 'vendor', displayName: 'Kumar Tiling', status: 'active' });
    expect(h.sender.invites.at(-1)).toMatchObject({
      to: '+919900000102',
      orgName: 'Kumar Tiling',
      role: 'owner',
    });

    const owner = await signIn('+919900000102');
    const listed = (await h.client(owner).GET('/v1/me/invitations')).data?.invitations ?? [];
    expect(listed.map((i) => i.id)).toEqual([invitation.id]);
    const accepted = await h.client(owner).POST('/v1/me/invitations/{membershipId}/accept', {
      params: { path: { membershipId: invitation.id } },
    });
    expect(accepted.response.status).toBeLessThan(300);
    await h.client(owner).POST('/v1/me/active-org', { body: { orgId: org.id } });
    const members = await h.client(owner).GET('/v1/orgs/{orgId}/members', {
      params: { path: { orgId: org.id } },
    });
    expect(members.data?.members.find((m) => m.status === 'active')?.role).toBe('owner');

    const types = (await h.service.db.select().from(outboxEvents)).map((e) => e.type);
    expect(types).toContain('identity.org.created.v1');
  });

  it('refuses a bad contact before opening anything, a household, and staff without the permission', async () => {
    const admin = await staffToken(['admin']);
    const bad = await openOrg(admin, {
      kind: 'seller',
      displayName: 'Rao Cement',
      owner: { kind: 'phone', value: '12' },
    });
    expect(bad.statusCode).toBe(400);
    const household = await openOrg(admin, {
      kind: 'household',
      displayName: 'A Home',
      owner: { kind: 'email', value: 'a@example.in' },
    });
    expect(household.statusCode).toBe(400);
    const types = (await h.service.db.select().from(outboxEvents)).map((e) => e.type);
    expect(types).not.toContain('identity.org.created.v1');

    const support = await staffToken(['support']);
    const refused = await openOrg(support, {
      kind: 'seller',
      displayName: 'Rao Cement',
      owner: { kind: 'email', value: 'owner@rao.example' },
    });
    expect(refused.statusCode).toBe(403);
    const customer = await signIn('+919900000103');
    const notStaff = await openOrg(customer, {
      kind: 'seller',
      displayName: 'Rao Cement',
      owner: { kind: 'email', value: 'owner@rao.example' },
    });
    expect(notStaff.statusCode).toBe(403);
  });
});
