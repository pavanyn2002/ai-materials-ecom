// The staging smoke-suite hooks (R0-16): fixed unsent OTP codes for listed contacts, and a
// secret-guarded staff sign-in. Config refuses both outside APP_ENV=staging (unit.test.ts).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog } from '@platform/db-kit';
import { and, eq } from 'drizzle-orm';
import { provisionStaff } from '../src/staff/service';
import { startHarness, type Harness } from './harness';

const TEST_PHONE = '+919990000001';
const SECRET = 'a-staging-only-secret-of-32-chars!';
const STAFF_EMAIL = 'smoke-staff@example.in';
let h: Harness;

beforeAll(async () => {
  h = await startHarness({
    staffSso: true,
    testHooks: {
      otpTestContacts: { values: new Set([TEST_PHONE]), code: '246810' },
      staffTestSignIn: { email: STAFF_EMAIL, secret: SECRET },
    },
  });
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

describe('OTP test contacts', () => {
  it('use the fixed code and send nothing; other contacts are unchanged', async () => {
    const { data } = await h.client().POST('/v1/auth/otp/request', {
      body: { kind: 'phone', value: TEST_PHONE },
    });
    expect(h.sender.sent).toEqual([]);
    const verified = await h.client().POST('/v1/auth/otp/verify', {
      body: { challengeId: data?.challengeId as string, code: '246810', adultDeclared: true },
    });
    expect(verified.response.status).toBe(200);
    expect(verified.data?.sessionToken).toBeTruthy();

    await h.client().POST('/v1/auth/otp/request', {
      body: { kind: 'phone', value: '+919990000002' },
    });
    expect(h.sender.sent).toHaveLength(1);
  });
});

describe('staff test sign-in', () => {
  const signIn = (secret: string, email = STAFF_EMAIL) =>
    h.app.inject({
      method: 'POST',
      url: '/v1/auth/staff/test-session',
      headers: { 'x-staff-test-secret': secret },
      payload: { email },
    });

  it('needs the secret, the configured email and an active staff member', async () => {
    expect((await signIn('wrong')).statusCode).toBe(403);
    expect((await signIn(SECRET)).json()).toMatchObject({ error: { code: 'NOT_PROVISIONED' } });
    await provisionStaff(
      h.service.db,
      h.deps.crypto,
      { email: 'other@example.in', displayName: 'Other', roles: ['admin'] },
      h.clock,
    );
    expect((await signIn(SECRET, 'other@example.in')).statusCode).toBe(403);
  });

  it('signs the staff member in, and audits it as a test sign-in', async () => {
    await provisionStaff(
      h.service.db,
      h.deps.crypto,
      { email: STAFF_EMAIL, displayName: 'Smoke', roles: ['ops'] },
      h.clock,
    );
    const response = await signIn(SECRET);
    expect(response.statusCode).toBe(200);
    const { sessionToken, staff } = response.json<{
      sessionToken: string;
      staff: { userId: string; roles: string[] };
    }>();
    expect(staff.roles).toEqual(['ops']);
    const me = await h.client(sessionToken).GET('/admin/me');
    expect(me.data?.userId).toBe(staff.userId);
    const [audit] = await h.service.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.actorId, staff.userId), eq(auditLog.action, 'staff.signed_in')));
    expect(audit?.after).toEqual({ test: true });
  });
});

describe('without the hooks', () => {
  // Starts a second Postgres container, so it gets the hook timeout.
  it('has no test sign-in route', { timeout: 120_000 }, async () => {
    const plain = await startHarness({ staffSso: true });
    try {
      const response = await plain.app.inject({
        method: 'POST',
        url: '/v1/auth/staff/test-session',
        headers: { 'x-staff-test-secret': SECRET },
        payload: { email: STAFF_EMAIL },
      });
      expect(response.statusCode).toBe(404);
    } finally {
      await plain.close();
    }
  });
});
