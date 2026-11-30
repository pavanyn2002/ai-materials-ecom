import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { GST_STATES } from '@platform/contracts/gst-states';
import { createIdentitySettings, shippedIdentitySettings } from '../src/settings';
import { outboxEvents } from '../src/db/schema';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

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

async function createOrg(token: string, displayName = 'Sharma Interiors') {
  const res = await h.client(token).POST('/v1/orgs', { body: { kind: 'vendor', displayName } });
  return res.data?.id as string;
}

const path = (orgId: string) => ({ params: { path: { orgId } } });

describe('organisations', () => {
  it('creates an organisation, makes the creator its owner and activates it', async () => {
    const token = await signIn('+919900000001');
    const res = await h.client(token).POST('/v1/orgs', {
      body: { kind: 'vendor', displayName: 'Sharma Interiors', legalName: 'Sharma Interiors LLP' },
    });
    expect(res.response.status).toBe(201);
    expect(res.data).toMatchObject({
      kind: 'vendor',
      displayName: 'Sharma Interiors',
      role: 'owner',
    });

    const me = await h.client(token).GET('/v1/me');
    expect(me.data?.activeOrgId).toBe(res.data?.id);
    const got = await h.client(token).GET('/v1/orgs/{orgId}', path(res.data?.id as string));
    expect(got.data).toMatchObject({ legalName: 'Sharma Interiors LLP', status: 'active' });

    const types = (await h.service.db.select().from(outboxEvents)).map((e) => e.type);
    expect(types).toEqual(
      expect.arrayContaining(['identity.org.created.v1', 'identity.membership.changed.v1']),
    );
  });

  it('takes an invitation’s life from the settings, and closes kinds it is told to (configuration.md S3)', async () => {
    const settings = {
      number: async () => 2,
      confirmedNumber: async () => null,
      textAt: async () => '2026-11-v1',
      listAt: shippedIdentitySettings.listAt,
    };
    // `identity.signup.self_serve_kinds` is held back until Ops can open organisations: the check
    // stays, every kind open by default.
    const app = await buildApp({ ...h.deps, settings, selfServeKinds: ['household'] });
    try {
      const token = await signIn('+919900000077');
      const post = (kind: string) =>
        app.inject({
          method: 'POST',
          url: '/v1/orgs',
          headers: { authorization: `Bearer ${token}` },
          payload: { kind, displayName: 'A Home' },
        });
      const closed = await post('vendor');
      expect(closed.statusCode).toBe(403);
      expect(closed.json().error.code).toBe('SIGNUP_CLOSED');
      const home = await post('household');
      expect(home.statusCode).toBe(201);
      const invited = await app.inject({
        method: 'POST',
        url: `/v1/orgs/${home.json().id}/members/invite`,
        headers: { authorization: `Bearer ${token}` },
        payload: { kind: 'phone', value: '+919900000078', role: 'member' },
      });
      expect(invited.statusCode, invited.body).toBe(201);
      const expires = new Date(invited.json().expiresAt).getTime();
      expect(expires - h.clock.now().getTime()).toBe(2 * 86_400_000);
    } finally {
      await app.close();
    }
  });

  it('does not allow self-service creation of a platform organisation', async () => {
    const token = await signIn('+919900000001');
    const res = await h.client(token).POST('/v1/orgs', {
      body: { kind: 'platform' as never, displayName: 'Us' },
    });
    expect(res.response.status).toBe(400);
  });

  it('lets an owner rename it and refuses a member', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    const renamed = await h.client(owner).PATCH('/v1/orgs/{orgId}', {
      ...path(orgId),
      body: { displayName: 'Sharma & Co' },
    });
    expect(renamed.data?.displayName).toBe('Sharma & Co');

    const outsider = await signIn('+919900000002');
    const denied = await h
      .client(outsider)
      .PATCH('/v1/orgs/{orgId}', { ...path(orgId), body: { displayName: 'x' } });
    expect(denied.response.status).toBe(403);
  });
});

