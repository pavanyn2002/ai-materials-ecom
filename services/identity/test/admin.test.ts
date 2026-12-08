import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { writeAudit } from '@platform/db-kit';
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
  const email = `staff${staffCounter}@example.in`;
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
      sub: `sub-${staffCounter}`,
      email,
      amr: ['mfa'],
    }),
  );
  const back = await h.app.inject({ method: 'GET', url: `${callback.pathname}${callback.search}` });
  const code = new URL(back.headers.location as string).searchParams.get('code') as string;
  const { data } = await h.client().POST('/v1/auth/staff/exchange', { body: { code } });
  return data?.sessionToken as string;
}

async function customer(phone = '+919900000001') {
  h.clock.advance(31_000);
  const { data } = await h
    .client()
    .POST('/v1/auth/otp/request', { body: { kind: 'phone', value: phone } });
  const verified = await h.client().POST('/v1/auth/otp/verify', {
    body: {
      challengeId: data?.challengeId as string,
      code: h.sender.last()?.code as string,
      adultDeclared: true,
    },
  });
  return { token: verified.data?.sessionToken as string, userId: verified.data?.user.id as string };
}

describe('user administration', () => {
  it('finds a user by phone and shows masked details', async () => {
    const { userId } = await customer();
    const support = await staffToken(['support']);
    const found = await h
      .client(support)
      .GET('/admin/users', { params: { query: { phone: '99000 00001' } } });
    expect(found.data?.users.map((u) => u.id)).toEqual([userId]);

    const detail = await h
      .client(support)
      .GET('/admin/users/{userId}', { params: { path: { userId } } });
    expect(detail.data).toMatchObject({
      id: userId,
      status: 'active',
      identities: [expect.objectContaining({ masked: '+91••••••0001' })],
      activeSessions: 1,
    });
  });

  it('suspends a user, ending their sessions, and reactivates them', async () => {
    const { token, userId } = await customer();
    const adminToken = await staffToken(['admin']);
    const suspended = await h.client(adminToken).POST('/admin/users/{userId}/suspend', {
      params: { path: { userId } },
    });
    expect(suspended.data).toEqual({ status: 'suspended', sessionsRevoked: 1 });
    expect((await h.client(token).GET('/v1/me')).response.status).toBe(401);

    const reactivated = await h.client(adminToken).POST('/admin/users/{userId}/reactivate', {
      params: { path: { userId } },
    });
    expect(reactivated.data).toEqual({ status: 'active' });
  });

  it('revokes all of a user’s sessions', async () => {
    const first = await customer();
    await customer();
    const support = await staffToken(['support']);
    const res = await h.client(support).POST('/admin/users/{userId}/sessions/revoke-all', {
      params: { path: { userId: first.userId } },
    });
    expect(res.data).toEqual({ sessionsRevoked: 2 });
    expect((await h.client(first.token).GET('/v1/me')).response.status).toBe(401);
  });

  it('finds a user by verified email or by id, and nobody for an unknown contact', async () => {
    h.clock.advance(31_000);
    const { data } = await h
      .client()
      .POST('/v1/auth/otp/request', { body: { kind: 'email', value: 'asha@example.in' } });
    const verified = await h.client().POST('/v1/auth/otp/verify', {
      body: {
        challengeId: data?.challengeId as string,
        code: h.sender.last()?.code as string,
        adultDeclared: true,
      },
    });
    const userId = verified.data?.user.id as string;
    const support = await staffToken(['support']);
    const search = (query: { userId?: string; phone?: string; email?: string }) =>
      h.client(support).GET('/admin/users', { params: { query } });

    const byEmail = await search({ email: 'Asha@Example.in' });
    const byId = await search({ userId });
    const unknown = await search({ phone: '+919811111111' });

    expect(byEmail.data?.users.map((u) => u.id)).toEqual([userId]);
    expect(byId.data?.users).toEqual([expect.objectContaining({ id: userId, status: 'active' })]);
    expect(unknown.data?.users).toEqual([]);
  });

  it('refuses a search by an invalid phone number', async () => {
    const support = await staffToken(['support']);

    const res = await h
      .client(support)
      .GET('/admin/users', { params: { query: { phone: 'not-a-phone' } } });

    expect(res.response.status).toBe(400);
    expect(res.error?.error.code).toBe('CONTACT_INVALID');
  });

  it('answers NOT_FOUND for a user that does not exist', async () => {
    const adminToken = await staffToken(['admin']);
    const path = { params: { path: { userId: 'usr_01M4T000000000000000000000' } } };

    const detail = await h.client(adminToken).GET('/admin/users/{userId}', path);
    const suspend = await h.client(adminToken).POST('/admin/users/{userId}/suspend', path);
    const revoke = await h
      .client(adminToken)
      .POST('/admin/users/{userId}/sessions/revoke-all', path);

    for (const res of [detail, suspend, revoke]) {
      expect(res.response.status).toBe(404);
      expect(res.error?.error.code).toBe('NOT_FOUND');
    }
  });

  it('shows no last activity for an account that has never signed in', async () => {
    const adminToken = await staffToken(['admin']);
    const created = await h.client(adminToken).POST('/admin/staff', {
      body: { email: 'ravi@example.in', displayName: 'Ravi', roles: ['ops'] },
    });
    const userId = created.data?.userId as string;

    const detail = await h
      .client(adminToken)
      .GET('/admin/users/{userId}', { params: { path: { userId } } });

    expect(detail.data).toMatchObject({
      id: userId,
      displayName: 'Ravi',
      lastActiveAt: null,
      activeSessions: 0,
    });
  });

  it('keeps customers and under-privileged staff out', async () => {
    const { token, userId } = await customer();
    expect(
      (await h.client(token).GET('/admin/users', { params: { query: { userId } } })).response
        .status,
    ).toBe(403);
    const ops = await staffToken(['ops']);
    const res = await h
      .client(ops)
      .POST('/admin/users/{userId}/suspend', { params: { path: { userId } } });
    expect(res.response.status).toBe(403);
  });
});

