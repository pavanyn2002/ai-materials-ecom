import { newId } from '@platform/kernel';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { consents, identities, outboxEvents, users } from '../src/db/schema';
import { createIdentitySettings } from '../src/settings';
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
  return { token: verified.data?.sessionToken as string, userId: verified.data?.user.id as string };
}

async function stepUp(token: string) {
  h.clock.advance(31_000);
  const start = await h.client(token).POST('/v1/me/step-up');
  expect(start.response.status).toBe(200);
  const done = await h.client(token).POST('/v1/me/step-up/verify', {
    body: { challengeId: start.data?.challengeId as string, code: h.sender.last()?.code as string },
  });
  expect(done.response.status).toBe(200);
}

async function addIdentity(token: string, kind: 'phone' | 'email', value: string, replace = false) {
  h.clock.advance(31_000);
  const started = await h
    .client(token)
    .POST('/v1/me/identities', { body: { kind, value, replace } });
  if (!started.data) return started;
  return h.client(token).POST('/v1/me/identities/verify', {
    body: { challengeId: started.data.challengeId, code: h.sender.last()?.code as string },
  });
}

describe('consents', () => {
  it('starts with account and transactional consent and records marketing changes', async () => {
    const { token } = await signIn('+919900000001');
    const initial = await h.client(token).GET('/v1/me/consents');
    expect(initial.data?.consents).toEqual([
      expect.objectContaining({ purpose: 'account', granted: true }),
      expect.objectContaining({ purpose: 'analytics', granted: false }),
      expect.objectContaining({ purpose: 'marketing', granted: false }),
      expect.objectContaining({ purpose: 'personalisation', granted: false }),
      expect.objectContaining({ purpose: 'transactional', granted: true }),
    ]);

    await h
      .client(token)
      .POST('/v1/me/consents', { body: { purpose: 'marketing', granted: true } });
    h.clock.advance(1_000);
    await h
      .client(token)
      .POST('/v1/me/consents', { body: { purpose: 'marketing', granted: false } });
    const after = await h.client(token).GET('/v1/me/consents');
    expect(after.data?.consents.find((c) => c.purpose === 'marketing')).toMatchObject({
      granted: false,
    });

    const events = (await h.service.db.select().from(outboxEvents)).filter(
      (e) => e.type === 'identity.consent.recorded.v1',
    );
    expect(events.map((e) => (e.envelope as { data: { granted: boolean } }).data.granted)).toEqual([
      true,
      false,
    ]);
  });

  it('records, withdraws and emits personalisation like marketing (style-quiz.md ST3)', async () => {
    const { token } = await signIn('+919900000001');
    for (const granted of [true, false]) {
      const res = await h
        .client(token)
        .POST('/v1/me/consents', { body: { purpose: 'personalisation', granted } });
      expect(res.response.status).toBe(204);
      h.clock.advance(1_000);
    }
    const after = await h.client(token).GET('/v1/me/consents');
    expect(after.data?.consents.find((c) => c.purpose === 'personalisation')).toMatchObject({
      granted: false,
    });
    const events = (await h.service.db.select().from(outboxEvents))
      .filter((e) => e.type === 'identity.consent.recorded.v1')
      .map((e) => (e.envelope as { data: { purpose: string; granted: boolean } }).data);
    expect(events).toEqual([
      expect.objectContaining({ purpose: 'personalisation', granted: true }),
      expect.objectContaining({ purpose: 'personalisation', granted: false }),
    ]);
  });

  it('records the privacy notice in force at the consent, a scheduled one from its start (configuration.md S3)', async () => {
    const start = new Date(h.clock.now().getTime() + 3_600_000);
    const settings = createIdentitySettings({
      clock: h.clock,
      read: async () => [
        {
          key: 'policy.privacy.version',
          value: '2026-10-v1',
          next: { validFrom: start.toISOString(), value: '2026-11-v1' },
        },
      ],
    });
    expect(await settings.ready(1_000)).toBe(true);
    const app = await buildApp({ ...h.deps, settings });
    try {
      const { token, userId } = await signIn('+919900000001');
      const grant = (purpose: string) =>
        app.inject({
          method: 'POST',
          url: '/v1/me/consents',
          headers: { authorization: `Bearer ${token}` },
          payload: { purpose, granted: true },
        });
      expect((await grant('marketing')).statusCode).toBe(204);
      h.clock.set(start);
      expect((await grant('analytics')).statusCode).toBe(204);
      const rows = await h.service.db.select().from(consents).where(eq(consents.userId, userId));
      expect(Object.fromEntries(rows.map((r) => [r.purpose, r.noticeVersion]))).toMatchObject({
        marketing: '2026-10-v1',
        analytics: '2026-11-v1',
      });
    } finally {
      await app.close();
    }
  });

  it('does not let account or transactional consent be withdrawn here', async () => {
    const { token } = await signIn('+919900000001');
    const res = await h.client(token).POST('/v1/me/consents', {
      body: { purpose: 'account' as never, granted: false },
    });
    expect(res.response.status).toBe(400);
  });
});