describe('invitations', () => {
  it('invites by phone; the invitee sees it after signing in and accepts it', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    const invited = await h.client(owner).POST('/v1/orgs/{orgId}/members/invite', {
      ...path(orgId),
      body: { kind: 'phone', value: '98111 11111', role: 'member' },
    });
    expect(invited.response.status).toBe(201);
    expect(h.sender.invites.at(-1)).toMatchObject({
      kind: 'phone',
      to: '+919811111111',
      orgName: 'Sharma Interiors',
      // The life it was given, which the message states (configuration.md S3).
      days: 7,
    });

    const invitee = await signIn('+919811111111');
    const pending = await h.client(invitee).GET('/v1/me/invitations');
    expect(pending.data?.invitations).toEqual([
      expect.objectContaining({
        orgId,
        orgName: 'Sharma Interiors',
        orgKind: 'vendor',
        role: 'member',
      }),
    ]);
    const membershipId = pending.data?.invitations[0]?.id as string;
    const accepted = await h.client(invitee).POST('/v1/me/invitations/{membershipId}/accept', {
      params: { path: { membershipId } },
    });
    expect(accepted.response.status).toBe(200);

    const members = await h.client(owner).GET('/v1/orgs/{orgId}/members', path(orgId));
    expect(members.data?.members.map((m) => [m.role, m.status]).sort()).toEqual([
      ['member', 'active'],
      ['owner', 'active'],
    ]);
  });

  it('hides invitations meant for someone else and expires them after seven days', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    await h.client(owner).POST('/v1/orgs/{orgId}/members/invite', {
      ...path(orgId),
      body: { kind: 'email', value: 'priya@example.in', role: 'member' },
    });
    const stranger = await signIn('+919822222222');
    expect((await h.client(stranger).GET('/v1/me/invitations')).data?.invitations).toEqual([]);

    h.clock.advance(8 * 86_400_000);
    const late = await signIn('priya@example.in');
    expect((await h.client(late).GET('/v1/me/invitations')).data?.invitations).toEqual([]);
  });

  it('declines an invitation', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    await h.client(owner).POST('/v1/orgs/{orgId}/members/invite', {
      ...path(orgId),
      body: { kind: 'phone', value: '+919811111111', role: 'owner' },
    });
    const invitee = await signIn('+919811111111');
    const [invitation] =
      (await h.client(invitee).GET('/v1/me/invitations')).data?.invitations ?? [];
    const declined = await h.client(invitee).POST('/v1/me/invitations/{membershipId}/decline', {
      params: { path: { membershipId: invitation?.id as string } },
    });
    expect(declined.response.status).toBe(204);
    expect((await h.client(invitee).GET('/v1/me/invitations')).data?.invitations).toEqual([]);
  });

  it('refuses a second invitation to the same organisation once the invitee has joined', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    for (const body of [
      { kind: 'phone' as const, value: '+919811111111', role: 'member' as const },
      { kind: 'email' as const, value: 'ravi@example.in', role: 'owner' as const },
    ]) {
      await h.client(owner).POST('/v1/orgs/{orgId}/members/invite', { ...path(orgId), body });
    }
    // The invitee holds both invited contacts on one account.
    const invitee = await signIn('+919811111111');
    h.clock.advance(31_000);
    const stepUp = await h.client(invitee).POST('/v1/me/step-up');
    await h.client(invitee).POST('/v1/me/step-up/verify', {
      body: {
        challengeId: stepUp.data?.challengeId as string,
        code: h.sender.last()?.code as string,
      },
    });
    h.clock.advance(31_000);
    const add = await h.client(invitee).POST('/v1/me/identities', {
      body: { kind: 'email', value: 'ravi@example.in' },
    });
    await h.client(invitee).POST('/v1/me/identities/verify', {
      body: { challengeId: add.data?.challengeId as string, code: h.sender.last()?.code as string },
    });
    const pending = (await h.client(invitee).GET('/v1/me/invitations')).data?.invitations ?? [];
    expect(pending).toHaveLength(2);
    const accept = (membershipId: string) =>
      h.client(invitee).POST('/v1/me/invitations/{membershipId}/accept', {
        params: { path: { membershipId } },
      });

    const first = await accept(pending[0]?.id as string);
    const second = await accept(pending[1]?.id as string);

    expect(first.response.status).toBe(200);
    expect(second.response.status).toBe(409);
    expect(second.error?.error.code).toBe('ALREADY_MEMBER');
    const members = await h.client(owner).GET('/v1/orgs/{orgId}/members', path(orgId));
    expect(members.data?.members.filter((m) => m.status === 'active')).toHaveLength(2);
  });

  it('treats inviting an existing member as a no-op and rejects unknown roles', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    const again = await h.client(owner).POST('/v1/orgs/{orgId}/members/invite', {
      ...path(orgId),
      body: { kind: 'phone', value: '+919900000001', role: 'member' },
    });
    expect(again.response.status).toBe(409);
    expect(again.error?.error.code).toBe('ALREADY_MEMBER');

    const badRole = await h.client(owner).POST('/v1/orgs/{orgId}/members/invite', {
      ...path(orgId),
      body: { kind: 'phone', value: '+919811111111', role: 'emperor' as never },
    });
    expect(badRole.response.status).toBe(400);
  });
});

