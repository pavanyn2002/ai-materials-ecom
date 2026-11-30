// A person's language (R3-02, docs/design/i18n.md §5): set from web's or Pro's language switch,
// read back on /v1/me after sign-in, audited when it changes.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog } from '../src/db/schema';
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

const localeChanges = (userId: string) =>
  h.service.db
    .select()
    .from(auditLog)
    .where(eq(auditLog.aggregateId, userId))
    .then((rows) => rows.filter((row) => row.action === 'user.locale_changed'));

describe('the person’s language', () => {
  it('starts in English and keeps the language the person chooses', async () => {
    const { token, userId } = await signIn('+919900000101');
    expect((await h.client(token).GET('/v1/me')).data?.user.locale).toBe('en-IN');

    const set = await h.client(token).PUT('/v1/me/locale', { body: { locale: 'kn-IN' } });
    expect(set.response.status).toBe(200);
    expect(set.data).toEqual({ locale: 'kn-IN' });
    expect((await h.client(token).GET('/v1/me')).data?.user.locale).toBe('kn-IN');

    const changes = await localeChanges(userId);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      actorType: 'user',
      actorId: userId,
      before: { locale: 'en-IN' },
      after: { locale: 'kn-IN' },
    });
  });

  it('takes a language added at runtime (R3-34): Comms writes in it once its template is published', async () => {
    const { token } = await signIn('+919900000107');
    const set = await h
      .client(token)
      .PUT('/v1/me/locale', { body: { locale: 'ta-IN' } as unknown as { locale: 'hi-IN' } });
    expect(set.response.status).toBe(200);
    expect((await h.client(token).GET('/v1/me')).data?.user.locale).toBe('ta-IN');
  });

  it('records nothing when the language is chosen again', async () => {
    const { token, userId } = await signIn('+919900000102');
    await h.client(token).PUT('/v1/me/locale', { body: { locale: 'hi-IN' } });
    await h.client(token).PUT('/v1/me/locale', { body: { locale: 'hi-IN' } });
    expect(await localeChanges(userId)).toHaveLength(1);
  });

  it('takes only a known language’s tag, and only from the signed-in person', async () => {
    const { token } = await signIn('+919900000103');
    for (const locale of ['xx-IN', 'ta-LK', 'hi', '<b>', '']) {
      const res = await h
        .client(token)
        .PUT('/v1/me/locale', { body: { locale } as unknown as { locale: 'hi-IN' } });
      expect(res.response.status).toBe(400);
    }
    expect((await h.client(token).GET('/v1/me')).data?.user.locale).toBe('en-IN');
    const anonymous = await h.client().PUT('/v1/me/locale', { body: { locale: 'hi-IN' } });
    expect(anonymous.response.status).toBe(401);
  });

  it('takes 30 changes an hour from one person, counted per person', async () => {
    const { token } = await signIn('+919900000104');
    for (let i = 0; i < 30; i += 1) {
      const locale = i % 2 === 0 ? 'hi-IN' : 'kn-IN';
      const res = await h.client(token).PUT('/v1/me/locale', { body: { locale } });
      expect(res.response.status).toBe(200);
    }
    const more = await h.client(token).PUT('/v1/me/locale', { body: { locale: 'en-IN' } });
    expect(more.response.status).toBe(429);
    const other = await signIn('+919900000105');
    const theirs = await h.client(other.token).PUT('/v1/me/locale', { body: { locale: 'hi-IN' } });
    expect(theirs.response.status).toBe(200);
  });
});
