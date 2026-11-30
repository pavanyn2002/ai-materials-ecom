// Referrals in the storefront (docs/design/growth.md §1, §3, §4, G1, G2; R2-02): a code as people
// type it, the code a `?ref=` link leaves in the middleware's cookie, the claim at sign-in or by
// hand and its answer in words, the terms and states in plain words, the link and message to
// share, and the components that show them.
import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The cookies the glue reads and clears, and the claims it sends, as the tests set them. */
const jar = new Map<string, string>();
const deleted: unknown[] = [];
const claims: { path: string; init: unknown }[] = [];
let answer: () => Promise<{ response: { status: number }; error?: unknown }> = async () => ({
  response: { status: 200 },
});
let query = new URLSearchParams();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    has: (name: string) => jar.has(name),
    delete: (options: { name: string }) => {
      deleted.push(options);
      jar.delete(options.name);
    },
  }),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => query }));
vi.mock('../src/lib/account/session', () => ({
  coreApi: () => ({
    POST: async (path: string, init: unknown) => {
      claims.push({ path, init });
      return answer();
    },
  }),
}));

/** The shipped `growth.referrals.claim_window_days`, the copy's default without a request. */
const REFERRAL_WINDOW_DAYS = 7;
/** The shipped `privacy.cookies.referral_days`: the proxy's lifetime until core-api answers. */
const REFERRAL_COOKIE_DAYS = 7;
const { REFERRAL_COOKIE, referralCode, referralFromUrl } =
  await import('../src/lib/account/referral-code');
const {
  claimOutcome,
  newestFirst,
  referralLede,
  referralLink,
  referralOutcome,
  referralOutcomes,
  referralStatus,
  referralStatusDetail,
  referralTermsLines,
  referralWho,
  shareMessage,
  whatsAppLink,
} = await import('../src/lib/account/referrals');
const { claimAsPerson, claimAsTradeAccount, claimKeptReferral, forgetReferral, keptReferral } =
  await import('../src/lib/account/referral-claim');
const { proxy } = await import('../src/proxy');
const { ReferralClaimForm, ReferralList, ReferralShare, ReferralTerms } =
  await import('../src/components/account/referral-view');
const { ReferralNotice } = await import('../src/components/account/referral-notice');
const { CopyButton } = await import('../src/components/account/copy-button');
type ReferralView = import('../src/lib/account/referrals').ReferralView;
type ReferralRow = import('../src/lib/account/referrals').ReferralRow;

const SITE = 'https://brand.example';
const CUSTOMER_TERMS: ReferralView['terms'] = {
  rewardPaise: '25000',
  minOrderPaise: '200000',
  points: null,
  qualifyingOrderPaise: '200000',
};
const TRADE_TERMS: ReferralView['terms'] = {
  rewardPaise: null,
  minOrderPaise: null,
  points: 250,
  qualifyingOrderPaise: '200000',
};
const row = (overrides: Partial<ReferralRow> = {}): ReferralRow => ({
  id: `rfl_${'A'.repeat(26)}`,
  kind: 'customer',
  status: 'attributed',
  createdAt: '2026-10-14T20:00:00.000Z',
  updatedAt: '2026-10-14T20:00:00.000Z',
  ...overrides,
});
const refusal = (code: string) => ({ error: { code, message: 'm', requestId: 'r' } });

beforeEach(() => {
  jar.clear();
  deleted.length = 0;
  claims.length = 0;
  answer = async () => ({ response: { status: 200 } });
  query = new URLSearchParams();
});