describe('members', () => {
  async function orgWithMember() {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    await h.client(owner).POST('/v1/orgs/{orgId}/members/invite', {
      ...path(orgId),
      body: { kind: 'phone', value: '+919811111111', role: 'member' },
    });
    const member = await signIn('+919811111111');
    const [invitation] = (await h.client(member).GET('/v1/me/invitations')).data?.invitations ?? [];
    await h.client(member).POST('/v1/me/invitations/{membershipId}/accept', {
      params: { path: { membershipId: invitation?.id as string } },
    });
    const members =
      (await h.client(owner).GET('/v1/orgs/{orgId}/members', path(orgId))).data?.members ?? [];
    const ownerId = members.find((m) => m.role === 'owner')?.userId as string;
    const memberId = members.find((m) => m.role === 'member')?.userId as string;
    return { owner, member, orgId, ownerId, memberId };
  }

  it('changes a role and removes a member, whose access ends', async () => {
    const { owner, member, orgId, memberId } = await orgWithMember();
    await h.client(member).POST('/v1/me/active-org', { body: { orgId } });

    const promoted = await h.client(owner).PATCH('/v1/orgs/{orgId}/members/{userId}', {
      params: { path: { orgId, userId: memberId } },
      body: { role: 'owner' },
    });
    expect(promoted.data?.role).toBe('owner');

    const removed = await h.client(owner).DELETE('/v1/orgs/{orgId}/members/{userId}', {
      params: { path: { orgId, userId: memberId } },
    });
    expect(removed.response.status).toBe(204);
    // Their session acting for the organisation ends with the membership (pro-team.md T3).
    expect((await h.client(member).GET('/v1/orgs/{orgId}', path(orgId))).response.status).toBe(401);
  });

  it('never leaves an organisation without an owner', async () => {
    const { owner, orgId, ownerId } = await orgWithMember();
    const demote = await h.client(owner).PATCH('/v1/orgs/{orgId}/members/{userId}', {
      params: { path: { orgId, userId: ownerId } },
      body: { role: 'member' },
    });
    expect(demote.error?.error.code).toBe('LAST_OWNER');
    const remove = await h.client(owner).DELETE('/v1/orgs/{orgId}/members/{userId}', {
      params: { path: { orgId, userId: ownerId } },
    });
    expect(remove.error?.error.code).toBe('LAST_OWNER');
  });

  it('lets a member read but not manage', async () => {
    const { member, orgId, ownerId } = await orgWithMember();
    await h.client(member).POST('/v1/me/active-org', { body: { orgId } });
    expect(
      (await h.client(member).GET('/v1/orgs/{orgId}/members', path(orgId))).response.status,
    ).toBe(200);
    const kick = await h.client(member).DELETE('/v1/orgs/{orgId}/members/{userId}', {
      params: { path: { orgId, userId: ownerId } },
    });
    expect(kick.response.status).toBe(403);
  });
});