describe('staff administration', () => {
  it('provisions staff, assigns roles and lists them', async () => {
    const adminToken = await staffToken(['admin']);
    const created = await h.client(adminToken).POST('/admin/staff', {
      body: { email: 'Ravi@Example.in', displayName: 'Ravi', roles: ['finance'] },
    });
    expect(created.response.status).toBe(201);
    const ravi = created.data?.userId as string;

    const roles = await h.client(adminToken).PUT('/admin/staff/{userId}/roles', {
      params: { path: { userId: ravi } },
      body: { roles: ['finance', 'support'] },
    });
    expect(roles.data?.roles).toEqual(['finance', 'support']);

    const list = await h.client(adminToken).GET('/admin/staff');
    expect(list.data?.staff.find((s) => s.userId === ravi)).toMatchObject({
      displayName: 'Ravi',
      roles: ['finance', 'support'],
      status: 'active',
      signedInBefore: false,
    });
  });

  it('refuses duplicate staff and unknown domains', async () => {
    const adminToken = await staffToken(['admin']);
    const body = { email: 'ravi@example.in', displayName: 'Ravi', roles: ['ops' as const] };
    await h.client(adminToken).POST('/admin/staff', { body });
    expect((await h.client(adminToken).POST('/admin/staff', { body })).error?.error.code).toBe(
      'STAFF_EXISTS',
    );
    const other = await h
      .client(adminToken)
      .POST('/admin/staff', { body: { ...body, email: 'x@gmail.com' } });
    expect(other.error?.error.code).toBe('DOMAIN_NOT_ALLOWED');
  });

  it('never removes or disables the last admin', async () => {
    const adminToken = await staffToken(['admin']);
    const list = await h.client(adminToken).GET('/admin/staff');
    const me = list.data?.staff[0]?.userId as string;
    const demote = await h.client(adminToken).PUT('/admin/staff/{userId}/roles', {
      params: { path: { userId: me } },
      body: { roles: ['ops'] },
    });
    expect(demote.error?.error.code).toBe('LAST_ADMIN');
    const disable = await h.client(adminToken).POST('/admin/staff/{userId}/disable', {
      params: { path: { userId: me } },
    });
    expect(disable.error?.error.code).toBe('LAST_ADMIN');
  });

  it('answers NOT_FOUND when changing or disabling someone who is not staff', async () => {
    const { userId } = await customer();
    const adminToken = await staffToken(['admin']);

    const roles = await h.client(adminToken).PUT('/admin/staff/{userId}/roles', {
      params: { path: { userId } },
      body: { roles: ['admin'] },
    });
    const disable = await h.client(adminToken).POST('/admin/staff/{userId}/disable', {
      params: { path: { userId } },
    });

    expect(roles.error?.error.code).toBe('NOT_FOUND');
    expect(disable.error?.error.code).toBe('NOT_FOUND');
    const list = await h.client(adminToken).GET('/admin/staff');
    expect(list.data?.staff.map((s) => s.userId)).not.toContain(userId);
  });

  it('disables another staff member and ends their session', async () => {
    const adminToken = await staffToken(['admin']);
    const opsToken = await staffToken(['ops']);
    const list = await h.client(adminToken).GET('/admin/staff');
    const opsId = list.data?.staff.find((s) => s.roles.includes('ops'))?.userId as string;
    const res = await h.client(adminToken).POST('/admin/staff/{userId}/disable', {
      params: { path: { userId: opsId } },
    });
    expect(res.response.status).toBe(204);
    expect(await h.deps.sessions?.resolve(opsToken)).toBeNull();
  });

  it('lists roles and their permissions', async () => {
    const support = await staffToken(['support']);
    expect((await h.client(support).GET('/admin/roles')).response.status).toBe(403);
    const adminToken = await staffToken(['admin']);
    const roles = await h.client(adminToken).GET('/admin/roles');
    expect(roles.data?.staffRoles.find((r) => r.key === 'finance')?.permissions).toContain(
      'ledger:entry:create',
    );
    expect(roles.data?.orgRoles.map((r) => r.key)).toEqual([
      'owner',
      'member',
      'purchaser',
      'receiver',
      'custodian',
      'estimator',
      'supervisor',
      'accountant',
    ]);
  });
});

