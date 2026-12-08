import { newId } from '@platform/kernel';
import {
  auditLog,
  consents,
  identities,
  memberships,
  organisations,
  otpChallenges,
  outboxEvents,
  users,
} from '../src/db/schema';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';

const PHONE = '+919900000000';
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

async function requestOtp(value = PHONE, kind: 'phone' | 'email' = 'phone') {
  return h.client().POST('/v1/auth/otp/request', { body: { kind, value } });
}

async function login(value = PHONE, kind: 'phone' | 'email' = 'phone') {
  const { data } = await requestOtp(value, kind);
  const code = h.sender.last()?.code as string;
  const verified = await h.client().POST('/v1/auth/otp/verify', {
    body: { challengeId: data?.challengeId as string, code, adultDeclared: true },
  });
  return verified;
}

describe('OTP login', () => {
  it('creates a user on first login and returns a session token', async () => {
    const { data: challenge, response } = await requestOtp('99000 00000');
    expect(response.status).toBe(200);
    expect(challenge?.challengeId).toMatch(/^otp_/);
    expect(h.sender.last()).toMatchObject({ kind: 'phone', to: PHONE, purpose: 'login' });

    const { data, response: verify } = await h.client().POST('/v1/auth/otp/verify', {
      body: {
        challengeId: challenge?.challengeId as string,
        code: h.sender.last()?.code as string,
        adultDeclared: true,
      },
    });
    expect(verify.status).toBe(200);
    expect(data?.sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(data?.user.id).toMatch(/^usr_/);
    expect(data?.organisations).toEqual([]);

    const me = await h.client(data?.sessionToken).GET('/v1/me');
    expect(me.response.status).toBe(200);
    expect(me.data?.user.id).toBe(data?.user.id);
    expect(me.data?.identities).toEqual([
      expect.objectContaining({
        kind: 'phone',
        masked: '+91••••••0000',
        verified: true,
        primary: true,
      }),
    ]);
  });

  it('records consent, audit rows and events, and never stores the number or code in clear', async () => {
    const { data } = await login();
    const userId = data?.user.id as string;

    const types = (await h.service.db.select().from(outboxEvents)).map((e) => e.type).sort();
    expect(types).toEqual(['identity.session.created.v1', 'identity.user.created.v1']);
    const purposes = (await h.service.db.select().from(consents).where(eq(consents.userId, userId)))
      .map((c) => c.purpose)
      .sort();
    expect(purposes).toEqual(['account', 'transactional']);
    const actions = (await h.service.db.select().from(auditLog)).map((a) => a.action).sort();
    expect(actions).toEqual(['session.created', 'user.created']);

    const [identity] = await h.service.db.select().from(identities);
    expect(identity?.valueEnc).not.toContain('9900000000');
    const [challenge] = await h.service.db.select().from(otpChallenges);
    expect(JSON.stringify(challenge)).not.toContain(h.sender.last()?.code as string);
  });

  it('logs an existing user back in without creating another', async () => {
    const first = await login();
    h.clock.advance(60_000);
    const second = await login();
    expect(second.data?.user.id).toBe(first.data?.user.id);
    expect(await h.service.db.select().from(users)).toHaveLength(1);
  });

  it('supports email', async () => {
    const { data } = await login('  Priya@Example.IN ', 'email');
    expect(h.sender.last()).toMatchObject({ kind: 'email', to: 'priya@example.in' });
    const me = await h.client(data?.sessionToken).GET('/v1/me');
    expect(me.data?.identities[0]).toMatchObject({ kind: 'email', masked: 'p•••@example.in' });
  });

  it('rejects an invalid contact with CONTACT_INVALID', async () => {
    const { error, response } = await requestOtp('12345');
    expect(response.status).toBe(400);
    expect(error?.error.code).toBe('CONTACT_INVALID');
  });
});

describe('adults only (DPDP Rules 2025 r.10, dpdp-loose-ends.md A1)', () => {
  const verify = (challengeId: string, code: string, adultDeclared?: boolean) =>
    h.client().POST('/v1/auth/otp/verify', {
      body: { challengeId, code, ...(adultDeclared === undefined ? {} : { adultDeclared }) },
    });

  it('refuses to create an account without the declaration, and the code stays good', async () => {
    const { data } = await requestOtp();
    const challengeId = data?.challengeId as string;
    const code = h.sender.last()?.code as string;

    for (const declared of [undefined, false]) {
      const refused = await verify(challengeId, code, declared);
      expect(refused.response.status).toBe(422);
      expect(refused.error?.error.code).toBe('ADULT_DECLARATION_REQUIRED');
      expect(refused.error?.error.message).toContain('for adults');
    }
    // Nothing was written: no person, no consent, no event, and the code was not spent.
    expect(await h.service.db.select().from(users)).toEqual([]);
    expect(await h.service.db.select().from(consents)).toEqual([]);
    expect(await h.service.db.select().from(outboxEvents)).toEqual([]);
    const [challenge] = await h.service.db.select().from(otpChallenges);
    expect(challenge).toMatchObject({ consumedAt: null, attempts: 0 });

    const made = await verify(challengeId, code, true);
    expect(made.response.status).toBe(200);
    const rows = await h.service.db
      .select()
      .from(consents)
      .where(eq(consents.userId, made.data?.user.id as string));
    const byPurpose = Object.fromEntries(rows.map((r) => [r.purpose, r.adultDeclaredAt]));
    // The account consent keeps the declaration; the transactional one does not repeat it.
    expect(byPurpose.account).toEqual(h.clock.now());
    expect(byPurpose.transactional).toBeNull();
  });

  it('does not ask again of a person who already has an account', async () => {
    const first = await login();
    h.clock.advance(61_000);
    const { data } = await requestOtp();
    const again = await verify(data?.challengeId as string, h.sender.last()?.code as string);
    expect(again.response.status).toBe(200);
    expect(again.data?.user.id).toBe(first.data?.user.id);
  });

  it('still counts a wrong code first, whatever the declaration', async () => {
    const { data } = await requestOtp();
    const good = h.sender.last()?.code as string;
    const wrong = good === '000000' ? '111111' : '000000';
    const res = await verify(data?.challengeId as string, wrong);
    expect(res.error?.error.code).toBe('OTP_INVALID');
  });
});

describe('OTP verification failures', () => {
  it('counts wrong codes and locks the challenge after five', async () => {
    const { data } = await requestOtp();
    const challengeId = data?.challengeId as string;
    const good = h.sender.last()?.code as string;
    const wrong = good === '000000' ? '111111' : '000000';

    const first = await h
      .client()
      .POST('/v1/auth/otp/verify', { body: { challengeId, code: wrong } });
    expect(first.response.status).toBe(400);
    expect(first.error?.error).toMatchObject({ code: 'OTP_INVALID', details: { attemptsLeft: 4 } });

    for (let i = 0; i < 3; i += 1) {
      await h.client().POST('/v1/auth/otp/verify', { body: { challengeId, code: wrong } });
    }
    const fifth = await h
      .client()
      .POST('/v1/auth/otp/verify', { body: { challengeId, code: wrong } });
    expect(fifth.response.status).toBe(423);
    expect(fifth.error?.error.code).toBe('OTP_LOCKED');

    const afterLock = await h
      .client()
      .POST('/v1/auth/otp/verify', { body: { challengeId, code: good } });
    expect(afterLock.response.status).toBe(423);
  });

  it('expires challenges after five minutes', async () => {
    const { data } = await requestOtp();
    h.clock.advance(5 * 60_000 + 1);
    const res = await h.client().POST('/v1/auth/otp/verify', {
      body: {
        challengeId: data?.challengeId as string,
        code: h.sender.last()?.code as string,
        adultDeclared: true,
      },
    });
    expect(res.error?.error.code).toBe('OTP_EXPIRED');
  });

  it('does not accept a challenge twice', async () => {
    const { data } = await requestOtp();
    const body = {
      challengeId: data?.challengeId as string,
      code: h.sender.last()?.code as string,
      adultDeclared: true,
    };
    expect((await h.client().POST('/v1/auth/otp/verify', { body })).response.status).toBe(200);
    const again = await h.client().POST('/v1/auth/otp/verify', { body });
    expect(again.error?.error.code).toBe('OTP_INVALID');
  });

  it('refuses suspended users', async () => {
    const { data } = await login();
    await h.service.db
      .update(users)
      .set({ status: 'suspended' })
      .where(eq(users.id, data?.user.id as string));
    h.clock.advance(61_000);
    expect((await h.client(data?.sessionToken).GET('/v1/me')).response.status).toBe(401);
    const again = await login();
    expect(again.error?.error.code).toBe('ACCOUNT_SUSPENDED');
  });
});

describe('OTP request limits', () => {
  it('enforces a resend cooldown', async () => {
    await requestOtp();
    const again = await requestOtp();
    expect(again.response.status).toBe(429);
    expect(again.error?.error).toMatchObject({
      code: 'OTP_RATE_LIMITED',
      details: { retryAfterSeconds: 30 },
    });
  });

  it('gives one code when several requests for a contact arrive at once', async () => {
    const answers = await Promise.all(Array.from({ length: 6 }, () => requestOtp()));
    const statuses = answers.map((a) => a.response.status).sort();
    expect(statuses).toEqual([200, 429, 429, 429, 429, 429]);
    // One challenge, so one code's five attempts, not six codes' thirty.
    const rows = await h.service.db.select().from(otpChallenges);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.consumedAt).toBeNull();
  });

  it('allows five codes per identity in fifteen minutes', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      statuses.push((await requestOtp()).response.status);
      h.clock.advance(31_000);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it('answers OTP_DELIVERY_FAILED (503) and voids the challenge when sending fails', async () => {
    h.sender.failNext();
    const { error, response } = await requestOtp();
    expect(response.status).toBe(503);
    expect(error?.error.code).toBe('OTP_DELIVERY_FAILED');
    const [challenge] = await h.service.db.select().from(otpChallenges);
    expect(challenge?.consumedAt).not.toBeNull();
  });
});

describe('sessions', () => {
  it('logs out and rejects the token immediately', async () => {
    const { data } = await login();
    const token = data?.sessionToken as string;
    expect((await h.client(token).GET('/v1/me')).response.status).toBe(200);
    expect((await h.client(token).POST('/v1/auth/logout')).response.status).toBe(204);
    expect((await h.client(token).GET('/v1/me')).response.status).toBe(401);
  });

  it('signs in a client that sends no User-Agent and lists its session without one', async () => {
    const noAgent = { 'user-agent': '', 'content-type': 'application/json' };
    const requested = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/otp/request',
      headers: noAgent,
      payload: { kind: 'phone', value: PHONE },
    });
    const { challengeId } = requested.json<{ challengeId: string }>();

    const verified = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/otp/verify',
      headers: noAgent,
      payload: { challengeId, code: h.sender.last()?.code as string, adultDeclared: true },
    });

    expect(verified.statusCode).toBe(200);
    const token = verified.json<{ sessionToken: string }>().sessionToken;
    const list = await h.client(token).GET('/v1/me/sessions');
    expect(list.data?.sessions).toEqual([
      expect.objectContaining({ current: true, userAgent: null }),
    ]);
  });

  it('lists sessions and revokes another one of mine, but not someone else’s', async () => {
    const phone = await login();
    h.clock.advance(60_000);
    const second = await login();
    const token = second.data?.sessionToken as string;

    const list = await h.client(token).GET('/v1/me/sessions');
    expect(list.data?.sessions).toHaveLength(2);
    const other = list.data?.sessions.find((s) => !s.current);

    const revoke = await h.client(token).DELETE('/v1/me/sessions/{sessionId}', {
      params: { path: { sessionId: other?.id as string } },
    });
    expect(revoke.response.status).toBe(204);
    expect((await h.client(phone.data?.sessionToken).GET('/v1/me')).response.status).toBe(401);

    h.clock.advance(60_000);
    const stranger = await login('+919811111111');
    const notMine = await h
      .client(stranger.data?.sessionToken)
      .DELETE('/v1/me/sessions/{sessionId}', {
        params: { path: { sessionId: list.data?.sessions.find((s) => s.current)?.id as string } },
      });
    expect(notMine.response.status).toBe(404);
  });

  it('expires idle sessions after 30 days and slides on use', async () => {
    const { data } = await login();
    const token = data?.sessionToken as string;
    h.clock.advance(20 * 86_400_000);
    expect((await h.client(token).GET('/v1/me')).response.status).toBe(200);
    h.clock.advance(20 * 86_400_000);
    expect((await h.client(token).GET('/v1/me')).response.status).toBe(200);
    h.clock.advance(31 * 86_400_000);
    expect((await h.client(token).GET('/v1/me')).response.status).toBe(401);
  });

  it('ends every session at 180 days even when used regularly', async () => {
    const { data } = await login();
    const token = data?.sessionToken as string;
    const statuses: number[] = [];
    for (let i = 0; i < 9; i += 1) {
      h.clock.advance(20 * 86_400_000);
      statuses.push((await h.client(token).GET('/v1/me')).response.status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 401]);
  });
});

