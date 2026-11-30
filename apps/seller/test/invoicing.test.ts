// Business › Invoicing (docs/design/seller-invoicing.md §5; FG-06): the written authority's line for
// each state, when the banner shows, the onboarding step, the turnover bands' words and the form.
import { describe, expect, it } from 'vitest';
import {
  authorityBlocks,
  authorityLine,
  authorityText,
  authorityTodo,
  bandFrom,
  bandLabel,
  bannerBlocks,
  bannerOf,
  bannerShowsOn,
  einvoicingText,
  thresholdText,
  TURNOVER_BANDS,
  type AuthorityLine,
} from '../src/lib/invoicing';
import { onboardingSteps } from '../src/lib/onboarding';
import type { InvoicingAuthorityView, NetworkView } from '../src/lib/types';

const FIVE_CRORE = '5000000000';

const view = (over: Partial<InvoicingAuthorityView> = {}): InvoicingAuthorityView => ({
  terms: {
    required: true,
    honourEarlier: false,
    version: '2026-11-v1',
    text: 'Authority to issue tax invoices on our behalf.\n\nWe may withdraw it.',
    textSha256: 'a'.repeat(64),
    graceUntil: null,
  },
  status: 'missing',
  authorises: false,
  inGrace: false,
  latest: null,
  needed: true,
  partyKind: 'seller',
  history: [],
  einvoicing: { band: '5cr_to_10cr', declaredAt: null, applies: true, thresholdPaise: FIVE_CRORE },
  ...over,
});

describe('the authority’s line', () => {
  it('names each state, which ask the owner to act, and which stop invoices now', () => {
    const cases: [InvoicingAuthorityView, AuthorityLine, boolean, boolean][] = [
      [view(), 'missing', true, true],
      [view({ status: 'current', authorises: true }), 'current', false, false],
      [view({ status: 'revoked' }), 'revoked', true, true],
      // A withdrawal stops invoices even while not required.
      [
        view({ status: 'revoked', terms: { ...view().terms, required: false } }),
        'revoked',
        true,
        true,
      ],
      [view({ status: 'outdated' }), 'outdated', true, true],
      [view({ status: 'outdated', authorises: true }), 'outdatedHonoured', true, false],
      [view({ authorises: true, inGrace: true }), 'grace', true, false],
      [
        view({ terms: { ...view().terms, required: false }, authorises: true }),
        'notRequired',
        false,
        false,
      ],
      [view({ needed: false }), 'notNeeded', false, false],
    ];
    for (const [v, line, todo, blocks] of cases) {
      expect([authorityLine(v), authorityTodo(line), authorityBlocks(line)]).toEqual([
        line,
        todo,
        blocks,
      ]);
      expect(authorityText(v).length).toBeGreaterThan(10);
    }
    expect(
      authorityText(
        view({
          inGrace: true,
          authorises: true,
          terms: { ...view().terms, graceUntil: '2027-01-31' },
        }),
      ),
    ).toContain('Accept it by 31 Jan 2027.');
    expect(
      authorityText(view({ status: 'outdated', latest: { version: '2026-10-v1' } as never })),
    ).toContain('2026-10-v1');
  });
});

describe('the banner on every page', () => {
  it('shows while the authority waits or the band is not given, else not', () => {
    expect(bannerOf(view())).toMatch(/written authority/);
    expect(bannerOf(view({ status: 'revoked' }))).toMatch(/withdrew/);
    expect(
      bannerOf(
        view({
          inGrace: true,
          authorises: true,
          terms: { ...view().terms, graceUntil: '2027-01-31' },
        }),
      ),
    ).toContain('by 31 Jan 2027.');
    const settled = view({ status: 'current', authorises: true });
    expect(bannerOf(settled)).toBeNull();
    expect(
      bannerOf({ ...settled, einvoicing: { ...settled.einvoicing, band: null, applies: false } }),
    ).toMatch(/turnover band/);
    expect(bannerOf(view({ needed: false }))).toBeNull();
    expect(bannerOf(null)).toBeNull();
  });

  it('stops dispatch only while the authority is missing, outdated or withdrawn', () => {
    expect(bannerBlocks(view())).toBe(true);
    expect(bannerBlocks(view({ status: 'revoked' }))).toBe(true);
    expect(bannerBlocks(view({ inGrace: true, authorises: true }))).toBe(false);
    const settled = view({ status: 'current', authorises: true });
    expect(
      bannerBlocks({
        ...settled,
        einvoicing: { ...settled.einvoicing, band: null, applies: false },
      }),
    ).toBe(false);
    expect(bannerBlocks(view({ needed: false }))).toBe(false);
    expect(bannerBlocks(null)).toBe(false);
  });

  it('shows on the overview and Invoicing, and on order pages only while dispatch is stopped', () => {
    expect(bannerShowsOn('/', false)).toBe(true);
    expect(bannerShowsOn('/invoicing', false)).toBe(true);
    expect(bannerShowsOn('/offers', false)).toBe(false);
    expect(bannerShowsOn('/listings/upload', true)).toBe(false);
    expect(bannerShowsOn('/orders', false)).toBe(false);
    expect(bannerShowsOn('/orders', true)).toBe(true);
    expect(bannerShowsOn('/orders/abc', true)).toBe(true);
    expect(bannerShowsOn('/queue', true)).toBe(true);
    expect(bannerShowsOn('/ordersx', true)).toBe(false);
  });
});

describe('the onboarding step', () => {
  const network = { party: { status: 'verified' } } as unknown as NetworkView;
  const step = (authority: InvoicingAuthorityView | null) =>
    onboardingSteps({ network, locations: [], categories: [], authority }).find(
      (s) => s.key === 'authority',
    );

  it('asks for the authority, then shows it done, and blocked once withdrawn', () => {
    expect(step(view())).toMatchObject({ state: 'todo', href: '/invoicing#invoicing-authority' });
    expect(step(view({ status: 'current', authorises: true }))).toMatchObject({
      state: 'done',
      detail: 'Accepted, version 2026-11-v1.',
    });
    expect(step(view({ status: 'revoked' }))?.state).toBe('blocked');
    expect(step(null)?.state).toBe('later');
  });
});

describe('the turnover band', () => {
  it('reads only a known band from the form, and says what it means', () => {
    const form = (value: string) => {
      const f = new FormData();
      f.set('turnoverBand', value);
      return f;
    };
    expect(bandFrom(form('10cr_to_20cr'))).toBe('10cr_to_20cr');
    expect(bandFrom(form('a lot'))).toBeNull();
    expect(TURNOVER_BANDS).toHaveLength(7);
    expect(bandLabel('5cr_to_10cr')).toBe('More than ₹5 crore, up to ₹10 crore');
    expect(bandLabel(null)).toBe('Not given yet');
    expect(thresholdText(FIVE_CRORE)).toBe('₹5 crore');
    expect(einvoicingText(view().einvoicing)).toMatch(/IRN and QR code/);
    expect(
      einvoicingText({
        band: 'upto_5cr',
        declaredAt: null,
        applies: false,
        thresholdPaise: FIVE_CRORE,
      }),
    ).toMatch(/need no IRN/);
    expect(
      einvoicingText({ band: null, declaredAt: null, applies: false, thresholdPaise: FIVE_CRORE }),
    ).toMatch(/Tell us/);
  });
});
