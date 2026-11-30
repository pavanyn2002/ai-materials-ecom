// The buyer's delivery codes on a supplier's own delivery (docs/design/own-delivery.md D1–D5, §6,
// FG-14): each delivery's six digits shown in groups of three, a locked code shown without digits,
// a new one asked through the server action, nothing shown when the buyer's policy is off; the
// catalogue says the same in every language. The session and core-api are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('../src/lib/account/session', () => ({
  requireCustomer: async () => ({ token: 't' }),
  coreApi: () => ({ POST: fake.post }),
}));

const { OrderDeliveryCodes } = await import('../src/components/account/order-delivery-codes');
const { renewDeliveryCode } =
  await import('../src/app/account/(signed-in)/orders/delivery-code-actions');
const { deliveryCodeNotice, renewNotice, spaced } =
  await import('../src/lib/account/delivery-codes');
const { accountDeliveryCodes } = await import('../src/i18n/messages/account-delivery-codes');

const CHECKOUT = 'chk_01M4T000000000000000000001';
const ORDER = 'mto_01M4T000000000000000000001';
const PART = 'odp_01M4T000000000000000000001';
const code = (over: Record<string, unknown> = {}) => ({
  targetId: PART,
  seq: 2,
  state: 'active' as const,
  code: '482913',
  attemptsLeft: 5,
  issuesLeft: 4,
  confirmedAt: null,
  ...over,
});
const render = (view: Parameters<typeof OrderDeliveryCodes>[0]['view']) =>
  renderToStaticMarkup(
    <OrderDeliveryCodes checkoutId={CHECKOUT} orderId={ORDER} view={view} notice={null} />,
  );

describe('the buyer’s delivery codes', () => {
  beforeEach(() => fake.post.mockReset());

  it('shows each delivery’s code in groups of three, with a way to ask a new one', () => {
    const html = render({ policy: 'required', codes: [code()] });
    expect(html).toContain('482 913');
    expect(html).toContain('For part 2');
    expect(html).toContain('This order is not handed over without the code.');
    expect(html).toContain(`name="targetId" value="${PART}"`);
    expect(spaced('000111')).toBe('000 111');
  });

  it('hides a locked code’s digits, and shows nothing when the policy is off or nothing waits', () => {
    const locked = render({
      policy: 'optional',
      codes: [code({ state: 'locked', code: null, seq: null, targetId: ORDER })],
    });
    expect(locked).toContain('Too many wrong codes');
    expect(locked).toContain('For the whole order');
    expect(locked).not.toMatch(/\d{3} \d{3}/);
    expect(render({ policy: 'off', codes: [code()] })).toBe('');
    expect(render({ policy: 'optional', codes: [] })).toBe('');
    expect(render(null)).toBe('');
  });

  it('asks a new code for the delivery named, and says what came of it', async () => {
    fake.post.mockResolvedValue({ data: { state: 'active' } });
    const form = new FormData();
    form.set('checkoutId', CHECKOUT);
    form.set('orderId', ORDER);
    form.set('targetId', PART);
    await expect(renewDeliveryCode(form)).rejects.toThrow('deliveryCode=renewed');
    expect(fake.post).toHaveBeenCalledWith(
      '/v1/checkouts/{id}/orders/{orderId}/delivery-codes/{targetId}/renew',
      { params: { path: { id: CHECKOUT, orderId: ORDER, targetId: PART } } },
    );
    fake.post.mockResolvedValue({ error: { error: { code: 'DELIVERY_CODE_LIMIT' } } });
    await expect(renewDeliveryCode(form)).rejects.toThrow('deliveryCode=limit');
    form.set('targetId', 'hov_1');
    fake.post.mockReset();
    await expect(renewDeliveryCode(form)).rejects.toThrow(`redirect /account/orders/${CHECKOUT}`);
    expect(fake.post).not.toHaveBeenCalled();
    expect(renewNotice('OTHER')).toBe('failed');
    expect(deliveryCodeNotice('renewed')).toBe('renewed');
    expect(deliveryCodeNotice('nonsense')).toBeNull();
  });

  it('says the same in every language', () => {
    const keys = (lang: 'en' | 'hi' | 'kn') => Object.keys(accountDeliveryCodes[lang]).sort();
    expect(keys('hi')).toEqual(keys('en'));
    expect(keys('kn')).toEqual(keys('en'));
  });
});
