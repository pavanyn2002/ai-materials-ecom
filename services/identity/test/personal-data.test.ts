// Identity's part in data rights (src/personal-data.ts, data-rights.md §4.2, §8): the export holds
// the person's rows and nobody else's, the blockers name open business, erasure deletes, detaches
// and holds what §6 says and leaves a second person untouched, a second erasure changes nothing,
// and only services with the right permission reach the routes. The generated client does not
// have these routes yet, so they are called with app.inject.
import {
  logsUntil,
  type ErasureBlocker,
  type ErasureOutcome,
  type PersonalDataExport,
} from '@platform/contracts/data-rights';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServiceClientRecord } from '../src/auth/service-clients';
import {
  addresses,
  auditLog,
  consents,
  identities,
  memberships,
  organisations,
  sessions,
  users,
} from '../src/db/schema';
import { provisionStaff } from '../src/staff/service';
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

const ALL = ['privacy:data:export', 'privacy:data:erase', 'sessions:step_up:read'];
const NOBODY = `usr_01M4T${'0'.repeat(21)}`;

async function signIn(value: string) {
  h.clock.advance(31_000);
  const { data } = await h.client().POST('/v1/auth/otp/request', {
    body: { kind: 'phone', value },
  });
  const verified = await h.client().POST('/v1/auth/otp/verify', {
    body: {
      challengeId: data?.challengeId as string,
      code: h.sender.last()?.code as string,
      adultDeclared: true,
    },
  });
  return { token: verified.data?.sessionToken as string, userId: verified.data?.user.id as string };
}

async function stepUp(token: string) {
  h.clock.advance(31_000);
  const start = await h.client(token).POST('/v1/me/step-up');
  const done = await h.client(token).POST('/v1/me/step-up/verify', {
    body: { challengeId: start.data?.challengeId as string, code: h.sender.last()?.code as string },
  });
  expect(done.response.status).toBe(200);
}

async function serviceToken(permissions: string[] = ALL) {
  const { clientId, clientSecret } = await createServiceClientRecord(
    h.service.db,
    { name: `svc-${Math.random().toString(36).slice(2, 8)}`, permissions },
    h.clock,
  );
  const { data } = await h
    .client()
    .POST('/internal/service-token', { body: { clientId, clientSecret } });
  return data?.accessToken as string;
}

const get = (url: string, token: string) =>
  h.app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });

const erase = (userId: string, token: string) =>
  h.app.inject({
    method: 'POST',
    url: `/internal/personal-data/${userId}/erase`,
    headers: { authorization: `Bearer ${token}` },
    payload: { requestId: 'dsr_01M4T000000000000000000000' },
  });

async function addAddress(token: string, pincode: string) {
  const created = await h.client(token).POST('/v1/me/addresses', {
    body: { label: 'Home', line1: '12, 4th Cross', city: 'Bengaluru', stateCode: 'KA', pincode },
  });
  expect(created.response.status).toBe(201);
}

/** A with a household, an address and marketing consent; B with an address of their own. */
async function twoPeople() {
  const a = await signIn('+919900000001');
  const b = await signIn('+919900000002');
  const household = await h.client(a.token).POST('/v1/orgs', {
    body: { kind: 'household', displayName: 'Home' },
  });
  await addAddress(a.token, '560038');
  await addAddress(b.token, '411001');
  const consent = await h
    .client(a.token)
    .POST('/v1/me/consents', { body: { purpose: 'marketing', granted: true } });
  expect(consent.response.status).toBe(204);
  return { a, b, householdId: household.data?.id as string };
}

describe('export', () => {
  it("holds A's profile, contacts, addresses, consents, sessions and organisations, none of B's", async () => {
    const { a, b, householdId } = await twoPeople();
    const res = await get(`/internal/personal-data/${a.userId}`, await serviceToken());
    expect(res.statusCode).toBe(200);
    const body = res.json<PersonalDataExport>();
    const { records } = body;

    expect(body.part).toBe('identity');
    expect(records.profile).toEqual([
      expect.objectContaining({ id: a.userId, status: 'active', locale: 'en-IN' }),
    ]);
    expect(records.contacts).toEqual([
      expect.objectContaining({ kind: 'phone', value: '+919900000001', isPrimary: true }),
    ]);
    expect(records.addresses?.map((r) => [r.ownerId, r.pincode])).toEqual([[a.userId, '560038']]);
    expect(records.consents?.map((r) => r.purpose).sort()).toEqual([
      'account',
      'marketing',
      'transactional',
    ]);
    expect(records.sessions).toHaveLength(1);
    expect(records.organisations).toEqual([
      {
        orgId: householdId,
        kind: 'household',
        displayName: 'Home',
        role: 'owner',
        status: 'active',
      },
    ]);
    const text = JSON.stringify(body);
    const absent = [b.userId, '+919900000002', '411001', 'valueHash', 'tokenHash', 'ipHash'];
    for (const value of absent) expect(text).not.toContain(value);
  });

  it('answers empty records for someone who does not exist', async () => {
    const res = await get(`/internal/personal-data/${NOBODY}`, await serviceToken());
    expect(res.statusCode).toBe(200);
    expect(Object.values(res.json<PersonalDataExport>().records).flat()).toEqual([]);
  });
});