describe('a referral code', () => {
  it('is 8 capitals and digits from 2, trimmed and in capitals, else nothing', () => {
    expect(referralCode(' k7mp3qxa ')).toBe('K7MP3QXA');
    expect(referralCode('ABCDEFGH')).toBe('ABCDEFGH');
    for (const bad of [
      null,
      undefined,
      42,
      '',
      'K7MP3QX',
      'K7MP3QXAB',
      'K7MP-3QX',
      'K0MP3QXA',
      'K1MP3QXA',
      'ÉTÉ23456',
    ]) {
      expect(referralCode(bad)).toBeNull();
    }
  });

  it('comes from a page’s `?ref=`, except on the Trade page, which reads its own', () => {
    expect(referralFromUrl(new URL(`${SITE}/?ref=k7mp3qxa`))).toBe('K7MP3QXA');
    expect(referralFromUrl(new URL(`${SITE}/products/tile?ref=K7MP3QXA&sku=X`))).toBe('K7MP3QXA');
    expect(referralFromUrl(new URL(`${SITE}/products`))).toBeNull();
    expect(referralFromUrl(new URL(`${SITE}/?ref=nope`))).toBeNull();
    expect(referralFromUrl(new URL(`${SITE}/account/trade?ref=K7MP3QXA`))).toBeNull();
    expect(referralFromUrl(new URL(`${SITE}/account/trade/x?ref=K7MP3QXA`))).toBeNull();
    expect(referralFromUrl(new URL(`${SITE}/account/trader?ref=K7MP3QXA`))).toBe('K7MP3QXA');
  });

  it('is kept by the middleware for the days the privacy notice states, httpOnly and Lax', () => {
    const response = proxy(new NextRequest(`${SITE}/categories/tiles?ref=k7mp3qxa`));
    expect(response.cookies.get(REFERRAL_COOKIE)).toMatchObject({
      value: 'K7MP3QXA',
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: REFERRAL_COOKIE_DAYS * 86_400,
    });
    const local = proxy(new NextRequest('http://localhost:3000/?ref=K7MP3QXA'));
    expect(local.cookies.get(REFERRAL_COOKIE)?.secure).toBe(false);
  });

  it('is not kept when the link has none, a malformed one, or goes to the Trade page', () => {
    for (const path of ['/', '/?ref=', '/?ref=K7MP3QX!', '/account/trade?ref=K7MP3QXA']) {
      expect(proxy(new NextRequest(`${SITE}${path}`)).cookies.get(REFERRAL_COOKIE)).toBe(undefined);
    }
  });
});

describe('a claim’s answer', () => {
  it('joins a person or a trade account on success, the same code again included', () => {
    expect(claimOutcome(200, undefined, 'customer')).toBe('joined');
    expect(claimOutcome(200, undefined, 'trade')).toBe('joined_trade');
  });

  it('names each refusal (G1), and the wrong kind of code for each claimant', () => {
    expect(claimOutcome(409, refusal('REFERRAL_SELF'), 'customer')).toBe('self');
    expect(claimOutcome(409, refusal('REFERRAL_TAKEN'), 'customer')).toBe('taken');
    expect(claimOutcome(409, refusal('REFERRAL_EXISTING_ACCOUNT'), 'trade')).toBe('existing');
    expect(claimOutcome(409, refusal('REFERRAL_WRONG_KIND'), 'customer')).toBe('wrong_kind');
    expect(claimOutcome(409, refusal('REFERRAL_WRONG_KIND'), 'trade')).toBe('wrong_kind_trade');
    expect(claimOutcome(404, refusal('REFERRAL_UNKNOWN'), 'customer')).toBe('unknown');
  });

  it('reads a malformed code, an unknown one, core-api down, and anything else', () => {
    expect(claimOutcome(400, refusal('VALIDATION_FAILED'), 'customer')).toBe('format');
    expect(claimOutcome(404, undefined, 'customer')).toBe('unknown');
    expect(claimOutcome(503, refusal('REFERRALS_UNAVAILABLE'), 'customer')).toBe('unavailable');
    expect(claimOutcome(500, undefined, 'trade')).toBe('unavailable');
    expect(claimOutcome(401, refusal('UNAUTHENTICATED'), 'customer')).toBe('failed');
    expect(claimOutcome(409, refusal('REFERRAL_NOT_FOR_ORG'), 'trade')).toBe('failed');
  });

  it('is said in our words, as a notice when it worked and an alert when not', () => {
    expect(referralOutcome('joined', 'en')).toEqual({
      ok: true,
      text: referralOutcomes('en').joined.text,
    });
    expect(referralOutcome('joined_trade', 'en')?.ok).toBe(true);
    expect(referralOutcome('self', 'en')?.text).toContain('your own referral code');
    expect(referralOutcome('taken', 'en')?.text).toContain('only one counts');
    expect(referralOutcome('existing', 'en')?.text).toContain('used soon after joining');
    expect(referralOutcome('unknown', 'en')?.text).toContain('We do not know that referral code');
    expect(referralOutcome('wrong_kind', 'en')?.text).toContain('Trade page');
    for (const [code, outcome] of Object.entries(referralOutcomes('en'))) {
      expect(outcome.ok, code).toBe(code.startsWith('joined'));
      expect(outcome.text.length, code).toBeGreaterThan(20);
    }
    for (const unwritten of [undefined, null, '', 'toString', '<b>hi</b>']) {
      expect(referralOutcome(unwritten, 'en')).toBeNull();
    }
  });
});

