// The customer's privacy page (compliance.md §6, K5): the notice agreed to and whether it changed,
// marketing on or off with one tap, and the way to ask about their data.
import { PRIVACY_NOTICE_VERSION } from '@platform/contracts/policies';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/account/(signed-in)/privacy/actions', () => ({
  setMarketing: async () => undefined,
  setAnalytics: async () => undefined,
  setPersonalisation: async () => undefined,
}));

const { privacyFacts } = await import('../src/lib/account/privacy');
const { PrivacyView } = await import('../src/components/account/privacy-view');

const consent = (
  purpose: string,
  granted: boolean,
  over: Partial<{ noticeVersion: string; givenAt: string; withdrawnAt: string | null }> = {},
) => ({
  purpose,
  granted,
  noticeVersion: over.noticeVersion ?? PRIVACY_NOTICE_VERSION,
  givenAt: over.givenAt ?? '2026-10-16T06:00:00.000Z',
  withdrawnAt: over.withdrawnAt ?? null,
});

describe('the privacy page', () => {
  it('reads the notice agreed to and the marketing choice from Identity', () => {
    const facts = privacyFacts([
      consent('account', true),
      consent('marketing', false, { withdrawnAt: '2026-10-17T06:00:00.000Z' }),
    ]);
    expect(facts).toEqual({
      notice: { version: PRIVACY_NOTICE_VERSION, givenAt: '2026-10-16T06:00:00.000Z' },
      noticeChanged: false,
      marketing: { granted: false, at: '2026-10-17T06:00:00.000Z' },
      analytics: { granted: false, at: null },
      personalisation: { granted: false, at: null },
    });
    // The shop's analytics (storefront.md SF9) are their own choice.
    expect(privacyFacts([consent('analytics', true)]).analytics).toEqual({
      granted: true,
      at: '2026-10-16T06:00:00.000Z',
    });
    expect(
      privacyFacts([consent('account', true, { noticeVersion: '2026-01-v1' })]).noticeChanged,
    ).toBe(true);
    expect(privacyFacts([]).notice).toBeNull();
  });

  it('offers the other choice', () => {
    const off = renderToStaticMarkup(
      <PrivacyView facts={privacyFacts([consent('account', true)])} />,
    );
    expect(off).toContain(`You agreed to version ${PRIVACY_NOTICE_VERSION} on 16 Oct 2026.`);
    expect(off).toContain('You get no offers or news from us.');
    expect(off).toContain('Send me offers and news');
    expect(off).toContain('name="granted" value="yes"');
    const on = renderToStaticMarkup(
      <PrivacyView facts={privacyFacts([consent('account', true), consent('marketing', true)])} />,
    );
    expect(on).toContain('Stop offers and news');
    expect(off).toContain('Count what I do in the shop');
    const counted = renderToStaticMarkup(
      <PrivacyView facts={privacyFacts([consent('account', true), consent('analytics', true)])} />,
    );
    expect(counted).toContain('Stop counting');
    expect(counted).toContain('never the words you type or your PIN code (since 16 Oct 2026)');
    expect(on).toContain('name="granted" value="no"');
  });
});

describe('the personalisation choice (style-quiz.md ST3)', () => {
  it('reads it from Identity and offers the other choice', () => {
    const on = privacyFacts([consent('account', true), consent('personalisation', true)]);
    expect(on.personalisation).toEqual({ granted: true, at: '2026-10-16T06:00:00.000Z' });
    const shown = renderToStaticMarkup(<PrivacyView facts={on} />);
    expect(shown).toContain('Your boards and delivered orders help order collections');
    expect(shown).toContain('Stop using my boards and orders');
    expect(shown).toContain('href="/account/style"');
    const off = renderToStaticMarkup(
      <PrivacyView facts={privacyFacts([consent('account', true)])} />,
    );
    expect(off).toContain('Only your style quiz answers order collections for you.');
    expect(off).toContain('Use my boards and orders');
  });
});
