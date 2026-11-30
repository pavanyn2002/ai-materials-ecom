import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { staff } from '../src/db/schema';
import { provisionStaff } from '../src/staff/service';
import { createStaffSso } from '../src/staff/sso';
import type { IdpUser } from './fake-idp';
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

const admin: IdpUser = {
  sub: 'idp-sub-1',
  email: 'Asha@Example.in',
  name: 'Asha',
  amr: ['pwd', 'mfa'],
};

/** Runs the browser part of sign-in and returns where Identity sends the browser back to. */
async function signInAtIdp(user: IdpUser, returnTo = `${OPS_URL}/auth/callback`) {
  const start = await h.app.inject({
    method: 'GET',
    url: `/v1/auth/staff/start?returnTo=${encodeURIComponent(returnTo)}`,
  });
  expect(start.statusCode).toBe(302);
  const callback = new URL(h.idp.authorize(start.headers.location as string, user));
  const back = await h.app.inject({ method: 'GET', url: `${callback.pathname}${callback.search}` });
  expect(back.statusCode).toBe(302);
  return {
    back: new URL(back.headers.location as string),
    callbackPath: `${callback.pathname}${callback.search}`,
  };
}

async function exchange(code: string) {
  return h.client().POST('/v1/auth/staff/exchange', { body: { code } });
}

