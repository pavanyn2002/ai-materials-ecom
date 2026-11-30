// Staff scoped to cities (docs/design/cities.md C7): an admin names the cities a staff member works
// in, the change is audited and reaches the person's principal at their next request, and an empty
// list is every city again. Only `roles:assign` changes it; slugs are checked for their form.
import { auditLog } from '@platform/db-kit';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { StaffRole } from '../src/roles';
import { provisionStaff } from '../src/staff/service';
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

/** The session service the harness builds (always set there). */
const sessions = () => h.deps.sessions!;

let counter = 0;
/** A staff member signed in through the IdP, as Ops signs them in. */
async function signedIn(roles: StaffRole[]) {
  counter += 1;
  const email = `city${counter}@example.in`;
  const { userId } = await provisionStaff(
    h.service.db,
    h.deps.crypto,
    { email, displayName: `City staff ${counter}`, roles },
    h.clock,
  );
  return { userId, token: await signIn(email) };
}

/** An existing staff member's first sign-in through the IdP; their session token. */
async function signIn(email: string): Promise<string> {
  counter += 1;
  const start = await h.app.inject({
    method: 'GET',
    url: `/v1/auth/staff/start?returnTo=${encodeURIComponent(`${OPS_URL}/auth/callback`)}`,
  });
  const callback = new URL(
    h.idp.authorize(start.headers.location as string, {
      sub: `city-sub-${counter}`,
      email,
      amr: ['mfa'],
    }),
  );
  const back = await h.app.inject({ method: 'GET', url: `${callback.pathname}${callback.search}` });
  const code = new URL(back.headers.location as string).searchParams.get('code') as string;
  const { data } = await h.client().POST('/v1/auth/staff/exchange', { body: { code } });
  return data?.sessionToken as string;
}

const setCities = (token: string, userId: string, cities: string[]) =>
  h.client(token).PUT('/admin/staff/{userId}/cities', {
    params: { path: { userId } },
    body: { cities },
  });
const everyCity = (token: string, userId: string) =>
  h.client(token).PUT('/admin/staff/{userId}/cities', {
    params: { path: { userId } },
    body: { allCities: true },
  });
const setRoles = (token: string, userId: string, roles: StaffRole[]) =>
  h.client(token).PUT('/admin/staff/{userId}/roles', {
    params: { path: { userId } },
    body: { roles },
  });
const disable = (token: string, userId: string) =>
  h.client(token).POST('/admin/staff/{userId}/disable', { params: { path: { userId } } });
/** A person's roles as the staff list shows them. */
const rolesOf = async (token: string, userId: string) =>
  (await h.client(token).GET('/admin/staff')).data?.staff.find((s) => s.userId === userId)?.roles;
const audits = async (action: string) =>
  h.service.db.select().from(auditLog).where(eq(auditLog.action, action));

