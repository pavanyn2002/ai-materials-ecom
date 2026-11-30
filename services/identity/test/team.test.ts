// Pro team (docs/design/pro-team.md): vendor roles, the team cap, removal ending sessions, and the
// signed-in devices a user can sign out (ASVS 3.3.4).
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { memberships, outboxEvents } from '../src/db/schema';
import { createSessionService } from '../src/auth/sessions';
import { createOrgService, TEAM_DEFAULTS } from '../src/orgs/service';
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
  const { data } = await h
    .client()
    .POST('/v1/auth/otp/request', { body: { kind: 'phone', value } });
  const verified = await h.client().POST('/v1/auth/otp/verify', {
    body: {
      challengeId: data?.challengeId as string,
      code: h.sender.last()?.code as string,
      adultDeclared: true,
    },
  });
  return verified.data?.sessionToken as string;
}

async function createOrg(token: string, kind: 'vendor' | 'seller' = 'vendor') {
  const res = await h.client(token).POST('/v1/orgs', { body: { kind, displayName: 'Sharma' } });
  return res.data?.id as string;
}

const path = (orgId: string) => ({ params: { path: { orgId } } });

type Role = 'owner' | 'member' | 'estimator' | 'supervisor' | 'accountant';

function invite(owner: string, orgId: string, phone: string, role: Role) {
  return h.client(owner).POST('/v1/orgs/{orgId}/members/invite', {
    ...path(orgId),
    body: { kind: 'phone', value: phone, role },
  });
}

/** Invites the phone, signs it in, accepts and makes the business its active organisation. */
async function join(owner: string, orgId: string, phone: string, role: Role) {
  await invite(owner, orgId, phone, role);
  const token = await signIn(phone);
  const [invitation] = (await h.client(token).GET('/v1/me/invitations')).data?.invitations ?? [];
  await h.client(token).POST('/v1/me/invitations/{membershipId}/accept', {
    params: { path: { membershipId: invitation?.id as string } },
  });
  await h.client(token).POST('/v1/me/active-org', { body: { orgId } });
  const me = await h.client(token).GET('/v1/me');
  return { token, userId: me.data?.user.id as string, permissions: me.data?.permissions ?? [] };
}

describe('vendor roles', () => {
  it('gives each role its part of Pro, answered on /v1/me', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    const estimator = await join(owner, orgId, '+919811111111', 'estimator');
    const supervisor = await join(owner, orgId, '+919822222222', 'supervisor');
    const accountant = await join(owner, orgId, '+919833333333', 'accountant');

    expect(estimator.permissions).toContain('org:projects:quote');
    expect(estimator.permissions).not.toContain('org:projects:site');
    expect(supervisor.permissions).toContain('org:projects:site');
    expect(supervisor.permissions).not.toContain('org:money:read');
    expect(accountant.permissions).toContain('org:money:read');
    expect(accountant.permissions).not.toContain('org:projects:quote');
    const ownerMe = await h.client(owner).GET('/v1/me');
    expect(ownerMe.data?.permissions).toEqual(
      expect.arrayContaining(['org:members:invite', 'org:projects:quote', 'org:projects:site']),
    );

    // Only owners manage the team.
    const byAccountant = await invite(accountant.token, orgId, '+919844444444', 'estimator');
    expect(byAccountant.response.status).toBe(403);
  });

  it('keeps the vendor roles to vendor businesses', async () => {
    const owner = await signIn('+919900000001');
    const sellerId = await createOrg(owner, 'seller');
    const refused = await invite(owner, sellerId, '+919811111111', 'supervisor');
    expect(refused.error?.error.code).toBe('ROLE_NOT_FOR_ORG');
    expect((await invite(owner, sellerId, '+919811111111', 'member')).response.status).toBe(201);
  });

  it('refuses a role change to a role the business cannot have', async () => {
    const owner = await signIn('+919900000001');
    const sellerId = await createOrg(owner, 'seller');
    const member = await join(owner, sellerId, '+919811111111', 'member');
    const changed = await h.client(owner).PATCH('/v1/orgs/{orgId}/members/{userId}', {
      params: { path: { orgId: sellerId, userId: member.userId } },
      body: { role: 'accountant' },
    });
    expect(changed.error?.error.code).toBe('ROLE_NOT_FOR_ORG');
  });
});