describe('the claim from this device', () => {
  it('claims the link’s code once after sign-in and forgets it, whatever the answer', async () => {
    jar.set(REFERRAL_COOKIE, 'K7MP3QXA');
    answer = async () => ({ response: { status: 409 }, error: refusal('REFERRAL_SELF') });
    expect(await claimKeptReferral('tok')).toBe('self');
    expect(claims).toEqual([
      { path: '/v1/me/referral/claim', init: { body: { code: 'K7MP3QXA' } } },
    ]);
    expect(jar.has(REFERRAL_COOKIE)).toBe(false);
    expect(deleted).toEqual([{ name: REFERRAL_COOKIE, path: '/' }]);
    expect(await claimKeptReferral('tok')).toBeNull();
    expect(claims).toHaveLength(1);
  });

  it('drops a cookie that is not a code without claiming anything', async () => {
    jar.set(REFERRAL_COOKIE, 'not-a-code');
    expect(await keptReferral()).toBeNull();
    expect(await claimKeptReferral('tok')).toBeNull();
    expect(claims).toHaveLength(0);
    expect(jar.has(REFERRAL_COOKIE)).toBe(false);
    await forgetReferral();
    expect(deleted).toHaveLength(1);
  });

  it('never fails sign-in: core-api unreachable is an outcome too', async () => {
    answer = async () => {
      throw new Error('ECONNREFUSED');
    };
    expect(await claimAsPerson('tok', 'K7MP3QXA')).toBe('unavailable');
    expect(await claimAsTradeAccount('tok', `org_${'T'.repeat(26)}`, 'K7MP3QXA')).toBe(
      'unavailable',
    );
  });

  it('claims for the trade account the owner works in', async () => {
    const orgId = `org_${'T'.repeat(26)}`;
    expect(await claimAsTradeAccount('tok', orgId, 'K7MP3QXA')).toBe('joined_trade');
    expect(claims).toEqual([
      {
        path: '/v1/orgs/{orgId}/referral/claim',
        init: { params: { path: { orgId } }, body: { code: 'K7MP3QXA' } },
      },
    ]);
  });
});

describe('referrals in words', () => {
  it('names each state and what it means, for a friend or a business (§3)', () => {
    expect(
      (['attributed', 'qualified', 'rewarded', 'void'] as const).map(
        (s) => referralStatus(s, 'en').label,
      ),
    ).toEqual(['Joined', 'Order kept', 'Rewarded', 'Not eligible']);
    expect(referralStatusDetail('attributed', 'customer', 'en')).toMatch(
      /^Their first order counts/,
    );
    expect(referralStatusDetail('attributed', 'trade', 'en')).toMatch(/^Its first order counts/);
    expect(referralStatusDetail('qualified', 'customer', 'en')).toContain(
      'rewards are on their way',
    );
    expect(referralStatusDetail('qualified', 'trade', 'en')).toMatch(/^Its first order was kept/);
    expect(referralStatusDetail('rewarded', 'customer', 'en')).toBe(
      'You each have a coupon; we sent you yours.',
    );
    expect(referralStatusDetail('rewarded', 'trade', 'en')).toBe(
      'Both trade accounts have their points.',
    );
    expect(referralStatusDetail('void', 'customer', 'en')).toContain('earns nothing');
  });

  it('says when someone joined, never who, newest first without changing the list', () => {
    expect(referralWho(row(), 'en')).toBe('A friend who joined on 15 Oct 2026');
    expect(referralWho(row({ kind: 'trade' }), 'en')).toBe('A business who joined on 15 Oct 2026');
    const older = row({ id: 'rfl_old', createdAt: '2026-10-01T00:00:00.000Z' });
    const newer = row({ id: 'rfl_new', createdAt: '2026-10-16T00:00:00.000Z' });
    const list = [older, newer];
    expect(newestFirst(list).map((r) => r.id)).toEqual(['rfl_new', 'rfl_old']);
    expect(list.map((r) => r.id)).toEqual(['rfl_old', 'rfl_new']);
  });

  it('puts the programme’s terms in one line and in steps (G6: as core-api says them now)', () => {
    const customer = { kind: 'customer' as const, terms: CUSTOMER_TERMS };
    expect(referralLede(customer, 'en')).toBe(
      'When a friend joins with your code and keeps their first order of ₹2,000 or more, you each get ₹250 off a later order.',
    );
    const lines = referralTermsLines(customer, 'en');
    expect(lines[0]).toContain(`within ${REFERRAL_WINDOW_DAYS} days of joining`);
    expect(lines[1]).toBe(
      'Their first order of ₹2,000 or more counts once it is delivered and kept past its return window.',
    );
    expect(lines[2]).toBe(
      'Then you each get a single-use coupon for ₹250 off an order of ₹2,000 or more.',
    );
    expect(lines.join(' ')).toContain('coupon box');
    expect(lines.join(' ')).toContain('never cash');
    const bare = {
      kind: 'customer' as const,
      terms: { rewardPaise: null, minOrderPaise: null, points: null, qualifyingOrderPaise: null },
    };
    expect(referralLede(bare, 'en')).toBe(
      'When a friend joins with your code and keeps their first order, you each get a coupon.',
    );
    expect(referralTermsLines(bare, 'en').slice(1, 3)).toEqual([
      'Their first order counts once it is delivered and kept past its return window.',
      'Then you each get a single-use coupon.',
    ]);
    const noMinimum = {
      kind: 'customer' as const,
      terms: { ...CUSTOMER_TERMS, minOrderPaise: null },
    };
    expect(referralTermsLines(noMinimum, 'en')[2]).toBe(
      'Then you each get a single-use coupon for ₹250 off an order.',
    );
  });

  it('puts a trade account’s terms as points for each business', () => {
    const trade = { kind: 'trade' as const, terms: TRADE_TERMS };
    expect(referralLede(trade, 'en')).toBe(
      'Refer another business: when its first order is kept, each trade account gets 250 points.',
    );
    const lines = referralTermsLines(trade, 'en');
    expect(lines[0]).toContain(`within ${REFERRAL_WINDOW_DAYS} days of applying`);
    expect(lines[1]).toMatch(/^Its first order of ₹2,000 or more counts/);
    expect(lines[2]).toBe('Then each trade account gets 250 points.');
    const unset = { kind: 'trade' as const, terms: { ...TRADE_TERMS, points: null } };
    expect(referralLede(unset, 'en')).toContain('both trade accounts get points');
    expect(referralTermsLines(unset, 'en')[2]).toBe('Then both trade accounts get points.');
  });
});

