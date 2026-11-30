// Invitations to a business (R2-30) and the steps of a contact change (identity.md §4.6, R0-05):
// the site lists only households' and trade buyers' invitations, an answer returns only to a page
// that lists them, and the change's steps travel in the address as codes and ids, never as text.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { contactPath, contactStage, NewContact, stepAfterError } from '../src/lib/account/contacts';
import {
  invitationBack,
  invitationError,
  invitationPage,
  MEMBERSHIP_ID,
  siteInvitations,
  type Invitation,
} from '../src/lib/account/invitations';
import { errorText, noticeText } from '../src/lib/account/messages';

const invitation = (over: Partial<Invitation>): Invitation => ({
  id: 'mem_01M4T000000000000000000001',
  orgId: 'org_01M4T000000000000000000001',
  orgName: 'Rao Design Studio',
  orgKind: 'trade_buyer',
  role: 'member',
  expiresAt: '2026-12-01T06:00:00.000Z',
  ...over,
});

let listed: Invitation[] | 'down' = [];
vi.mock('../src/app/account/(signed-in)/invitation-actions', () => ({
  acceptInvitation: async () => undefined,
  declineInvitation: async () => undefined,
}));
vi.mock('../src/lib/account/session', () => ({
  identity: () => ({
    GET: async () => {
      if (listed === 'down') throw new Error('unreachable');
      return { data: { invitations: listed }, response: { status: 200 } };
    },
  }),
}));

const { Invitations } = await import('../src/components/account/invitations');

describe('invitations (R2-30)', () => {
  it('keeps households’ and trade buyers’ invitations, the soonest to lapse first', () => {
    const kept = siteInvitations([
      invitation({ id: 'a', orgKind: 'vendor' }),
      invitation({ id: 'b', orgKind: 'household', expiresAt: '2026-12-03T00:00:00.000Z' }),
      invitation({ id: 'c', orgKind: 'seller' }),
      invitation({ id: 'd', orgKind: 'trade_buyer', expiresAt: '2026-12-02T00:00:00.000Z' }),
    ]);
    expect(kept.map((i) => i.id)).toEqual(['d', 'b']);
  });

  it('returns an answer only to a page that lists invitations', () => {
    expect(invitationPage('/account/trade')).toBe('/account/trade');
    expect(invitationPage('https://evil.example/')).toBe('/account/projects');
    expect(invitationPage(null)).toBe('/account/projects');
    expect(invitationBack('/account/trade', { notice: 'invitation_accepted' })).toBe(
      '/account/trade?notice=invitation_accepted',
    );
    expect(invitationBack('/account/projects', { error: 'ALREADY_MEMBER' })).toBe(
      '/account/projects?error=ALREADY_MEMBER',
    );
  });

  it('says a vanished invitation was withdrawn or lapsed', () => {
    expect(invitationError('NOT_FOUND')).toBe('INVITATION_GONE');
    expect(invitationError('ALREADY_MEMBER')).toBe('ALREADY_MEMBER');
    expect(errorText('INVITATION_GONE', 'en')).toBe('That invitation was withdrawn or has lapsed.');
    expect(errorText('ALREADY_MEMBER', 'hi')).toBe('आप पहले से उस व्यवसाय में हैं।');
    expect(noticeText('invitation_accepted', 'en')).toMatch(/joined the business/);
  });

  it('takes only membership ids', () => {
    expect(MEMBERSHIP_ID.test('mem_01M4T000000000000000000001')).toBe(true);
    expect(MEMBERSHIP_ID.test('mem_1')).toBe(false);
    expect(MEMBERSHIP_ID.test('org_01M4T000000000000000000001')).toBe(false);
  });

  it('lists each with its role and answers, and nothing when there are none', async () => {
    listed = [invitation({}), invitation({ id: 'mem_x', orgKind: 'vendor', orgName: 'Pro Co' })];
    const html = renderToStaticMarkup(await Invitations({ token: 'tok', back: '/account/trade' }));
    expect(html).toContain('Invitations to join a business');
    expect(html).toContain('Rao Design Studio');
    expect(html).toContain('As member');
    expect(html).not.toContain('Pro Co');
    expect(html).toContain('value="mem_01M4T000000000000000000001"');
    expect(html).toContain('value="/account/trade"');
    expect(html).toContain('>Accept<');
    expect(html).toContain('>Decline<');

    listed = [invitation({ orgKind: 'seller' })];
    expect(await Invitations({ token: 'tok', back: '/account/projects' })).toBeNull();
  });

  it('leaves the page alone when Identity cannot list them', async () => {
    listed = 'down';
    expect(await Invitations({ token: 'tok', back: '/account/projects' })).toBeNull();
  });
});