describe('ops console reads', () => {
  it('tells staff who they are and refuses customers', async () => {
    const token = await staffToken(['finance']);
    const me = await h.client(token).GET('/admin/me');
    expect(me.data).toMatchObject({ displayName: 'Staff ' + staffCounter, roles: ['finance'] });
    expect(me.data?.permissions).toContain('ledger:entry:read');
    const { token: customerToken } = await customer();
    expect((await h.client(customerToken).GET('/admin/me')).response.status).toBe(403);
  });

  it('filters the audit trail by action prefix and pages with a cursor', async () => {
    const admin = await staffToken(['admin']);
    const staffList = await h.client(admin).GET('/admin/staff');
    const target = staffList.data?.staff[0]?.userId as string;
    await h.client(admin).PUT('/admin/staff/{userId}/roles', {
      params: { path: { userId: target } },
      body: { roles: ['admin', 'support'] },
    });
    const filtered = await h.client(admin).GET('/admin/audit', {
      params: { query: { action: 'staff.roles' } },
    });
    expect(filtered.data?.entries.length).toBeGreaterThan(0);
    expect(filtered.data?.entries.every((e) => e.action.startsWith('staff.roles'))).toBe(true);
    const all = await h.client(admin).GET('/admin/audit', { params: { query: {} } });
    expect(all.data?.nextBefore).toBeNull();
    const none = await h.client(admin).GET('/admin/audit', {
      params: { query: { action: '%' } },
    });
    expect(none.data?.entries).toEqual([]);
    const support = await staffToken(['ops']);
    expect(
      (await h.client(support).GET('/admin/audit', { params: { query: {} } })).response.status,
    ).toBe(200);
  });

  it('filters the audit trail by actor and aggregate, and pages past 50 entries', async () => {
    const admin = await staffToken(['admin']);
    const base = Date.parse('2026-10-01T00:00:00.000Z');
    for (let i = 0; i < 55; i += 1) {
      await writeAudit(
        h.service.db,
        {
          actor: { type: 'staff', id: 'usr_auditor' },
          action: 'thing.checked',
          aggregate: { type: 'thing', id: 'thing_1' },
        },
        // Ten entries share each instant: the cursor's id keeps the rest of a tie for the next page.
        { now: () => new Date(base + Math.floor(i / 10) * 1000) },
      );
    }
    const query = { actorId: 'usr_auditor', aggregateType: 'thing', aggregateId: 'thing_1' };
    const first = await h.client(admin).GET('/admin/audit', { params: { query } });
    expect(first.data?.entries).toHaveLength(50);
    expect(first.data?.entries[0]).toMatchObject({ before: null, after: null, actorType: 'staff' });
    expect(first.data?.nextBefore).toMatch(/^2026-10-01T00:00:00.000Z|aud_/);

    const second = await h.client(admin).GET('/admin/audit', {
      params: { query: { ...query, before: first.data?.nextBefore as string } },
    });
    expect(second.data?.entries).toHaveLength(5);
    expect(second.data?.nextBefore).toBeNull();
    const seen = [...(first.data?.entries ?? []), ...(second.data?.entries ?? [])].map((e) => e.id);
    expect(new Set(seen).size).toBe(55);
    // A bare time, the older cursor, still pages.
    const older = await h.client(admin).GET('/admin/audit', {
      params: { query: { ...query, before: new Date(base + 1000).toISOString() } },
    });
    expect(older.data?.entries).toHaveLength(10);
    const other = await h.client(admin).GET('/admin/audit', {
      params: { query: { aggregateId: 'thing_2' } },
    });
    expect(other.data?.entries).toEqual([]);
  });

  it('searches organisations by name or id', async () => {
    const { token } = await customer();
    const org = await h.client(token).POST('/v1/orgs', {
      body: { kind: 'vendor', displayName: 'Sharma Interiors' },
    });
    const ops = await staffToken(['ops']);
    const byName = await h.client(ops).GET('/admin/orgs', { params: { query: { q: 'sharma' } } });
    expect(byName.data?.orgs.map((o) => o.displayName)).toEqual(['Sharma Interiors']);
    const byId = await h.client(ops).GET('/admin/orgs', {
      params: { query: { q: org.data?.id as string } },
    });
    expect(byId.data?.orgs).toHaveLength(1);
    const finance = await staffToken(['finance']);
    const denied = await h.client(finance).GET('/admin/orgs', { params: { query: { q: 'sh' } } });
    expect(denied.response.status).toBe(403);
  });
});