describe('staff city scopes', () => {
  it('narrows at once; widening to every city takes a second admin', async () => {
    const admin = await signedIn(['admin']);
    const second = await signedIn(['admin']);
    const ops = await signedIn(['ops']);
    // No scope: the principal carries no cities, which means every city.
    const before = await sessions().resolve(ops.token);
    expect(before).toMatchObject({ kind: 'staff' });
    expect(before).not.toHaveProperty('cities');

    const saved = await setCities(admin.token, ops.userId, ['hyderabad', 'chennai', 'hyderabad']);
    expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);
    expect(saved.data).toEqual({
      userId: ops.userId,
      allCities: false,
      cities: ['chennai', 'hyderabad'],
      pending: false,
    });
    // The person's next request sees the scope (their cached principal was dropped).
    expect(await sessions().resolve(ops.token)).toMatchObject({
      kind: 'staff',
      cities: ['chennai', 'hyderabad'],
    });
    const list = await h.client(admin.token).GET('/admin/staff');
    expect(list.data?.staff.find((s) => s.userId === ops.userId)).toMatchObject({
      cities: ['chennai', 'hyderabad'],
      allCities: false,
      widening: null,
    });
    expect(list.data?.staff.find((s) => s.userId === admin.userId)).toMatchObject({
      cities: [],
      allCities: true,
    });
    const [changed] = await audits('staff.cities.changed');
    expect(changed).toMatchObject({
      aggregateId: ops.userId,
      before: { allCities: true },
      after: { cities: ['chennai', 'hyderabad'] },
    });

    // An empty list is not "every city": refused, the scope stays.
    expect((await setCities(admin.token, ops.userId, [])).response.status).toBe(400);

    // Every city: asked by one admin, still scoped; the asker cannot approve it.
    const asked = await everyCity(admin.token, ops.userId);
    expect(asked.data).toMatchObject({ allCities: false, pending: true });
    expect(await sessions().resolve(ops.token)).toMatchObject({ cities: ['chennai', 'hyderabad'] });
    const own = await everyCity(admin.token, ops.userId);
    expect(own.error?.error.code).toBe('OWN_REQUEST');
    const listed = await h.client(admin.token).GET('/admin/staff');
    expect(listed.data?.staff.find((s) => s.userId === ops.userId)?.widening).toBe(admin.userId);
    // A second admin approves: every city.
    const approved = await everyCity(second.token, ops.userId);
    expect(approved.data).toMatchObject({ allCities: true, cities: [], pending: false });
    expect(await sessions().resolve(ops.token)).not.toHaveProperty('cities');
    expect(await audits('staff.cities.widening_requested')).toHaveLength(1);
    expect(await audits('staff.cities.widened')).toEqual([
      expect.objectContaining({
        actorId: second.userId,
        after: expect.objectContaining({ requestedBy: admin.userId }),
      }),
    ]);
  });

  it('never lets a person change their own cities, or give more than they have', async () => {
    const admin = await signedIn(['admin']);
    // A second admin who works in every city, so that `scoped` may be narrowed (H2).
    await signedIn(['admin']);
    const scoped = await signedIn(['admin']);
    const ops = await signedIn(['ops']);
    // Nobody changes their own scope, narrowing or widening.
    expect((await setCities(admin.token, admin.userId, ['hyderabad'])).error?.error.code).toBe(
      'OWN_SCOPE',
    );
    expect((await setCities(admin.token, scoped.userId, ['hyderabad'])).response.status).toBe(200);
    expect((await everyCity(scoped.token, scoped.userId)).error?.error.code).toBe('OWN_SCOPE');
    expect((await setCities(admin.token, ops.userId, ['hyderabad'])).response.status).toBe(200);
    // A Hyderabad admin gives Hyderabad, not Chennai, and never every city.
    expect((await setCities(scoped.token, ops.userId, ['chennai'])).error?.error.code).toBe(
      'SCOPE_WIDER',
    );
    expect(
      (await setCities(scoped.token, ops.userId, ['hyderabad', 'chennai'])).error?.error.code,
    ).toBe('SCOPE_WIDER');
    expect((await everyCity(scoped.token, ops.userId)).error?.error.code).toBe('SCOPE_WIDER');
    expect((await setCities(scoped.token, ops.userId, ['hyderabad'])).response.status).toBe(200);
    expect(await sessions().resolve(ops.token)).toMatchObject({ cities: ['hyderabad'] });
  });

  it('lets only roles:assign change a scope, with slugs of the registry form', async () => {
    const admin = await signedIn(['admin']);
    const ops = await signedIn(['ops']);
    // An Ops member cannot widen or narrow anyone's cities.
    expect((await setCities(ops.token, admin.userId, ['hyderabad'])).response.status).toBe(403);
    for (const bad of ['Hyderabad', 'hyd erabad', 'x', '../bengaluru']) {
      const refused = await setCities(admin.token, ops.userId, [bad]);
      expect(refused.response.status, bad).toBe(400);
    }
    const tooMany = Array.from({ length: 51 }, (_, i) => `city-${'a'.repeat((i % 20) + 1)}x`);
    expect((await setCities(admin.token, ops.userId, tooMany)).response.status).toBe(400);
    const nobody = await setCities(admin.token, 'usr_01M4T00000000000000NOBODY', ['hyderabad']);
    expect(nobody.response.status).toBe(404);
    expect(await sessions().resolve(ops.token)).not.toHaveProperty('cities');
  });
  it('gives the people a scoped admin provisions that admin’s cities, never every city (I9)', async () => {
    const admin = await signedIn(['admin']);
    await signedIn(['admin']);
    const scoped = await signedIn(['admin']);
    expect((await setCities(admin.token, scoped.userId, ['hyderabad'])).response.status).toBe(200);

    counter += 1;
    const email = `city${counter}@example.in`;
    const created = await h.client(scoped.token).POST('/admin/staff', {
      body: { email, displayName: 'Hyderabad Ops', roles: ['ops'] },
    });
    expect(created.response.status, JSON.stringify(created.error)).toBe(201);
    const userId = created.data!.userId;
    expect(await sessions().resolve(await signIn(email))).toMatchObject({
      kind: 'staff',
      userId,
      cities: ['hyderabad'],
    });
    const [granted] = (await audits('staff.cities.changed')).filter(
      (a) => a.aggregateId === userId,
    );
    expect(granted).toMatchObject({ actorId: scoped.userId, after: { cities: ['hyderabad'] } });

    // An admin who works in every city provisions people who do too, as before.
    counter += 1;
    const everywhere = `city${counter}@example.in`;
    await h.client(admin.token).POST('/admin/staff', {
      body: { email: everywhere, displayName: 'Ops everywhere', roles: ['ops'] },
    });
    expect(await sessions().resolve(await signIn(everywhere))).not.toHaveProperty('cities');
  });

  it('lets a scoped admin change only people within their cities, and keeps two unscoped admins', async () => {
    const admin = await signedIn(['admin']);
    const second = await signedIn(['admin']);
    const third = await signedIn(['admin']);
    const ops = await signedIn(['ops']);
    const chennai = await signedIn(['ops']);
    // Three unscoped admins: one may be narrowed; then the last two may not (H2).
    expect((await setCities(admin.token, third.userId, ['hyderabad'])).response.status).toBe(200);
    const last = await setCities(admin.token, second.userId, ['hyderabad']);
    expect(last.response.status).toBe(409);
    expect(last.error?.error.code).toBe('LAST_UNSCOPED_ADMIN');
    expect(await sessions().resolve(second.token)).not.toHaveProperty('cities');

    // The Hyderabad admin cannot narrow anyone who works in every city, admins included...
    expect((await setCities(third.token, ops.userId, ['hyderabad'])).error?.error.code).toBe(
      'SCOPE_WIDER',
    );
    expect((await setCities(third.token, admin.userId, ['hyderabad'])).error?.error.code).toBe(
      'SCOPE_WIDER',
    );
    expect(await sessions().resolve(admin.token)).not.toHaveProperty('cities');
    // ...nor anyone working in a city outside theirs...
    expect((await setCities(admin.token, chennai.userId, ['chennai'])).response.status).toBe(200);
    expect((await setCities(third.token, chennai.userId, ['hyderabad'])).error?.error.code).toBe(
      'SCOPE_WIDER',
    );
    expect(await sessions().resolve(chennai.token)).toMatchObject({ cities: ['chennai'] });
    // ...but changes someone who works in Hyderabad alone.
    expect((await setCities(admin.token, ops.userId, ['hyderabad'])).response.status).toBe(200);
    expect((await setCities(third.token, ops.userId, ['hyderabad'])).response.status).toBe(200);
  });

  it('lets a scoped admin change roles of, and disable, only people within their cities (I9)', async () => {
    const admin = await signedIn(['admin']);
    await signedIn(['admin']);
    const bengaluru = await signedIn(['admin']);
    const everywhere = await signedIn(['ops']);
    const local = await signedIn(['ops']);
    const chennai = await signedIn(['ops']);
    expect((await setCities(admin.token, bengaluru.userId, ['bengaluru'])).response.status).toBe(
      200,
    );
    expect((await setCities(admin.token, local.userId, ['bengaluru'])).response.status).toBe(200);
    expect((await setCities(admin.token, chennai.userId, ['chennai'])).response.status).toBe(200);

    // An admin who works in every city is wider than the Bengaluru admin: not disabled...
    const disabled = await disable(bengaluru.token, admin.userId);
    expect(disabled.response.status).toBe(403);
    expect(disabled.error?.error.code).toBe('SCOPE_WIDER');
    expect(await sessions().resolve(admin.token)).toMatchObject({ kind: 'staff' });
    // ...nor demoted...
    expect((await setRoles(bengaluru.token, admin.userId, ['ops'])).error?.error.code).toBe(
      'SCOPE_WIDER',
    );
    expect(await rolesOf(admin.token, admin.userId)).toEqual(['admin']);
    // ...and nobody who works in every city is made an admin by them.
    expect((await setRoles(bengaluru.token, everywhere.userId, ['admin'])).error?.error.code).toBe(
      'SCOPE_WIDER',
    );
    expect(await rolesOf(admin.token, everywhere.userId)).toEqual(['ops']);
    // Someone in another city is outside their scope too.
    expect((await setRoles(bengaluru.token, chennai.userId, ['support'])).error?.error.code).toBe(
      'SCOPE_WIDER',
    );
    expect((await disable(bengaluru.token, chennai.userId)).error?.error.code).toBe('SCOPE_WIDER');

    // A person who works in Bengaluru alone is theirs: roles changed, then disabled.
    const changed = await setRoles(bengaluru.token, local.userId, ['ops', 'support']);
    expect(changed.response.status, JSON.stringify(changed.error)).toBe(200);
    expect(changed.data?.roles).toEqual(['ops', 'support']);
    expect((await disable(bengaluru.token, local.userId)).response.status).toBe(204);
    expect(await sessions().resolve(local.token)).toBeNull();
    // Their own cities are within their own: they may change their own roles.
    expect(
      (await setRoles(bengaluru.token, bengaluru.userId, ['admin', 'support'])).response.status,
    ).toBe(200);
  });

  it('keeps two unscoped admins when demoting or disabling, whoever asks (H2)', async () => {
    const admin = await signedIn(['admin']);
    const second = await signedIn(['admin']);
    // Of two unscoped admins, neither is demoted nor disabled.
    const demoted = await setRoles(admin.token, second.userId, ['ops']);
    expect(demoted.response.status).toBe(409);
    expect(demoted.error?.error.code).toBe('LAST_UNSCOPED_ADMIN');
    const disabled = await disable(admin.token, second.userId);
    expect(disabled.response.status).toBe(409);
    expect(disabled.error?.error.code).toBe('LAST_UNSCOPED_ADMIN');
    expect(await sessions().resolve(second.token)).toMatchObject({ kind: 'staff' });
    expect(await rolesOf(admin.token, second.userId)).toEqual(['admin']);
    // Keeping the admin role is no demotion.
    expect((await setRoles(admin.token, second.userId, ['admin', 'support'])).response.status).toBe(
      200,
    );

    // A third unscoped admin lets one go; then the last two stay.
    const third = await signedIn(['admin']);
    expect((await disable(admin.token, second.userId)).response.status).toBe(204);
    // A scoped admin is no unscoped one: three active admins, still only two unscoped.
    const scoped = await signedIn(['admin']);
    expect((await setCities(admin.token, scoped.userId, ['bengaluru'])).response.status).toBe(200);
    expect((await setRoles(admin.token, third.userId, ['ops'])).error?.error.code).toBe(
      'LAST_UNSCOPED_ADMIN',
    );
    expect((await disable(third.token, admin.userId)).error?.error.code).toBe(
      'LAST_UNSCOPED_ADMIN',
    );
    // The scoped admin may be demoted.
    expect((await setRoles(admin.token, scoped.userId, ['ops'])).response.status).toBe(200);
  });
});