describe('a contact change’s steps (identity.md §4.6)', () => {
  const CHALLENGE = 'otp_01M4T000000000000000000009';

  it('reads each step from the address, and starts again on anything malformed', () => {
    expect(contactStage({})).toEqual({ stage: 'start' });
    expect(
      contactStage({ stage: 'confirm', challenge: CHALLENGE, sentTo: '+91••••••4321' }),
    ).toEqual({ stage: 'confirm', challenge: CHALLENGE, sentTo: '+91••••••4321' });
    expect(
      contactStage({ stage: 'confirm', challenge: CHALLENGE, sentTo: 'p•••@example.in' }),
    ).toEqual({ stage: 'confirm', challenge: CHALLENGE, sentTo: 'p•••@example.in' });
    expect(contactStage({ stage: 'confirm', challenge: CHALLENGE, sentTo: 'Call us now' })).toEqual(
      {
        stage: 'confirm',
        challenge: CHALLENGE,
        sentTo: null,
      },
    );
    expect(contactStage({ stage: 'confirm', challenge: 'nope' })).toEqual({ stage: 'start' });
    expect(contactStage({ stage: 'change' })).toEqual({ stage: 'change' });
    expect(contactStage({ stage: 'verify', challenge: CHALLENGE })).toEqual({
      stage: 'verify',
      challenge: CHALLENGE,
    });
    expect(contactStage({ stage: 'verify' })).toEqual({ stage: 'start' });
    expect(contactStage({ stage: 'other' })).toEqual({ stage: 'start' });
  });

  it('writes each step back, with its outcome', () => {
    expect(contactPath({ stage: 'start' })).toBe('/account/security');
    expect(contactPath({ stage: 'start' }, { notice: 'contact_added' })).toBe(
      '/account/security?notice=contact_added',
    );
    const confirm = contactPath(
      { stage: 'confirm', challenge: CHALLENGE, sentTo: 'p•••@example.in' },
      { error: 'OTP_INVALID' },
    );
    const query = new URL(confirm, 'https://site.example').searchParams;
    expect(contactStage(Object.fromEntries(query))).toEqual({
      stage: 'confirm',
      challenge: CHALLENGE,
      sentTo: 'p•••@example.in',
    });
    expect(query.get('error')).toBe('OTP_INVALID');
    expect(contactPath({ stage: 'verify', challenge: CHALLENGE })).toBe(
      `/account/security?stage=verify&challenge=${CHALLENGE}`,
    );
  });

  it('starts again from the first code once step-up has lapsed', () => {
    expect(stepAfterError('STEP_UP_REQUIRED', { stage: 'change' })).toEqual({ stage: 'start' });
    expect(stepAfterError('IDENTITY_IN_USE', { stage: 'change' })).toEqual({ stage: 'change' });
  });

  it('takes a phone or an email, replacing one or adding it', () => {
    expect(NewContact.safeParse({ kind: 'email', value: ' a@b.in ', replace: true }).data).toEqual({
      kind: 'email',
      value: 'a@b.in',
      replace: true,
    });
    expect(NewContact.safeParse({ kind: 'fax', value: '123', replace: false }).success).toBe(false);
    expect(NewContact.safeParse({ kind: 'phone', value: '1', replace: false }).success).toBe(false);
  });

  it('says what each refusal means', () => {
    expect(errorText('LAST_IDENTITY', 'en')).toBe(
      'Keep at least one phone or email to sign in with.',
    );
    expect(errorText('IDENTITY_IN_USE', 'kn')).toBe('ಆ ಫೋನ್ ಅಥವಾ ಇಮೇಲ್ ಈಗಾಗಲೇ ಬೇರೆ ಖಾತೆಯಲ್ಲಿದೆ.');
    expect(noticeText('contact_removed', 'en')).toBe('Removed. Nothing goes to it any more.');
  });
});
