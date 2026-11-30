// Answering invitations and changing one's own contacts (identity.md §4.4, §4.6): accepting makes
// the business the session's own and opens the overview; a lapsed invitation says so; each
// contact stage leads to the next, a lapsed step-up back to the start, and the new contact never
// reaches the URL. Identity and Next's redirect are faked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  confirmContact,
  confirmStepUp,
  removeContact,
  startContact,
  startStepUp,
} from '../src/app/(hub)/account/actions';
import { acceptInvitation, declineInvitation } from '../src/app/(hub)/account/invitation-actions';

const fake = vi.hoisted(() => ({ post: vi.fn(), del: vi.fn(), user: vi.fn() }));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));
vi.mock('../src/lib/session', () => ({
  identity: () => ({ POST: fake.post, DELETE: fake.del }),
  currentUser: fake.user,
  requireSeller: async () => ({ token: 'tok' }),
}));

const ULID = '0123456789ABCDEFGHJKMNPQRS';
const MEMBERSHIP = `mem_${ULID}`;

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
const refusal = (code: string) => ({ error: { error: { code } } });

beforeEach(() => {
  fake.post.mockReset();
  fake.del.mockReset();
  fake.user.mockReset();
  fake.user.mockResolvedValue({ token: 'tok' });
});

describe('answering an invitation', () => {
  it('accepts, works for the business joined and opens the overview', async () => {
    fake.post
      .mockResolvedValueOnce({ data: { orgId: `org_${ULID}`, role: 'member' } })
      .mockResolvedValueOnce({ data: { activeOrgId: `org_${ULID}` } });
    const to = await redirectOf(
      acceptInvitation(form({ membershipId: MEMBERSHIP, back: '/setup' })),
    );
    expect(to).toBe('/?notice=invitation_accepted');
    expect(fake.post).toHaveBeenNthCalledWith(1, '/v1/me/invitations/{membershipId}/accept', {
      params: { path: { membershipId: MEMBERSHIP } },
    });
    expect(fake.post).toHaveBeenNthCalledWith(2, '/v1/me/active-org', {
      body: { orgId: `org_${ULID}` },
    });
  });

  it('says a lapsed or withdrawn invitation is gone, on the page it was answered from', async () => {
    fake.post.mockResolvedValueOnce(refusal('NOT_FOUND'));
    expect(
      await redirectOf(acceptInvitation(form({ membershipId: MEMBERSHIP, back: '/account' }))),
    ).toBe('/account?error=invitation_gone');
  });

  it('sends a business that could not be switched to to /setup to choose it', async () => {
    fake.post
      .mockResolvedValueOnce({ data: { orgId: `org_${ULID}`, role: 'member' } })
      .mockResolvedValueOnce(refusal('MEMBERSHIP_REQUIRED'));
    expect(await redirectOf(acceptInvitation(form({ membershipId: MEMBERSHIP })))).toBe(
      '/setup?error=MEMBERSHIP_REQUIRED',
    );
  });

  it('declines and comes back to the page, never to another site', async () => {
    fake.post.mockResolvedValueOnce({ data: null, error: undefined });
    expect(
      await redirectOf(declineInvitation(form({ membershipId: MEMBERSHIP, back: '/setup' }))),
    ).toBe('/setup?notice=invitation_declined');
    fake.post.mockResolvedValueOnce({ data: null, error: undefined });
    expect(
      await redirectOf(
        declineInvitation(form({ membershipId: MEMBERSHIP, back: '//evil.example' })),
      ),
    ).toBe('/?notice=invitation_declined');
  });

  it('refuses an id not of an invitation, and a signed-out visitor signs in first', async () => {
    expect(
      await redirectOf(declineInvitation(form({ membershipId: 'org_1', back: '/setup' }))),
    ).toBe('/setup?error=form');
    expect(fake.post).not.toHaveBeenCalled();
    fake.user.mockResolvedValueOnce(null);
    expect(
      await redirectOf(acceptInvitation(form({ membershipId: MEMBERSHIP, back: '/setup' }))),
    ).toBe('/sign-in?next=%2Fsetup');
  });
});

describe('changing a phone or email', () => {
  it('sends the step-up code, then confirms it and opens the change', async () => {
    fake.post.mockResolvedValueOnce({ data: { challengeId: 'otp_1' } });
    expect(await redirectOf(startStepUp())).toBe('/account?stage=confirm&challenge=otp_1');

    fake.post.mockResolvedValueOnce({ data: { stepUpUntil: '2026-11-25T10:10:00.000Z' } });
    expect(await redirectOf(confirmStepUp(form({ challengeId: 'otp_1', code: ' 123456 ' })))).toBe(
      '/account?stage=change',
    );
    expect(fake.post).toHaveBeenLastCalledWith('/v1/me/step-up/verify', {
      body: { challengeId: 'otp_1', code: '123456' },
    });
  });

  it('keeps a wrong or malformed code on the step it was typed at', async () => {
    expect(await redirectOf(confirmStepUp(form({ challengeId: 'otp_1', code: '12' })))).toBe(
      '/account?error=code&stage=confirm&challenge=otp_1',
    );
    fake.post.mockResolvedValueOnce(refusal('OTP_INVALID'));
    expect(await redirectOf(confirmContact(form({ challengeId: 'otp_2', code: '654321' })))).toBe(
      '/account?error=OTP_INVALID&stage=verify&challenge=otp_2',
    );
  });

  it('sends a code to the new contact, which never reaches the URL', async () => {
    fake.post.mockResolvedValueOnce({ data: { challengeId: 'otp_2' } });
    const to = await redirectOf(
      startContact(form({ kind: 'email', value: 'new@example.com', replace: 'on' })),
    );
    expect(to).toBe('/account?stage=verify&challenge=otp_2');
    expect(to).not.toContain('example.com');
    expect(fake.post).toHaveBeenLastCalledWith('/v1/me/identities', {
      body: { kind: 'email', value: 'new@example.com', replace: true },
    });
  });

  it('starts again from a fresh code when the step-up has lapsed', async () => {
    fake.post.mockResolvedValueOnce(refusal('STEP_UP_REQUIRED'));
    expect(await redirectOf(startContact(form({ kind: 'phone', value: '98111 14321' })))).toBe(
      '/account?error=STEP_UP_REQUIRED',
    );
    expect(await redirectOf(startContact(form({ kind: 'phone', value: '' })))).toBe(
      '/account?error=contact_value&stage=change',
    );
  });

  it('confirms the new contact and says so', async () => {
    fake.post.mockResolvedValueOnce({ data: { identityId: `idn_${ULID}` } });
    expect(await redirectOf(confirmContact(form({ challengeId: 'otp_2', code: '654321' })))).toBe(
      '/account?notice=contact_added',
    );
  });

  it('removes a contact of its own shape, and says why the last one stays', async () => {
    fake.del.mockResolvedValueOnce({ data: null, error: undefined });
    expect(await redirectOf(removeContact(form({ identityId: `idn_${ULID}` })))).toBe(
      '/account?notice=contact_removed&stage=change',
    );
    fake.del.mockResolvedValueOnce(refusal('LAST_IDENTITY'));
    expect(await redirectOf(removeContact(form({ identityId: `idn_${ULID}` })))).toBe(
      '/account?error=LAST_IDENTITY&stage=change',
    );
    expect(await redirectOf(removeContact(form({ identityId: 'usr_1' })))).toBe(
      '/account?error=form&stage=change',
    );
  });
});