describe('sharing a code', () => {
  it('links to the site with `?ref=`, and a trade code to the Trade page', () => {
    expect(referralLink(SITE, 'K7MP3QXA', 'customer')).toBe('https://brand.example/?ref=K7MP3QXA');
    expect(referralLink(`${SITE}/`, 'K7MP3QXA', 'customer')).toBe(
      'https://brand.example/?ref=K7MP3QXA',
    );
    expect(referralLink(SITE, 'TRADE234', 'trade')).toBe(
      'https://brand.example/account/trade?ref=TRADE234',
    );
  });

  it('writes the message in the platform’s name, with the code, the reward and the link', () => {
    const link = 'https://brand.example/?ref=K7MP3QXA';
    const view = { kind: 'customer' as const, terms: CUSTOMER_TERMS };
    expect(shareMessage({ brand: 'Brand', code: 'K7MP3QXA', link, view, locale: 'en' })).toBe(
      'Join me on Brand with my code K7MP3QXA: once your first order of ₹2,000 or more is delivered and kept, we each get ₹250 off. https://brand.example/?ref=K7MP3QXA',
    );
    expect(
      shareMessage({
        brand: 'Brand',
        code: 'K7MP3QXA',
        link,
        locale: 'en',
        view: { kind: 'customer', terms: { ...CUSTOMER_TERMS, qualifyingOrderPaise: null } },
      }),
    ).toContain('once your first order is delivered');
    expect(
      shareMessage({
        brand: 'Brand',
        code: 'K7MP3QXA',
        link,
        locale: 'en',
        view: { kind: 'customer', terms: { ...CUSTOMER_TERMS, rewardPaise: null } },
      }),
    ).toBe(`Join me on Brand with my code K7MP3QXA. ${link}`);
    const trade = { kind: 'trade' as const, terms: TRADE_TERMS };
    expect(
      shareMessage({ brand: 'Brand', code: 'TRADE234', link, view: trade, locale: 'en' }),
    ).toBe(
      `Open a trade account on Brand with our code TRADE234: once your first order is delivered and kept, we each get 250 points. ${link}`,
    );
    expect(
      shareMessage({
        brand: 'Brand',
        code: 'TRADE234',
        link,
        locale: 'en',
        view: { kind: 'trade', terms: { ...TRADE_TERMS, points: null } },
      }),
    ).toContain('we both get points');
  });

  it('opens WhatsApp with the message ready', () => {
    expect(whatsAppLink('Hi & ₹250 https://x.example/?ref=A')).toBe(
      'https://wa.me/?text=Hi%20%26%20%E2%82%B9250%20https%3A%2F%2Fx.example%2F%3Fref%3DA',
    );
  });
});