describe('the team', () => {
  it('shows a pending invitation by its masked phone', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    await invite(owner, orgId, '+919811114321', 'supervisor');
    const { data } = await h.client(owner).GET('/v1/orgs/{orgId}/members', path(orgId));
    const pending = data?.members.find((m) => m.status === 'invited');
    expect(pending).toMatchObject({ role: 'supervisor', userId: null });
    expect(pending?.contact).toMatch(/4321$/);
    expect(pending?.contact).not.toContain('98111');
    expect(pending?.expiresAt).toEqual(expect.any(String));
  });

  it('lets an owner cancel a pending invitation, and nothing else', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    const accountant = await join(owner, orgId, '+919833333333', 'accountant');
    await invite(owner, orgId, '+919811114321', 'supervisor');
    const members = async () =>
      (await h.client(owner).GET('/v1/orgs/{orgId}/members', path(orgId))).data?.members ?? [];
    const pending = (await members()).find((m) => m.status === 'invited')!;
    const active = (await members()).find((m) => m.userId === accountant.userId)!;
    const cancel = (token: string, membershipId: string, inOrg = orgId) =>
      h.client(token).DELETE('/v1/orgs/{orgId}/members/invitations/{membershipId}', {
        params: { path: { orgId: inOrg, membershipId } },
      });

    expect((await cancel(accountant.token, pending.membershipId)).response.status).toBe(403);
    // A joined member is removed, not cancelled; another business's invitation is not found.
    expect((await cancel(owner, active.membershipId)).response.status).toBe(404);
    const otherOrg = await createOrg(owner);
    await h.client(owner).POST('/v1/me/active-org', { body: { orgId: otherOrg } });
    await invite(owner, otherOrg, '+919855555555', 'supervisor');
    const theirs = (
      await h.client(owner).GET('/v1/orgs/{orgId}/members', path(otherOrg))
    ).data?.members.find((m) => m.status === 'invited');
    await h.client(owner).POST('/v1/me/active-org', { body: { orgId } });
    expect((await cancel(owner, theirs!.membershipId)).response.status).toBe(404);
    expect((await cancel(owner, pending.membershipId, otherOrg)).response.status).toBe(403);

    expect((await cancel(owner, pending.membershipId)).response.status).toBe(204);
    expect((await members()).some((m) => m.status === 'invited')).toBe(false);
    expect((await cancel(owner, pending.membershipId)).response.status).toBe(404);
    const invitee = await signIn('+919811114321');
    expect((await h.client(invitee).GET('/v1/me/invitations')).data?.invitations).toEqual([]);
    const events = (await h.service.db.select().from(outboxEvents)).filter(
      (e) => e.type === 'identity.membership.changed.v1',
    );
    const data = events.map((e) => (e.envelope as { data: Record<string, unknown> }).data);
    expect(data).toContainEqual(
      expect.objectContaining({
        membershipId: pending.membershipId,
        change: 'removed',
        userId: null,
      }),
    );
  });

  it('refuses an invitation cancelled after it was read but before it is accepted', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    await invite(owner, orgId, '+919811114321', 'supervisor');
    const pending = (
      await h.client(owner).GET('/v1/orgs/{orgId}/members', path(orgId))
    ).data!.members.find((m) => m.status === 'invited')!;
    const ownerId = (await h.client(owner).GET('/v1/me')).data!.user.id;
    const invitee = await signIn('+919811114321');
    const inviteeId = (await h.client(invitee).GET('/v1/me')).data!.user.id;
    // The service as the routes build it; the owner cancels between the invitee's read of the
    // invitation and its transaction (the stale membership id).
    const { db, crypto, clock, messenger } = h.deps;
    const orgs = createOrgService({
      db,
      crypto,
      clock,
      messenger,
      sessions: createSessionService({ db, clock }),
    });
    const read = orgs.listMyInvitations.bind(orgs);
    vi.spyOn(orgs, 'listMyInvitations').mockImplementationOnce(async (userId) => {
      const seen = await read(userId);
      await orgs.cancelInvitation(orgId, pending.membershipId, { userId: ownerId });
      return seen;
    });

    await expect(orgs.respond(inviteeId, pending.membershipId, true)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
    const rows = await h.service.db
      .select()
      .from(memberships)
      .where(eq(memberships.id, pending.membershipId));
    expect(rows.map((r) => [r.status, r.userId])).toEqual([['removed', null]]);
    expect(
      await h.service.db.select().from(memberships).where(eq(memberships.userId, inviteeId)),
    ).toEqual([]);
  });

  it('caps active members and live invitations together', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    for (let i = 1; i < TEAM_DEFAULTS.maxMembers; i += 1) {
      const res = await invite(owner, orgId, `+9198000${String(i).padStart(5, '0')}`, 'supervisor');
      expect(res.response.status).toBe(201);
    }
    const over = await invite(owner, orgId, '+919811111111', 'estimator');
    expect(over.error?.error.code).toBe('TEAM_FULL');
    // Refreshing an invitation already counted is not a new seat.
    expect((await invite(owner, orgId, '+919800000001', 'estimator')).response.status).toBe(201);
  });

  it('ends a removed member’s sessions in that business, and only those', async () => {
    const owner = await signIn('+919900000001');
    const orgId = await createOrg(owner);
    const member = await join(owner, orgId, '+919811111111', 'supervisor');
    // A second session of theirs, acting for their own business.
    const elsewhere = await signIn('+919811111111');
    const ownOrgId = await createOrg(elsewhere);
    await h.client(elsewhere).POST('/v1/me/active-org', { body: { orgId: ownOrgId } });

    const removed = await h.client(owner).DELETE('/v1/orgs/{orgId}/members/{userId}', {
      params: { path: { orgId, userId: member.userId } },
    });
    expect(removed.response.status).toBe(204);
    expect((await h.client(member.token).GET('/v1/me')).response.status).toBe(401);
    expect((await h.client(elsewhere).GET('/v1/me')).response.status).toBe(200);
  });
});

describe('signed-in devices', () => {
  it('signs out every other session and keeps this one', async () => {
    const here = await signIn('+919900000001');
    const other = await signIn('+919900000001');
    const third = await signIn('+919900000001');

    const res = await h.client(here).POST('/v1/me/sessions/revoke-others');
    expect(res.data).toEqual({ revoked: 2 });
    const list = await h.client(here).GET('/v1/me/sessions');
    expect(list.data?.sessions).toEqual([expect.objectContaining({ current: true })]);
    expect((await h.client(other).GET('/v1/me')).response.status).toBe(401);
    expect((await h.client(third).GET('/v1/me')).response.status).toBe(401);
    expect((await h.client(here).GET('/v1/me')).response.status).toBe(200);
  });
});
