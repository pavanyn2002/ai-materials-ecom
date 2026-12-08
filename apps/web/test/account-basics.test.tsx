// The customer area's shared rules without Next.js running (public-site.md W4, W5): money and
// dates in words, notices and errors by code, safe return paths, the checkout and signing
// hand-offs, the request forms and the self-refreshing status line. Every product has them; the
// project home's sections are in account.test.tsx.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const { AutoRefresh } = await import('../src/components/account/auto-refresh');
const format = await import('../src/lib/account/format');
const messages = await import('../src/lib/account/messages');
const paths = await import('../src/lib/account/paths');
const { checkoutPath, signingPath } = await import('../src/lib/account/checkout');
const forms = await import('../src/lib/account/forms');

const ID = (prefix: string, n = 1) => `${prefix}_${String(n).padStart(26, '0')}`;
const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

describe('money, dates and states in words', () => {
  it('writes paise as rupees the Indian way, exactly', () => {
    expect(format.rupees('12000000')).toBe('₹1,20,000');
    expect(format.rupees(531050n)).toBe('₹5,310.50');
    expect(format.rupees('-4000000')).toBe('−₹40,000');
    expect(format.rupees('99')).toBe('₹0.99');
    expect(format.rupees('123456789012345678')).toBe('₹1,23,45,67,89,01,23,456.78');
  });

  it('says dates in India Standard Time', () => {
    expect(format.day('2026-10-14T20:00:00.000Z')).toBe('15 Oct 2026');
    expect(format.moment('2026-10-15T11:00:00.000Z')).toMatch(/15 Oct.*4:30\s?pm/i);
    expect(format.calendarDay('2026-10-15')).toBe('15 Oct 2026');
    expect(format.istToday(new Date('2026-10-14T19:00:00.000Z'))).toBe('2026-10-15');
  });

  it('moves the money track one step per state', () => {
    expect(format.moneyStep('pending')).toBe(0);
    expect(format.moneyStep('funding')).toBe(1);
    for (const s of ['funded', 'completed', 'approved', 'issue', 'settling', 'refunding']) {
      expect(format.moneyStep(s)).toBe(2);
    }
    expect(format.milestoneStatus('settling', 'en')?.label).toBe(
      'Settled in part: some of your money is on its way back, the rest goes to the contractor',
    );
    expect(format.moneyStep('released')).toBe(3);
    expect(format.SERVICE_FALLBACK('false_ceiling')).toBe('False ceiling');
  });
});

describe('notices and errors by code (W5)', () => {
  it('turns codes into fixed words, and unknown codes into the generic error', () => {
    const generic = 'That did not work; try again.';
    expect(messages.noticeText('signed', 'en')).toBe('You have signed the contract.');
    expect(messages.noticeText('<script>', 'en')).toBeUndefined();
    expect(messages.noticeText('__proto__', 'en')).toBeUndefined();
    expect(messages.errorText('__proto__', 'en')).toBe(generic);
    expect(messages.errorText('constructor', 'en')).toBe(generic);
    expect(messages.noticeText(undefined, 'en')).toBeUndefined();
    expect(messages.errorText('SLOT_TAKEN', 'en')).toContain('just taken');
    expect(messages.errorText('WHATEVER', 'en')).toBe(generic);
    expect(messages.errorText(undefined, 'en')).toBeUndefined();
  });

  it('keeps only well-formed API codes for the URL', () => {
    expect(messages.errorCode({ error: { code: 'SLOT_TAKEN' } })).toBe('SLOT_TAKEN');
    expect(messages.errorCode({ error: { code: 'not a code' } })).toBe('GENERIC');
    expect(messages.errorCode(undefined)).toBe('GENERIC');
  });
});

