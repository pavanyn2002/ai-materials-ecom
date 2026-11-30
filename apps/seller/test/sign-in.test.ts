// Signing in with a code (identity.md §4.1): the contact the code went to stays out of URLs (R1-52
// APP-11), waiting in a ten-minute httpOnly cookie on the sign-in path; a seller is only ever sent
// back inside Seller Hub; and a new business is made of kind seller. Identity, Next's cookie jar
// and redirect are faked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestCode, signOut, verifyCode } from '../src/app/sign-in/actions';
import { shownContact, SIGN_IN_CONTACT_COOKIE } from '../src/app/sign-in/contact';
import { chooseOrg, createOrg } from '../src/app/setup/actions';
import { errorText } from '../src/lib/messages';

const fake = vi.hoisted(() => ({
  identity: vi.fn(),
  user: vi.fn(),
  jar: { set: vi.fn(), delete: vi.fn(), get: vi.fn() },
}));

vi.mock('next/headers', () => ({ cookies: async () => fake.jar }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));
vi.mock('../src/lib/session', () => ({
  identity: () => ({ POST: fake.identity }),
  currentUser: fake.user,
  SESSION_COOKIE: 'seller_session',
  SESSION_DAYS: 30,
}));

const CONTACT = 'ravi@example.com';
const ORG = 'org_0123456789ABCDEFGHJKMNPQRS';

async function redirectOf(action: Promise<unknown>): Promise<string> {
  const error = await action.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  const match = /^REDIRECT (.*)$/.exec((error as Error | null)?.message ?? '');
  if (!match) throw new Error('the action did not redirect');
  return match[1]!;
}

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

beforeEach(() => {
  fake.identity.mockReset();
  fake.user.mockReset();
  fake.jar.set.mockReset();
  fake.jar.delete.mockReset();
  fake.jar.get.mockReset();
});

describe('signing in with a code', () => {
  it("keeps the contact out of the code step's URL, in a short-lived cookie instead", async () => {
    fake.identity.mockResolvedValue({ data: { challengeId: 'chl_1' } });
    const to = await redirectOf(
      requestCode(form({ kind: 'email', value: CONTACT, next: '/offers' })),
    );
    expect(to).toBe('/sign-in?next=%2Foffers&challenge=chl_1');
    expect(fake.jar.set).toHaveBeenCalledWith(SIGN_IN_CONTACT_COOKIE, CONTACT, {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/sign-in',
      maxAge: 600,
    });
  });

  it('sends a bad contact or a refusal back with its code, never elsewhere', async () => {
    expect(await redirectOf(requestCode(form({ kind: 'fax', value: 'x', next: '//evil' })))).toBe(
      '/sign-in?next=%2F&error=contact',
    );
    fake.identity.mockResolvedValue({ error: { error: { code: 'OTP_RATE_LIMITED' } } });
    expect(await redirectOf(requestCode(form({ kind: 'email', value: CONTACT })))).toBe(
      '/sign-in?next=%2F&error=OTP_RATE_LIMITED',
    );
  });

  it('sends a wrong code back without the contact, and signs in with the right one', async () => {
    fake.identity.mockResolvedValue({ error: { error: { code: 'OTP_INVALID' } } });
    const wrong = await redirectOf(verifyCode(form({ challengeId: 'chl_1', code: '123456' })));
    expect(wrong).toBe('/sign-in?next=%2F&challenge=chl_1&error=OTP_INVALID');
    expect(await redirectOf(verifyCode(form({ challengeId: 'chl_1', code: 'x' })))).toBe(
      '/sign-in?next=%2F&challenge=chl_1&error=code',
    );
    fake.identity.mockResolvedValue({ data: { sessionToken: 'tok_1' } });
    const done = await redirectOf(
      verifyCode(form({ challengeId: 'chl_1', code: '123456', next: '/quality' })),
    );
    expect(done).toBe('/quality');
    expect(fake.jar.delete).toHaveBeenCalledWith({
      name: SIGN_IN_CONTACT_COOKIE,
      path: '/sign-in',
    });
    expect(fake.jar.set).toHaveBeenCalledWith(
      'seller_session',
      'tok_1',
      expect.objectContaining({ httpOnly: true, path: '/' }),
    );
  });

  it('signs out everywhere, even when Identity is down', async () => {
    fake.jar.get.mockReturnValue({ value: 'tok_1' });
    fake.identity.mockRejectedValue(new Error('down'));
    expect(await redirectOf(signOut())).toBe('/sign-in');
    expect(fake.jar.delete).toHaveBeenCalledWith('seller_session');
  });
});