describe('organisation context', () => {
  async function addOrg(userId: string, role: 'owner' | 'member') {
    const orgId = newId('org');
    const now = h.clock.now();
    await h.service.db.insert(organisations).values({
      id: orgId,
      kind: 'vendor',
      displayName: `Org ${orgId.slice(-4)}`,
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    });
    await h.service.db.insert(memberships).values({
      id: newId('mem'),
      orgId,
      userId,
      role,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });
    return orgId;
  }

  it('selects the only organisation at login and switches only to my organisations', async () => {
    const first = await login();
    const userId = first.data?.user.id as string;
    const orgA = await addOrg(userId, 'owner');

    h.clock.advance(60_000);
    const { data } = await login();
    expect(data?.activeOrgId).toBe(orgA);
    const token = data?.sessionToken as string;

    const principal = await h.deps.sessions?.resolve(token);
    expect(principal).toMatchObject({ kind: 'user', activeOrg: { id: orgA, role: 'owner' } });
    expect(principal?.permissions).toContain('org:manage');

    const orgB = await addOrg(userId, 'member');
    const switched = await h.client(token).POST('/v1/me/active-org', { body: { orgId: orgB } });
    expect(switched.data).toEqual({ activeOrgId: orgB });
    const afterSwitch = await h.deps.sessions?.resolve(token);
    expect(afterSwitch?.permissions).not.toContain('org:manage');

    const foreign = await h
      .client(token)
      .POST('/v1/me/active-org', { body: { orgId: newId('org') } });
    expect(foreign.response.status).toBe(403);
    expect(foreign.error?.error.code).toBe('MEMBERSHIP_REQUIRED');
  });
});