describe('blockers', () => {
  const blockersOf = async (userId: string) => {
    const res = await get(`/internal/personal-data/${userId}/blockers`, await serviceToken());
    expect(res.statusCode).toBe(200);
    return res.json<{ blockers: ErasureBlocker[] }>().blockers;
  };

  it('names a business account the person owns, but not their household', async () => {
    const a = await signIn('+919900000001');
    await h.client(a.token).POST('/v1/orgs', { body: { kind: 'household', displayName: 'Home' } });
    const vendor = await h.client(a.token).POST('/v1/orgs', {
      body: { kind: 'vendor', displayName: 'Sharma Interiors' },
    });

    expect(await blockersOf(a.userId)).toEqual([
      {
        kind: 'organisation',
        ref: vendor.data?.id,
        reason: 'You own the business account Sharma Interiors; hand it over or close it first',
      },
    ]);
  });

  it('names a staff account, and nothing for a customer with no business', async () => {
    const { userId } = await provisionStaff(
      h.service.db,
      h.deps.crypto,
      { email: 'asha@example.in', displayName: 'Asha', roles: ['ops'] },
      h.clock,
    );
    const customer = await signIn('+919900000003');

    expect(await blockersOf(userId)).toEqual([
      { kind: 'staff_account', ref: userId, reason: expect.any(String) },
    ]);
    expect(await blockersOf(customer.userId)).toEqual([]);
  });
});

describe('erasure', () => {
  it('erases A: profile cleared, contacts and addresses gone, sessions revoked, B untouched', async () => {
    const { a, b, householdId } = await twoPeople();
    await stepUp(a.token);
    const res = await erase(a.userId, await serviceToken());
    expect(res.statusCode).toBe(200);
    const outcome = res.json<ErasureOutcome>();
    const now = h.clock.now();

    expect(outcome).toEqual({
      part: 'identity',
      deleted: { contacts: 1, addresses: 1 },
      detached: { profile: 1, sessions: 1, memberships: 1, organisations: 1, consents: 3 },
      held: [
        expect.objectContaining({
          dataClass: 'sessions',
          count: 1,
          until: logsUntil(now).toISOString(),
        }),
        expect.objectContaining({ dataClass: 'sign-in codes', count: 1 }),
        expect.objectContaining({ dataClass: 'consents', count: 3 }),
      ],
    });
    const db = h.service.db;
    const [user] = await db.select().from(users).where(eq(users.id, a.userId));
    expect(user).toMatchObject({ status: 'deleted', displayName: null, deletedAt: now });
    expect(await db.select().from(identities).where(eq(identities.userId, a.userId))).toEqual([]);
    expect(await db.select().from(addresses).where(eq(addresses.ownerId, a.userId))).toEqual([]);
    const [session] = await db.select().from(sessions).where(eq(sessions.userId, a.userId));
    expect(session).toMatchObject({ revokeReason: 'erased', userAgent: null, ipHash: null });
    expect(session?.revokedAt).toEqual(now);
    const kept = await db.select().from(consents).where(eq(consents.userId, a.userId));
    expect(kept.map((c) => c.ipHash)).toEqual([null, null, null]);
    const [home] = await db.select().from(organisations).where(eq(organisations.id, householdId));
    expect(home?.status).toBe('closed');
    const [member] = await db.select().from(memberships).where(eq(memberships.userId, a.userId));
    expect(member?.status).toBe('removed');
    expect((await h.client(a.token).GET('/v1/me')).response.status).toBe(401);

    // B keeps everything.
    expect((await h.client(b.token).GET('/v1/me')).response.status).toBe(200);
    const theirContacts = await db.select().from(identities).where(eq(identities.userId, b.userId));
    expect(theirContacts).toHaveLength(1);
    const theirAddresses = await db.select().from(addresses).where(eq(addresses.ownerId, b.userId));
    expect(theirAddresses).toHaveLength(1);
    const theirs = await db.select().from(consents).where(eq(consents.userId, b.userId));
    expect(theirs.every((c) => c.ipHash !== null)).toBe(true);

    // One audit row, counts only.
    const audit = await db.select().from(auditLog).where(eq(auditLog.action, 'user.erased'));
    expect(audit).toEqual([
      expect.objectContaining({ actorType: 'system', aggregateId: a.userId }),
    ]);
    expect(JSON.stringify(audit[0]?.after)).not.toContain('9900000001');
  });

  it('erases nothing more the second time and reports the same holds', async () => {
    const { a } = await twoPeople();
    const token = await serviceToken();
    const first = (await erase(a.userId, token)).json<ErasureOutcome>();
    h.clock.advance(60_000);
    const second = await erase(a.userId, token);

    expect(second.statusCode).toBe(200);
    expect(second.json<ErasureOutcome>()).toEqual({
      part: 'identity',
      deleted: { contacts: 0, addresses: 0 },
      detached: { profile: 0, sessions: 0, memberships: 0, organisations: 0, consents: 0 },
      held: first.held,
    });
  });

  it('answers zero counts for someone who does not exist', async () => {
    const res = await erase(NOBODY, await serviceToken());
    expect(res.statusCode).toBe(200);
    expect(res.json<ErasureOutcome>()).toEqual({
      part: 'identity',
      deleted: { contacts: 0, addresses: 0 },
      detached: { profile: 0, sessions: 0, memberships: 0, organisations: 0, consents: 0 },
      held: [],
    });
  });
});

