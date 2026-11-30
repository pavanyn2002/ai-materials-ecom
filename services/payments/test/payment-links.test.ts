// Payment links (docs/design/invoices-and-tax.md I6; compliance note §5.2): only for activated
// payees, a paid link opens an ordinary held hold, and its money goes only to the link's payee.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { activePayee, balance, releaseHold, VENDOR, VENDOR_9_5, WORKED } from './fixtures';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const body = {
  payeeRef: VENDOR,
  amountPaise: '11800000',
  purposeRef: 'offline-job-17',
  description: 'Kitchen tiling, Indiranagar',
};
const createLink = (token = 'finance-1', overrides: Partial<typeof body> = {}) =>
  h.client(token).POST('/v1/payment-links', { body: { ...body, ...overrides } });

async function paidLink() {
  await activePayee(h);
  const link = (await createLink()).data;
  expect(link?.status).toBe('created');
  // The mock aggregator outlives each test's database reset: find this test's link by its id.
  const providerLinkRef = [...h.provider.links.entries()].find(
    ([, value]) => value.linkId === link?.id,
  )?.[0] as string;
  const paid = {
    type: 'payment_link.paid' as const,
    providerLinkRef,
    providerOrderRef: 'order_link_0001',
    providerPaymentRef: 'pay_link_0001',
    amountPaise: '11800000',
    method: 'upi',
  };
  expect((await h.webhook(paid)).outcome).toBe('processed');
  return { link, paid };
}

describe('creating links', () => {
  it('refuses payees without an active payout account, and callers without permission', async () => {
    expect((await createLink()).error?.error.code).toBe('SUBMERCHANT_NOT_ACTIVE');
    await activePayee(h);
    expect((await createLink('support')).response.status).toBe(403);
    expect((await createLink('finance-1', { amountPaise: '0' })).response.status).toBe(400);
    const link = await createLink();
    expect(link.data).toMatchObject({ payeeRef: VENDOR, status: 'created', holdId: null });
    expect(link.data?.shortUrl).toMatch(/^https:\/\/pay\.mock\.example\/plink_mock_/);
  });
});

describe('paid links', () => {
  it('open a held hold for the payee, once, whatever the aggregator repeats', async () => {
    const { link, paid } = await paidLink();
    const after = (
      await h
        .client('finance-1')
        .GET('/v1/payment-links/{linkId}', { params: { path: { linkId: link?.id ?? '' } } })
    ).data;
    expect(after?.status).toBe('paid');
    const hold = (
      await h
        .client('finance-1')
        .GET('/v1/holds/{holdId}', { params: { path: { holdId: after?.holdId ?? '' } } })
    ).data;
    expect(hold).toMatchObject({
      status: 'held',
      purpose: 'payment_link',
      customerRef: link?.id,
      amount: { amountPaise: '11800000' },
    });
    expect(await balance(h, 'funds_at_pa')).toBe(11_800_000n);

    // A redelivery and the aggregator's own capture event for the same payment change nothing.
    await h.webhook(paid);
    await h.webhook({
      type: 'payment.captured',
      providerOrderRef: paid.providerOrderRef,
      providerPaymentRef: paid.providerPaymentRef,
      amountPaise: paid.amountPaise,
    });
    expect(await balance(h, 'funds_at_pa')).toBe(11_800_000n);
  });

  it('release only to the link payee, with the usual deductions and invoices', async () => {
    const { link } = await paidLink();
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const holdId =
      (
        await h
          .client('finance-1')
          .GET('/v1/payment-links/{linkId}', { params: { path: { linkId: link?.id ?? '' } } })
      ).data?.holdId ?? '';
    const wrong = await releaseHold(h, 'svc-projects', holdId, {
      ...WORKED,
      payeeRef: VENDOR_9_5,
      gstClassification: 'unregistered',
      supplyTaxablePaise: undefined,
    } as never);
    expect(wrong.error?.error.code).toBe('LINK_PAYEE_MISMATCH');
    const right = await releaseHold(h, 'svc-projects', holdId, WORKED);
    expect(right.response.status).toBe(200);
    const invoices = (
      await h.client('finance-1').GET('/v1/invoices', { params: { query: { holdId } } })
    ).data?.invoices;
    expect(invoices?.map((i) => i.kind)).toEqual(['commission']);
  });
});