describe('the contact shown back', () => {
  it('is an email or a phone number, nothing else', () => {
    expect(shownContact(CONTACT)).toBe(CONTACT);
    expect(shownContact('+91 98450 12345')).toBe('+91 98450 12345');
    expect(shownContact(undefined)).toBeUndefined();
    expect(shownContact('<script>')).toBeUndefined();
  });
});

describe('choosing or setting up the business', () => {
  const user = {
    token: 'tok_1',
    me: { user: { id: 'usr_1' }, activeOrgId: null },
    sellerOrgs: [{ id: ORG, displayName: 'Kaveri', role: 'owner', kind: 'seller' }],
  };

  it('works as one of the user’s own seller businesses only', async () => {
    fake.user.mockResolvedValue(user);
    expect(await redirectOf(chooseOrg(form({ orgId: 'org_SOMEONE_ELSES', next: '/' })))).toBe(
      '/setup?error=form',
    );
    fake.identity.mockResolvedValue({ data: {} });
    expect(await redirectOf(chooseOrg(form({ orgId: ORG, next: '/offers' })))).toBe('/offers');
    expect(fake.identity).toHaveBeenCalledWith('/v1/me/active-org', { body: { orgId: ORG } });
  });

  it('sets up a new business of kind seller and starts its onboarding', async () => {
    fake.user.mockResolvedValue(user);
    expect(await redirectOf(createOrg(form({ displayName: 'x' })))).toBe('/setup?error=name');
    fake.identity.mockResolvedValue({ data: { id: ORG } });
    expect(await redirectOf(createOrg(form({ displayName: 'Kaveri Supplies' })))).toBe(
      '/onboarding?notice=org_created',
    );
    expect(fake.identity).toHaveBeenCalledWith('/v1/orgs', {
      body: { kind: 'seller', displayName: 'Kaveri Supplies' },
    });
  });

  it('sends a signed-out visitor to sign in', async () => {
    fake.user.mockResolvedValue(null);
    expect(await redirectOf(createOrg(form({ displayName: 'Kaveri' })))).toBe('/sign-in');
    expect(await redirectOf(chooseOrg(form({ orgId: ORG })))).toBe('/sign-in');
  });
});

describe('adults only at sign-up (dpdp-loose-ends.md A1)', () => {
  beforeEach(() => fake.identity.mockReset());

  it('sends the declaration of age only when ticked, and asks for it plainly when needed', async () => {
    fake.identity.mockResolvedValue({ data: { sessionToken: 'tok_1' } });
    await redirectOf(verifyCode(form({ challengeId: 'chl_1', code: '123456', adult: 'yes' })));
    expect(fake.identity).toHaveBeenLastCalledWith('/v1/auth/otp/verify', {
      body: { challengeId: 'chl_1', code: '123456', adultDeclared: true },
    });
    fake.identity.mockResolvedValue({ error: { error: { code: 'ADULT_DECLARATION_REQUIRED' } } });
    const back = await redirectOf(verifyCode(form({ challengeId: 'chl_1', code: '123456' })));
    expect(fake.identity).toHaveBeenLastCalledWith('/v1/auth/otp/verify', {
      body: { challengeId: 'chl_1', code: '123456', adultDeclared: false },
    });
    expect(back).toBe('/sign-in?next=%2F&challenge=chl_1&error=ADULT_DECLARATION_REQUIRED');
    expect(errorText('ADULT_DECLARATION_REQUIRED')).toContain('This service is for adults');
  });
});