describe('the referral components', () => {
  const view: ReferralView = {
    code: 'K7MP3QXA',
    kind: 'customer',
    referrals: [],
    terms: CUSTOMER_TERMS,
  };

  it('shows the code, the link to copy and WhatsApp with the message', () => {
    const html = renderToStaticMarkup(
      <ReferralShare
        title="Your code"
        code="K7MP3QXA"
        link="https://brand.example/?ref=K7MP3QXA"
        message="Join me & save"
        kind="customer"
      />,
    );
    expect(html).toMatch(/<h2 id="customer-share-title"[^>]*>Your code<\/h2>/);
    expect(html).toMatch(/<p data-slot="referral-code"[^>]*>K7MP3QXA<\/p>/);
    expect(html).toContain(
      'readOnly="" spellCheck="false" value="https://brand.example/?ref=K7MP3QXA"',
    );
    expect(html).toContain('>Copy the link</button>');
    expect(html).toContain('href="https://wa.me/?text=Join%20me%20%26%20save"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain('data-slot="referral-lede"');
    const trade = renderToStaticMarkup(
      <ReferralShare
        title="Refer another business"
        lede="Each gets points."
        code="TRADE234"
        link="l"
        message="m"
        kind="trade"
      />,
    );
    expect(trade).toContain('id="trade-referral"');
    expect(trade).toMatch(/<p data-slot="referral-lede"[^>]*>Each gets points.<\/p>/);
  });

  it('lists how it works', () => {
    const html = renderToStaticMarkup(<ReferralTerms view={view} />);
    expect(html).toMatch(/<h2 id="customer-terms-title"[^>]*>How it works<\/h2>/);
    expect(html.match(/<li>/g)).toHaveLength(referralTermsLines(view, 'en').length);
  });

  it('lists the referrals as states only, newest first, or says none joined yet', () => {
    expect(renderToStaticMarkup(<ReferralList view={view} />)).toContain(
      'No one has joined with your code yet.',
    );
    expect(renderToStaticMarkup(<ReferralList view={{ ...view, kind: 'trade' }} />)).toContain(
      'No business has joined with your trade code yet.',
    );
    const html = renderToStaticMarkup(
      <ReferralList
        view={{
          ...view,
          referrals: [
            row({ id: 'rfl_a', status: 'void', createdAt: '2026-10-01T06:00:00.000Z' }),
            row({ id: 'rfl_b', status: 'rewarded', createdAt: '2026-10-16T06:00:00.000Z' }),
          ],
        }}
      />,
    );
    expect(html).toContain('Friends you referred');
    expect(html.indexOf('Rewarded')).toBeLessThan(html.indexOf('Not eligible'));
    expect(html).toContain('data-tone="done"');
    expect(html).toContain('A friend who joined on 16 Oct 2026');
    expect(html).toContain('It did not meet the programme’s rules');
  });

  it('takes a friend’s code, filled from a link when there was one', async () => {
    const action = async () => undefined;
    const empty = renderToStaticMarkup(
      <ReferralClaimForm action={action} kind="customer" defaultCode={null} />,
    );
    expect(empty).toContain('name="code"');
    expect(empty).toContain('value=""');
    expect(empty).toContain('maxLength="8"');
    expect(empty).toContain(`within ${REFERRAL_WINDOW_DAYS} days of joining`);
    const kept = renderToStaticMarkup(
      <ReferralClaimForm action={action} kind="trade" defaultCode="TRADE234" />,
    );
    expect(kept).toContain('value="TRADE234"');
    expect(kept).toContain(`within ${REFERRAL_WINDOW_DAYS} days of applying`);
  });

  it('says what became of a code on whichever account page sign-in returns to', () => {
    expect(renderToStaticMarkup(<ReferralNotice />)).toBe('');
    query = new URLSearchParams('referral=joined');
    const joined = renderToStaticMarkup(<ReferralNotice />);
    expect(joined).toContain('role="status"');
    expect(joined).toContain(referralOutcomes('en').joined.text);
    query = new URLSearchParams('referral=existing');
    const alert = renderToStaticMarkup(<ReferralNotice />);
    expect(alert).toContain('role="alert"');
    expect(alert).toContain('This account is older');
    query = new URLSearchParams('referral=<script>');
    expect(renderToStaticMarkup(<ReferralNotice />)).toBe('');
  });

  it('copies with a button that says so to screen readers', () => {
    const html = renderToStaticMarkup(<CopyButton text="x" label="Copy the link" />);
    expect(html).toMatch(/<button type="button" data-ds="true" class="[^"]+">/);
    expect(html).toContain('Copy the link');
    expect(html).toContain('<span class="sr-only" role="status"></span>');
  });
});