describe('addresses', () => {
  const address = {
    label: 'Site',
    line1: '12, 4th Cross, Indiranagar',
    city: 'Bengaluru',
    stateCode: 'KA' as const,
    pincode: '560038',
    contactName: 'Ravi',
    contactPhone: '99000 12345',
    floorNote: '3rd floor, no lift',
  };

  it('manages my addresses with one default', async () => {
    const token = await signIn('+919900000001');
    const first = await h
      .client(token)
      .POST('/v1/me/addresses', { body: { ...address, isDefault: true } });
    expect(first.response.status).toBe(201);
    expect(first.data).toMatchObject({ contactPhone: '+919900012345', isDefault: true });

    const second = await h.client(token).POST('/v1/me/addresses', {
      body: { ...address, label: 'Home', isDefault: true },
    });
    const list = await h.client(token).GET('/v1/me/addresses');
    expect(list.data?.addresses.filter((a) => a.isDefault).map((a) => a.id)).toEqual([
      second.data?.id,
    ]);

    const updated = await h.client(token).PATCH('/v1/me/addresses/{addressId}', {
      params: { path: { addressId: first.data?.id as string } },
      body: { label: 'Old site' },
    });
    expect(updated.data?.label).toBe('Old site');

    const archived = await h.client(token).DELETE('/v1/me/addresses/{addressId}', {
      params: { path: { addressId: first.data?.id as string } },
    });
    expect(archived.response.status).toBe(204);
    expect((await h.client(token).GET('/v1/me/addresses')).data?.addresses).toHaveLength(1);
  });

  it('validates the state code and PIN code', async () => {
    const token = await signIn('+919900000001');
    const badState = await h
      .client(token)
      .POST('/v1/me/addresses', { body: { ...address, stateCode: 'XX' as never } });
    const badPin = await h
      .client(token)
      .POST('/v1/me/addresses', { body: { ...address, pincode: '012345' } });
    expect([badState.response.status, badPin.response.status]).toEqual([400, 400]);
  });

  it('accepts a territory the GST state list adds from its date, and keeps a retired code on stored addresses (adaptability.md §4.1)', async () => {
    const start = new Date(h.clock.now().getTime() + 3_600_000);
    const added = {
      code: '39',
      name: 'New Territory',
      kind: 'ut',
      gstinPrefix: '39',
      addressCode: 'NT',
    };
    // From the start a new territory is listed and Lakshadweep (LD) is retired into it.
    const later = [
      ...GST_STATES.map((s) => (s.code === '31' ? { ...s, legacyOf: '39' } : s)),
      added,
    ];
    const settings = createIdentitySettings({
      clock: h.clock,
      read: async () => [
        {
          key: 'tax.gst.states',
          value: GST_STATES,
          next: { validFrom: start.toISOString(), value: later },
        },
      ],
    });
    expect(await settings.ready(1_000)).toBe(true);
    const app = await buildApp({ ...h.deps, settings });
    try {
      const token = await signIn('+919900000001');
      const send = (method: 'POST' | 'PATCH', url: string, payload: Record<string, unknown>) =>
        app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, payload });
      const post = (stateCode: string) =>
        send('POST', '/v1/me/addresses', { ...address, stateCode });

      const early = await post('NT');
      expect(early.statusCode).toBe(400);
      expect(early.json().error.code).toBe('STATE_UNKNOWN');
      const island = await post('LD');
      expect(island.statusCode).toBe(201);
      const islandId = island.json().id as string;

      h.clock.set(start);
      expect((await post('NT')).statusCode).toBe(201);
      // A new address may no longer name the retired code; the stored one keeps it.
      expect((await post('LD')).statusCode).toBe(400);
      const kept = await send('PATCH', `/v1/me/addresses/${islandId}`, {
        label: 'Island site',
        stateCode: 'LD',
      });
      expect(kept.statusCode).toBe(200);
      expect(kept.json()).toMatchObject({ label: 'Island site', stateCode: 'LD' });
      expect(
        (await send('PATCH', `/v1/me/addresses/${islandId}`, { stateCode: 'NT' })).statusCode,
      ).toBe(200);
      // Back to the retired code is a new choice of it, refused.
      expect(
        (await send('PATCH', `/v1/me/addresses/${islandId}`, { stateCode: 'LD' })).statusCode,
      ).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('keeps other people’s addresses out of reach', async () => {
    const mine = await signIn('+919900000001');
    const created = await h.client(mine).POST('/v1/me/addresses', { body: address });
    const theirs = await signIn('+919822222222');
    const res = await h.client(theirs).PATCH('/v1/me/addresses/{addressId}', {
      params: { path: { addressId: created.data?.id as string } },
      body: { label: 'stolen' },
    });
    expect(res.response.status).toBe(404);
  });

  it('manages organisation addresses with org permissions', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    const created = await h
      .client(owner)
      .POST('/v1/orgs/{orgId}/addresses', { ...path(orgId), body: address });
    expect(created.response.status).toBe(201);
    const list = await h.client(owner).GET('/v1/orgs/{orgId}/addresses', path(orgId));
    expect(list.data?.addresses).toHaveLength(1);

    const outsider = await signIn('+919822222222');
    expect(
      (await h.client(outsider).GET('/v1/orgs/{orgId}/addresses', path(orgId))).response.status,
    ).toBe(403);
  });
});

