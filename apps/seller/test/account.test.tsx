// The seller's own account (identity.md §4.4, §4.6; R2-30): only seller businesses' invitations
// are listed; the contact change's stage is read from the URL, which carries a challenge id and
// never a contact; the step-up code goes where Identity sends it; and the codes said back are
// ours. The invitation list renders its business, role and expiry with both answers.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  IDENTITY_ID,
  MEMBERSHIP_ID,
  afterRefusal,
  contactStage,
  kindWord,
  newContactFrom,
  roleWords,
  sellerInvitations,
  stageQuery,
  stepUpTarget,
} from '../src/lib/account';
import { errorText, noticeText } from '../src/lib/messages';

vi.mock('../src/app/(hub)/account/invitation-actions', () => ({
  acceptInvitation: async () => undefined,
  declineInvitation: async () => undefined,
}));

const ULID = '0123456789ABCDEFGHJKMNPQRS';
const invitation = (orgKind: string, id = `mem_${ULID}`) => ({
  id,
  orgId: `org_${ULID}`,
  orgName: 'Kaveri Building Supplies',
  orgKind,
  role: 'member',
  expiresAt: '2026-12-02T10:00:00.000Z',
});

describe('invitations', () => {
  it('lists only invitations to seller businesses', () => {
    const all = ['vendor', 'seller', 'household', 'trade_buyer'].map((k) => invitation(k));
    expect(sellerInvitations(all).map((i) => i.orgKind)).toEqual(['seller']);
  });

  it('says the role offered in words', () => {
    expect(roleWords('member')).toBe('a member');
    expect(roleWords('owner')).toBe('an owner');
    expect(roleWords('site_supervisor')).toBe('a site supervisor');
  });

  it('takes only membership and contact ids of their own shape', () => {
    expect(MEMBERSHIP_ID.test(`mem_${ULID}`)).toBe(true);
    expect(MEMBERSHIP_ID.test(`org_${ULID}`)).toBe(false);
    expect(IDENTITY_ID.test(`idn_${ULID}`)).toBe(true);
    expect(IDENTITY_ID.test(`idn_${ULID}x`)).toBe(false);
  });

  it('shows each business with its role, expiry and both answers', async () => {
    const { InvitationList } = await import('../src/components/invitations');
    const html = renderToStaticMarkup(
      <InvitationList invitations={[invitation('seller')]} back="/setup" />,
    );
    expect(html).toContain('Kaveri Building Supplies');
    expect(html).toContain('Join as a member');
    expect(html).toContain('Accept the invitation to Kaveri Building Supplies');
    expect(html).toContain('Decline the invitation to Kaveri Building Supplies');
    expect(html).toContain(`value="mem_${ULID}"`);
    expect(html).toContain('value="/setup"');
    expect(renderToStaticMarkup(<InvitationList invitations={[]} back="/setup" />)).toBe('');
  });
});

describe('the contact change', () => {
  it('reads each stage from the URL and starts again from anything malformed', () => {
    expect(contactStage({})).toEqual({ stage: 'idle' });
    expect(contactStage({ stage: 'confirm', challenge: 'otp_1' })).toEqual({
      stage: 'confirm',
      challenge: 'otp_1',
    });
    expect(contactStage({ stage: 'verify', challenge: 'otp_2' })).toEqual({
      stage: 'verify',
      challenge: 'otp_2',
    });
    expect(contactStage({ stage: 'change' })).toEqual({ stage: 'change' });
    expect(contactStage({ stage: 'confirm' })).toEqual({ stage: 'idle' });
    expect(contactStage({ stage: 'verify', challenge: '<script>' })).toEqual({ stage: 'idle' });
    expect(contactStage({ stage: 'verify', challenge: 'x'.repeat(65) })).toEqual({ stage: 'idle' });
    expect(contactStage({ stage: 'other', challenge: 'otp_1' })).toEqual({ stage: 'idle' });
  });

  it('writes a stage back as a query that reads as the same stage', () => {
    for (const at of [
      { stage: 'idle' as const },
      { stage: 'change' as const },
      { stage: 'confirm' as const, challenge: 'otp_1' },
      { stage: 'verify' as const, challenge: 'otp_2' },
    ]) {
      expect(contactStage(stageQuery(at))).toEqual(at);
    }
    expect(stageQuery({ stage: 'change' }, { error: 'OTP_INVALID' })).toEqual({
      stage: 'change',
      error: 'OTP_INVALID',
      notice: undefined,
    });
  });

  it('starts again from a fresh code when the step-up lapsed, and stays put otherwise', () => {
    const at = { stage: 'verify' as const, challenge: 'otp_2' };
    expect(afterRefusal('STEP_UP_REQUIRED', at)).toEqual({ stage: 'idle' });
    expect(afterRefusal('OTP_INVALID', at)).toBe(at);
  });

  it('reads the new contact, the box ticked meaning replace', () => {
    const form = new FormData();
    form.set('kind', 'email');
    form.set('value', '  ravi@example.com ');
    form.set('replace', 'on');
    expect(newContactFrom(form).data).toEqual({
      kind: 'email',
      value: 'ravi@example.com',
      replace: true,
    });
    form.delete('replace');
    expect(newContactFrom(form).data?.replace).toBe(false);
    form.set('kind', 'fax');
    expect(newContactFrom(form).success).toBe(false);
  });

  it('names where the step-up code goes: the main verified contact, else the first verified', () => {
    const phone = { masked: '+91••••••4321', verified: true, primary: false };
    const email = { masked: 'r•••@example.com', verified: true, primary: true };
    const pending = { masked: 'n•••@example.com', verified: false, primary: false };
    expect(stepUpTarget([phone, email])).toBe(email);
    expect(stepUpTarget([pending, phone])).toBe(phone);
    expect(stepUpTarget([pending])).toBeUndefined();
    expect(kindWord('phone')).toBe('phone');
    expect(kindWord('email')).toBe('email');
  });

  it('has words for every code the flow can say', () => {
    for (const notice of [
      'invitation_accepted',
      'invitation_declined',
      'contact_added',
      'contact_removed',
    ]) {
      expect(noticeText(notice)).toBeTruthy();
    }
    for (const code of [
      'invitation_gone',
      'ALREADY_MEMBER',
      'STEP_UP_REQUIRED',
      'IDENTITY_IN_USE',
      'LAST_IDENTITY',
      'CONTACT_INVALID',
      'contact_value',
      'OTP_INVALID',
      'OTP_EXPIRED',
      'OTP_LOCKED',
    ]) {
      expect(errorText(code)).not.toBe(errorText('NO_SUCH_CODE'));
    }
  });
});