describe('step-up for core-api', () => {
  const sessionOf = async (userId: string) => {
    const [row] = await h.service.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, userId));
    return row?.id as string;
  };
  const stepUpAt = async (sessionId: string, userId: string, token: string) => {
    const res = await get(`/internal/sessions/${sessionId}/step-up?userId=${userId}`, token);
    expect(res.statusCode).toBe(200);
    return res.json<{ stepUpAt: string | null }>().stepUpAt;
  };

  it("returns the time of the session's last step-up, and null for another user's session", async () => {
    const a = await signIn('+919900000001');
    const b = await signIn('+919900000002');
    await stepUp(a.token);
    const confirmedAt = h.clock.now().toISOString();
    const token = await serviceToken();
    const mine = await sessionOf(a.userId);

    expect(await stepUpAt(mine, a.userId, token)).toBe(confirmedAt);
    expect(await stepUpAt(mine, b.userId, token)).toBeNull();
    expect(await stepUpAt(await sessionOf(b.userId), b.userId, token)).toBeNull();
  });
});

describe('the consent a request acts under (dpdp-loose-ends.md A3)', () => {
  type Answer = { consent: { id: string; noticeVersion: string; givenAt: string } | null };
  const consentOf = async (userId: string, token: string) => {
    const res = await get(`/internal/personal-data/${userId}/consent`, token);
    expect(res.statusCode).toBe(200);
    return res.json<Answer>().consent;
  };

  it("returns the person's account consent in force, and nobody else's", async () => {
    const { a, b } = await twoPeople();
    const token = await serviceToken(['privacy:data:export']);
    const [row] = await h.service.db
      .select()
      .from(consents)
      .where(eq(consents.userId, a.userId))
      .orderBy(consents.givenAt);
    const mine = await consentOf(a.userId, token);
    // The account consent, not the marketing one given later.
    expect(mine).toEqual({
      id: expect.stringMatching(/^cns_/),
      noticeVersion: row?.noticeVersion,
      givenAt: row?.givenAt.toISOString(),
    });
    const [accountRow] = await h.service.db
      .select()
      .from(consents)
      .where(eq(consents.id, mine?.id as string));
    expect(accountRow).toMatchObject({ userId: a.userId, purpose: 'account' });
    expect((await consentOf(b.userId, token))?.id).not.toBe(mine?.id);
    expect(await consentOf(NOBODY, token)).toBeNull();
    // Users and services without the permission are refused.
    const url = `/internal/personal-data/${a.userId}/consent`;
    expect((await get(url, a.token)).statusCode).toBe(403);
    expect((await get(url, await serviceToken(['users:contacts:read']))).statusCode).toBe(403);
  });
});

describe('permissions', () => {
  it('needs the right permission, and refuses users', async () => {
    const a = await signIn('+919900000001');
    const session = await h.service.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, a.userId));
    const urls = [
      `/internal/personal-data/${a.userId}`,
      `/internal/personal-data/${a.userId}/blockers`,
      `/internal/sessions/${session[0]?.id}/step-up?userId=${a.userId}`,
    ];
    const weak = await serviceToken(['users:contacts:read']);
    const exportOnly = await serviceToken(['privacy:data:export']);

    for (const url of urls) {
      expect((await get(url, weak)).statusCode).toBe(403);
      expect((await get(url, a.token)).statusCode).toBe(403);
    }
    expect((await get(urls[0] as string, exportOnly)).statusCode).toBe(200);
    expect((await erase(a.userId, exportOnly)).statusCode).toBe(403);
    expect((await erase(a.userId, weak)).statusCode).toBe(403);
    expect((await erase(a.userId, a.token)).statusCode).toBe(403);
    expect((await get('/internal/personal-data/not-a-user', exportOnly)).statusCode).toBe(400);
    // Nothing was erased by the refused calls.
    expect((await h.client(a.token).GET('/v1/me')).response.status).toBe(200);
  });
});