describe('edge cases', () => {
  it('refreshes a pending invitation instead of duplicating it, and rejects invalid contacts', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    const body = { kind: 'phone' as const, value: '+919811111111', role: 'member' as const };
    const first = await h
      .client(owner)
      .POST('/v1/orgs/{orgId}/members/invite', { ...path(orgId), body });
    h.clock.advance(86_400_000);
    const second = await h.client(owner).POST('/v1/orgs/{orgId}/members/invite', {
      ...path(orgId),
      body: { ...body, role: 'owner' },
    });
    expect(second.data?.id).toBe(first.data?.id);
    expect(
      new Date(second.data?.expiresAt as string) > new Date(first.data?.expiresAt as string),
    ).toBe(true);

    const invalid = await h.client(owner).POST('/v1/orgs/{orgId}/members/invite', {
      ...path(orgId),
      body: { ...body, value: '123' },
    });
    expect(invalid.error?.error.code).toBe('CONTACT_INVALID');
  });

  it('will not accept an invitation meant for someone else or change an unknown member', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    const invite = await h.client(owner).POST('/v1/orgs/{orgId}/members/invite', {
      ...path(orgId),
      body: { kind: 'phone', value: '+919811111111', role: 'member' },
    });
    const stranger = await signIn('+919822222222');
    const res = await h.client(stranger).POST('/v1/me/invitations/{membershipId}/accept', {
      params: { path: { membershipId: invite.data?.id as string } },
    });
    expect(res.response.status).toBe(404);

    const unknown = await h.client(owner).PATCH('/v1/orgs/{orgId}/members/{userId}', {
      params: { path: { orgId, userId: 'usr_01JABCDEF0123456789ABCDEFG' } },
      body: { role: 'owner' },
    });
    expect(unknown.response.status).toBe(404);
    const unknownRemove = await h.client(owner).DELETE('/v1/orgs/{orgId}/members/{userId}', {
      params: { path: { orgId, userId: 'usr_01JABCDEF0123456789ABCDEFG' } },
    });
    expect(unknownRemove.response.status).toBe(404);
  });

  it('validates address phones, updates phone and default, and 404s on unknown addresses', async () => {
    const token = await signIn('+919900000001');
    const bad = await h.client(token).POST('/v1/me/addresses', {
      body: {
        label: 'X',
        line1: 'Y',
        city: 'Z',
        stateCode: 'KA',
        pincode: '560001',
        contactPhone: '12',
      },
    });
    expect(bad.error?.error.code).toBe('CONTACT_INVALID');

    const base = {
      label: 'A',
      line1: 'Road 1',
      city: 'Bengaluru',
      stateCode: 'KA' as const,
      pincode: '560001',
    };
    const a = await h
      .client(token)
      .POST('/v1/me/addresses', { body: { ...base, isDefault: true } });
    const b = await h.client(token).POST('/v1/me/addresses', { body: { ...base, label: 'B' } });
    const patched = await h.client(token).PATCH('/v1/me/addresses/{addressId}', {
      params: { path: { addressId: b.data?.id as string } },
      body: { contactPhone: '9811111111', isDefault: true },
    });
    expect(patched.data).toMatchObject({ contactPhone: '+919811111111', isDefault: true });
    const list = (await h.client(token).GET('/v1/me/addresses')).data?.addresses ?? [];
    expect(list.find((x) => x.id === a.data?.id)?.isDefault).toBe(false);

    const missing = await h.client(token).DELETE('/v1/me/addresses/{addressId}', {
      params: { path: { addressId: 'adr_01JABCDEF0123456789ABCDEFG' } },
    });
    expect(missing.response.status).toBe(404);
  });
});

describe('invitations sent (R2-70, PRO-1)', () => {
  it('sends at most 30 an hour from one person', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    const invite = () =>
      h.client(owner).POST('/v1/orgs/{orgId}/members/invite', {
        ...path(orgId),
        body: { kind: 'phone', value: '+919811111111', role: 'member' },
      });
    for (let n = 1; n <= 30; n += 1) {
      expect((await invite()).response.status, `invite ${n}`).toBe(201);
    }
    const sent = h.sender.invites.length;
    expect((await invite()).response.status).toBe(429);
    expect(h.sender.invites).toHaveLength(sent);
  });
});