describe('step-up and contact changes', () => {
  it('requires a fresh code on the current contact before adding another', async () => {
    const { token } = await signIn('+919900000001');
    const blocked = await h.client(token).POST('/v1/me/identities', {
      body: { kind: 'email', value: 'asha@example.in' },
    });
    expect(blocked.error?.error.code).toBe('STEP_UP_REQUIRED');

    await stepUp(token);
    expect(h.sender.sent.at(-1)).toMatchObject({ purpose: 'step_up', to: '+919900000001' });
    const added = await addIdentity(token, 'email', 'Asha@Example.in');
    expect(added.response.status).toBe(200);
    expect(h.sender.sent.at(-1)).toMatchObject({
      purpose: 'verify_identity',
      to: 'asha@example.in',
    });

    const me = await h.client(token).GET('/v1/me');
    expect(me.data?.identities.map((i) => [i.kind, i.primary])).toEqual([
      ['phone', true],
      ['email', false],
    ]);
  });

  it('lets step-up lapse after ten minutes', async () => {
    const { token } = await signIn('+919900000001');
    await stepUp(token);
    h.clock.advance(11 * 60_000);
    const res = await h
      .client(token)
      .POST('/v1/me/identities', { body: { kind: 'email', value: 'a@example.in' } });
    expect(res.error?.error.code).toBe('STEP_UP_REQUIRED');
  });

  it('replaces the phone number, making the new one primary', async () => {
    const { token, userId } = await signIn('+919900000001');
    await stepUp(token);
    expect((await addIdentity(token, 'phone', '+919811111111', true)).response.status).toBe(200);
    const me = await h.client(token).GET('/v1/me');
    expect(me.data?.identities).toEqual([
      expect.objectContaining({ kind: 'phone', masked: '+91••••••1111', primary: true }),
    ]);
    const again = await signIn('+919811111111');
    expect(again.userId).toBe(userId);
  });

  it('refuses a contact that belongs to someone else', async () => {
    await signIn('+919811111111');
    const { token } = await signIn('+919900000001');
    await stepUp(token);
    const res = await h.client(token).POST('/v1/me/identities', {
      body: { kind: 'phone', value: '+919811111111' },
    });
    expect(res.error?.error.code).toBe('IDENTITY_IN_USE');
  });

  it('removes a secondary contact but never the last one', async () => {
    const { token } = await signIn('+919900000001');
    await stepUp(token);
    await addIdentity(token, 'email', 'asha@example.in');
    const me = await h.client(token).GET('/v1/me');
    const [phone, email] = me.data?.identities ?? [];

    const removeEmail = await h.client(token).DELETE('/v1/me/identities/{identityId}', {
      params: { path: { identityId: email?.id as string } },
    });
    expect(removeEmail.response.status).toBe(204);
    const removePhone = await h.client(token).DELETE('/v1/me/identities/{identityId}', {
      params: { path: { identityId: phone?.id as string } },
    });
    expect(removePhone.error?.error.code).toBe('LAST_IDENTITY');
  });

  it('will not accept another user’s verification challenge', async () => {
    const a = await signIn('+919900000001');
    const b = await signIn('+919822222222');
    await stepUp(a.token);
    h.clock.advance(31_000);
    const started = await h.client(a.token).POST('/v1/me/identities', {
      body: { kind: 'email', value: 'a@example.in' },
    });
    const stolen = await h.client(b.token).POST('/v1/me/identities/verify', {
      body: {
        challengeId: started.data?.challengeId as string,
        code: h.sender.last()?.code as string,
      },
    });
    expect(stolen.error?.error.code).toBe('OTP_INVALID');
  });

  it('refuses a wrong step-up code and keeps contact changes locked', async () => {
    const { token } = await signIn('+919900000001');
    h.clock.advance(31_000);
    const start = await h.client(token).POST('/v1/me/step-up');
    expect(start.data?.sentTo).toBe('+91••••••0001');
    const good = h.sender.last()?.code as string;
    const wrong = good === '000000' ? '111111' : '000000';

    const res = await h.client(token).POST('/v1/me/step-up/verify', {
      body: { challengeId: start.data?.challengeId as string, code: wrong },
    });

    expect(res.error?.error.code).toBe('OTP_INVALID');
    const blocked = await h.client(token).POST('/v1/me/identities', {
      body: { kind: 'email', value: 'asha@example.in' },
    });
    expect(blocked.error?.error.code).toBe('STEP_UP_REQUIRED');
  });

  it('makes the remaining contact primary when the primary one is removed', async () => {
    const { token, userId } = await signIn('+919900000001');
    await stepUp(token);
    await addIdentity(token, 'email', 'asha@example.in');
    const before = await h.client(token).GET('/v1/me');
    const phone = before.data?.identities.find((i) => i.kind === 'phone');

    const res = await h.client(token).DELETE('/v1/me/identities/{identityId}', {
      params: { path: { identityId: phone?.id as string } },
    });

    expect(res.response.status).toBe(204);
    const after = await h.client(token).GET('/v1/me');
    expect(after.data?.identities).toEqual([
      expect.objectContaining({ kind: 'email', primary: true }),
    ]);
    expect((await signIn('asha@example.in')).userId).toBe(userId);
  });

  it('answers NOT_FOUND when removing a contact that belongs to someone else', async () => {
    const other = await signIn('+919822222222');
    const theirs = await h.client(other.token).GET('/v1/me');
    const { token } = await signIn('+919900000001');
    await stepUp(token);
    await addIdentity(token, 'email', 'asha@example.in');

    const res = await h.client(token).DELETE('/v1/me/identities/{identityId}', {
      params: { path: { identityId: theirs.data?.identities[0]?.id as string } },
    });

    expect(res.error?.error.code).toBe('NOT_FOUND');
    expect((await h.client(other.token).GET('/v1/me')).data?.identities).toHaveLength(1);
  });

  it('refuses a contact that another account took after the code was sent', async () => {
    const { token } = await signIn('+919900000001');
    await stepUp(token);
    h.clock.advance(31_000);
    const started = await h.client(token).POST('/v1/me/identities', {
      body: { kind: 'email', value: 'shared@example.in' },
    });
    const code = h.sender.last()?.code as string;
    // Another account verifies the same email before the code is used.
    const now = h.clock.now();
    const otherId = newId('usr');
    await h.service.db.insert(users).values({ id: otherId, createdAt: now, updatedAt: now });
    await h.service.db.insert(identities).values({
      id: newId('idn'),
      userId: otherId,
      kind: 'email',
      valueEnc: h.deps.crypto.encrypt('shared@example.in'),
      valueHash: h.deps.crypto.lookupHash('email:shared@example.in'),
      verifiedAt: now,
      isPrimary: true,
      createdAt: now,
    });

    const res = await h.client(token).POST('/v1/me/identities/verify', {
      body: { challengeId: started.data?.challengeId as string, code },
    });

    expect(res.response.status).toBe(409);
    expect(res.error?.error.code).toBe('IDENTITY_IN_USE');
    const me = await h.client(token).GET('/v1/me');
    expect(me.data?.identities.map((i) => i.kind)).toEqual(['phone']);
  });

  it('confirms step-up with the oldest verified contact when none is primary', async () => {
    const { token, userId } = await signIn('+919900000001');
    await h.service.db
      .update(identities)
      .set({ isPrimary: false })
      .where(eq(identities.userId, userId));
    h.clock.advance(31_000);

    const res = await h.client(token).POST('/v1/me/step-up');

    expect(res.data?.sentTo).toBe('+91••••••0001');
    expect(h.sender.last()).toMatchObject({ purpose: 'step_up', to: '+919900000001' });
  });

  it('answers NOT_FOUND for step-up when the user has no verified contact left', async () => {
    const { token, userId } = await signIn('+919900000001');
    await h.service.db
      .update(identities)
      .set({ verifiedAt: null })
      .where(eq(identities.userId, userId));
    const sent = h.sender.sent.length;

    const res = await h.client(token).POST('/v1/me/step-up');

    expect(res.response.status).toBe(404);
    expect(res.error?.error.code).toBe('NOT_FOUND');
    expect(h.sender.sent).toHaveLength(sent);
  });
});