describe('return paths (W4)', () => {
  it('returns only into the customer area, with ids in the query at most', () => {
    expect(paths.safeNext('/account/jobs/new?quote=pkq_1&address=adr_2')).toBe(
      '/account/jobs/new?quote=pkq_1&address=adr_2',
    );
    for (const bad of [
      'https://evil.example/account/',
      '//evil.example',
      '/account//evil.example',
      '/account/x?q=<b>',
      '/elsewhere',
      undefined,
    ]) {
      expect(paths.safeNext(bad)).toBe('/account/projects');
    }
    expect(paths.safeNext('/account/jobs/new?package=x&city=New+Delhi')).toBe(
      '/account/jobs/new?package=x&city=New+Delhi',
    );
    expect(paths.returnPath('/account/jobs/qjb_1')).toBe('/account/jobs/qjb_1');
    expect(paths.returnPath('/account/jobs?x=1')).toBe('/account/projects');
    expect(paths.returnPath(null)).toBe('/account/projects');
  });

  it('returns to the cart or the shop page the visitor signed in from', () => {
    for (const good of [
      '/cart',
      '/cart?cart=sample_removed',
      '/products',
      '/products/vitrified-floor-tile',
      '/products/vitrified-floor-tile?sku=TIL-800&quantity=4',
      '/categories/tiles',
      '/search?q=cement+50kg',
      '/compare',
    ]) {
      expect(paths.safeNext(good)).toBe(good);
    }
    expect(paths.signInPath('/cart')).toBe('/account/sign-in?next=%2Fcart');
  });

  it('refuses anything that could leave the site or carry text into a page', () => {
    for (const bad of [
      '//evil.example',
      '/\\evil.example',
      '\\\\evil.example',
      '/cart?next=http://x',
      '/cart?next=//evil.example',
      '/cart/../account',
      '/cart//evil.example',
      '/cart\\@evil.example',
      '/cart#//evil.example',
      '/cart?cart=<script>',
      '/cart?a=b c',
      '/cart\n',
      '/cart\n/evil',
      '/products/../../evil',
      '/products/Tile_One',
      '/products/a/b',
      '/products/tile?x=javascript:alert(1)',
      '/products/tile?back=https://evil.example',
      '/products//evil.example',
      'javascript:alert(1)',
      'http://evil.example/cart',
      'cart',
      ' /cart',
      '/cartx',
      '/pay/x',
      `/cart?${'a'.repeat(700)}`,
      '',
      null,
    ]) {
      expect(paths.safeNext(bad)).toBe('/account/projects');
    }
  });

  it('adds a notice and builds the sign-in link', () => {
    expect(paths.withNotice('/account/jobs/1', 'paid')).toBe('/account/jobs/1?notice=paid');
    expect(paths.withNotice('/account/jobs/1?a=b', 'paid')).toBe('/account/jobs/1?a=b&notice=paid');
    expect(paths.signInPath('/account/jobs/new?quote=pkq_1')).toBe(
      '/account/sign-in?next=%2Faccount%2Fjobs%2Fnew%3Fquote%3Dpkq_1',
    );
  });
});

describe('checkout and signing hand-offs', () => {
  it('opens the mock aggregator with the amount and the way back', () => {
    const path = checkoutPath(
      { provider: 'mock', orderRef: 'order_mock_7', amountPaise: '106200' },
      '/account/jobs/qjb_1',
    );
    expect(path).toBe('/pay/mock/order_mock_7?amount=106200&return=%2Faccount%2Fjobs%2Fqjb_1');
    expect(checkoutPath({ provider: 'mock', orderRef: 'order_mock_7' }, '/a')).toContain(
      'amount=&',
    );
    expect(checkoutPath({ provider: 'razorpay', orderId: 'order_1' }, '/a')).toBeNull();
    expect(checkoutPath({ provider: 'mock', orderRef: '../x' }, '/a')).toBeNull();
    expect(checkoutPath(null, '/a')).toBeNull();
  });

  it('sends a signer to the mock on our site with a way back, or to the provider as it is', () => {
    expect(
      signingPath(
        'http://localhost:3000/sign/env_1/customer',
        'http://localhost:3000',
        '/account/projects/p',
      ),
    ).toBe('/sign/env_1/customer?return=%2Faccount%2Fprojects%2Fp');
    expect(signingPath('https://sign.example/x?y=1', 'http://localhost:3000', '/a')).toBe(
      'https://sign.example/x?y=1',
    );
  });
});

describe('the request forms', () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [k, v] of Object.entries(fields)) data.set(k, v);
    return data;
  };
  const request = {
    serviceCode: 'tiling',
    scope: 'Retile the kitchen floor.',
    budgetBand: '1l_3l',
    timeline: 'now',
    propertyType: 'apartment',
    attempt: '00000000-0000-4000-8000-000000000001',
  };

  it('reads a request, naming a short description apart from other mistakes', () => {
    expect(forms.parseProjectRequest(form(request))).toMatchObject({ ok: true });
    expect(forms.parseProjectRequest(form({ ...request, scope: 'short' }))).toEqual({
      ok: false,
      error: 'scope',
    });
    expect(forms.parseProjectRequest(form({ ...request, timeline: 'never' }))).toEqual({
      ok: false,
      error: 'form',
    });
  });

  it('takes a saved address id, or a complete new address', () => {
    expect(forms.chosenAddressId(form({ addressId: ID('adr') }))).toBe(ID('adr'));
    expect(forms.chosenAddressId(form({ addressId: 'new' }))).toBeNull();
    const address = {
      line1: '7, 2nd Main',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560038',
      contactName: 'Asha Rao',
    };
    expect(forms.parseNewAddress(form(address))).toMatchObject({ ok: true });
    expect(forms.parseNewAddress(form({ ...address, pincode: '012345' }))).toEqual({
      ok: false,
      error: 'address',
    });
  });
});

describe('a step that finishes elsewhere', () => {
  it('says the page updates by itself', () => {
    expect(html(<AutoRefresh />)).toContain('updates by itself');
  });
});