describe('staff sign-in', () => {
  it('signs in a provisioned staff member, binds their IdP subject and grants role permissions', async () => {
    await provisionStaff(
      h.service.db,
      h.deps.crypto,
      { email: 'asha@example.in', displayName: 'Asha', roles: ['admin'] },
      h.clock,
    );

    const { back } = await signInAtIdp(admin);
    expect(`${back.origin}${back.pathname}`).toBe(`${OPS_URL}/auth/callback`);
    const code = back.searchParams.get('code') as string;
    const { data, response } = await exchange(code);
    expect(response.status).toBe(200);
    expect(data?.staff).toMatchObject({ displayName: 'Asha', roles: ['admin'] });

    const principal = await h.deps.sessions?.resolve(data?.sessionToken as string);
    expect(principal).toMatchObject({ kind: 'staff', roles: ['admin'] });
    expect(principal?.permissions).toEqual(
      expect.arrayContaining(['staff:manage', 'ledger:entry:create']),
    );

    const [row] = await h.service.db.select().from(staff);
    expect(row).toMatchObject({ oidcSubject: 'idp-sub-1', oidcIssuer: 'https://idp.test' });
    expect(row?.mfaVerifiedAt).not.toBeNull();
  });

  it('turns away people who were not provisioned', async () => {
    const { back } = await signInAtIdp({ ...admin, email: 'stranger@example.in' });
    expect(back.searchParams.get('error')).toBe('not_provisioned');
    expect(back.searchParams.get('code')).toBeNull();
  });

  it('requires multi-factor authentication when configured', async () => {
    await provisionStaff(
      h.service.db,
      h.deps.crypto,
      { email: 'asha@example.in', displayName: 'Asha', roles: ['ops'] },
      h.clock,
    );
    const { back } = await signInAtIdp({ ...admin, amr: ['pwd'] });
    expect(back.searchParams.get('error')).toBe('mfa_required');
  });

  it('rejects unverified emails and other email domains', async () => {
    await provisionStaff(
      h.service.db,
      h.deps.crypto,
      { email: 'asha@example.in', displayName: 'Asha', roles: ['ops'] },
      h.clock,
    );
    expect(
      (await signInAtIdp({ ...admin, emailVerified: false })).back.searchParams.get('error'),
    ).toBe('email_unverified');
    expect(
      (await signInAtIdp({ ...admin, email: 'asha@gmail.com' })).back.searchParams.get('error'),
    ).toBe('domain_not_allowed');
  });

  it('refuses a different IdP subject once an email is bound', async () => {
    await provisionStaff(
      h.service.db,
      h.deps.crypto,
      { email: 'asha@example.in', displayName: 'Asha', roles: ['ops'] },
      h.clock,
    );
    await signInAtIdp(admin);
    const { back } = await signInAtIdp({ ...admin, sub: 'someone-else' });
    expect(back.searchParams.get('error')).toBe('subject_mismatch');
  });

  it('only redirects to allow-listed return URLs', async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: `/v1/auth/staff/start?returnTo=${encodeURIComponent('https://evil.example/steal')}`,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('RETURN_URL_NOT_ALLOWED');
  });

  // R1-52: on a shared desk, the next person must not ride the last one's IdP session silently.
  it('asks the IdP to show its account chooser on every sign-in', async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: `/v1/auth/staff/start?returnTo=${encodeURIComponent(`${OPS_URL}/auth/callback`)}`,
    });
    expect(res.statusCode).toBe(302);
    expect(new URL(res.headers.location as string).searchParams.get('prompt')).toBe(
      'select_account',
    );
  });

  it('asks for no prompt when the account chooser is off (the local mock IdP)', async () => {
    const { db, crypto, clock, sessions, staffSso } = h.deps;
    const local = createStaffSso({
      db,
      crypto,
      clock,
      sessions: sessions!,
      config: { ...staffSso!, accountChooser: false },
    });
    const url = new URL(await local.start(`${OPS_URL}/auth/callback`));
    expect(url.searchParams.has('prompt')).toBe(false);
  });

  it('uses each state once and each hand-off code once, within a minute', async () => {
    await provisionStaff(
      h.service.db,
      h.deps.crypto,
      { email: 'asha@example.in', displayName: 'Asha', roles: ['ops'] },
      h.clock,
    );
    const { back, callbackPath } = await signInAtIdp(admin);
    const replay = await h.app.inject({ method: 'GET', url: callbackPath });
    expect(replay.statusCode).toBe(400);
    expect(replay.json().error.code).toBe('SSO_STATE_INVALID');

    const code = back.searchParams.get('code') as string;
    expect((await exchange(code)).response.status).toBe(200);
    expect((await exchange(code)).error?.error.code).toBe('HANDOFF_INVALID');

    const late = await signInAtIdp(admin);
    h.clock.advance(61_000);
    expect((await exchange(late.back.searchParams.get('code') as string)).error?.error.code).toBe(
      'HANDOFF_INVALID',
    );
  });

  it('ends staff sessions after 12 idle hours and after 24 hours regardless', async () => {
    await provisionStaff(
      h.service.db,
      h.deps.crypto,
      { email: 'asha@example.in', displayName: 'Asha', roles: ['ops'] },
      h.clock,
    );
    const idle = (
      await exchange((await signInAtIdp(admin)).back.searchParams.get('code') as string)
    ).data?.sessionToken as string;
    h.clock.advance(13 * 3_600_000);
    expect(await h.deps.sessions?.resolve(idle)).toBeNull();

    const busy = (
      await exchange((await signInAtIdp(admin)).back.searchParams.get('code') as string)
    ).data?.sessionToken as string;
    const seen: boolean[] = [];
    for (let i = 0; i < 5; i += 1) {
      h.clock.advance(5 * 3_600_000);
      seen.push((await h.deps.sessions?.resolve(busy)) !== null);
    }
    expect(seen).toEqual([true, true, true, true, false]);
  });

  it('refuses disabled staff, including their existing sessions', async () => {
    await provisionStaff(
      h.service.db,
      h.deps.crypto,
      { email: 'asha@example.in', displayName: 'Asha', roles: ['ops'] },
      h.clock,
    );
    const token = (
      await exchange((await signInAtIdp(admin)).back.searchParams.get('code') as string)
    ).data?.sessionToken as string;
    await h.service.db.update(staff).set({ status: 'disabled' });
    h.clock.advance(61_000);
    expect(await h.deps.sessions?.resolve(token)).toBeNull();
    expect((await signInAtIdp(admin)).back.searchParams.get('error')).toBe('not_provisioned');
    const [row] = await h.service.db.select().from(staff).where(eq(staff.oidcSubject, 'idp-sub-1'));
    expect(row?.status).toBe('disabled');
  });
});
