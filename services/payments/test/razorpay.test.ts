import { createHmac } from 'node:crypto';
import { isAppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import {
  RAZORPAY_EVENT_ID_HEADER,
  RAZORPAY_SIGNATURE_HEADER,
  RazorpayProvider,
  toProviderEvent,
  toSettlementLines,
} from '../src/providers/razorpay';
import { ProviderUnavailableError } from '../src/providers/types';

const SECRET = 'razorpay-webhook-secret-test';

interface Call {
  method: string;
  url: string;
  body: unknown;
  headers: Record<string, string>;
}

/** A fake Razorpay API: answers by `METHOD path` prefix and records every call. */
function fakeApi(routes: Record<string, { status?: number; body: unknown }[]>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const path = url.replace('https://api.razorpay.com', '');
    const key = Object.keys(routes).find((k) => `${init.method} ${path}`.startsWith(k));
    calls.push({
      method: init.method ?? 'GET',
      url: path,
      body: init.body ? JSON.parse(init.body as string) : undefined,
      headers: init.headers as Record<string, string>,
    });
    const queue = key ? routes[key] : undefined;
    const next = queue && queue.length > 1 ? queue.shift() : queue?.[0];
    if (!next) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  }) as typeof fetch;
  const provider = new RazorpayProvider({
    keyId: 'rzp_test_key',
    keySecret: 'secret',
    webhookSecret: SECRET,
    fetch: fetchImpl,
  });
  return { provider, calls };
}

function signed(body: unknown, eventId = 'evt_1') {
  const raw = Buffer.from(JSON.stringify(body));
  const signature = createHmac('sha256', SECRET).update(raw).digest('hex');
  return {
    raw,
    headers: { [RAZORPAY_SIGNATURE_HEADER]: signature, [RAZORPAY_EVENT_ID_HEADER]: eventId },
  };
}

const verify = (body: unknown) => {
  const { provider } = fakeApi({});
  const { raw, headers } = signed(body);
  const result = provider.verifyWebhook(raw, headers);
  if (!result.valid) throw new Error(result.reason);
  return result.event;
};

describe('Razorpay webhooks', () => {
  it('maps captures, refunds, transfers and linked-account activation', () => {
    expect(
      verify({
        event: 'payment.captured',
        payload: {
          payment: { entity: { id: 'pay_1', order_id: 'order_1', amount: 500, method: 'upi' } },
        },
      }),
    ).toEqual({
      type: 'payment.captured',
      providerOrderRef: 'order_1',
      providerPaymentRef: 'pay_1',
      amountPaise: '500',
      method: 'upi',
    });
    expect(
      verify({
        event: 'refund.processed',
        payload: { refund: { entity: { id: 'rfnd_1', notes: { refund_id: 'rf_1' } } } },
      }),
    ).toEqual({ type: 'refund.processed', providerRefundRef: 'rfnd_1', refundId: 'rf_1' });
    expect(
      verify({
        event: 'transfer.processed',
        payload: { transfer: { entity: { id: 'trf_1', notes: { payout_id: 'pay_x' } } } },
      }),
    ).toEqual({ type: 'transfer.settled', providerTransferRef: 'trf_1', payoutId: 'pay_x' });
    expect(
      verify({
        event: 'transfer.failed',
        payload: { transfer: { entity: { id: 'trf_2', error: { code: 'BAD_ACCOUNT' } } } },
      }),
    ).toMatchObject({ type: 'transfer.failed', failureCode: 'BAD_ACCOUNT' });
    expect(verify({ event: 'product.route.activated', account_id: 'acc_1' })).toEqual({
      type: 'submerchant.updated',
      providerAccountRef: 'acc_1',
      status: 'activated',
    });
    expect(verify({ event: 'order.paid' })).toEqual({ type: 'ignored', rawType: 'order.paid' });
  });

  it('maps failures and fills gaps in sparse payloads', () => {
    expect(
      verify({
        event: 'payment.failed',
        payload: { payment: { entity: { id: 'pay_2', order_id: 'order_2', error_code: 'BAD' } } },
      }),
    ).toEqual({
      type: 'payment.failed',
      providerOrderRef: 'order_2',
      providerPaymentRef: 'pay_2',
      failureCode: 'BAD',
    });
    expect(verify({ event: 'payment.failed', payload: {} })).toMatchObject({
      failureCode: 'unknown',
      providerOrderRef: '',
    });
    expect(
      verify({ event: 'refund.failed', payload: { refund: { entity: { id: 'rfnd_2' } } } }),
    ).toEqual({
      type: 'refund.failed',
      providerRefundRef: 'rfnd_2',
      refundId: undefined,
      failureCode: 'refund_failed',
    });
    expect(verify({ event: 'transfer.failed', payload: {} })).toMatchObject({
      failureCode: 'transfer_failed',
    });
    expect(verify({ event: 'product.route.needs_clarification', account_id: 'acc_2' })).toEqual({
      type: 'submerchant.updated',
      providerAccountRef: 'acc_2',
      status: 'needs_clarification',
    });
    expect(verify({})).toEqual({ type: 'ignored', rawType: '' });
  });

  it('refuses a bad signature or a missing event id', () => {
    const { provider } = fakeApi({});
    const { raw, headers } = signed({ event: 'payment.captured' });
    expect(provider.verifyWebhook(Buffer.from(`${raw}x`), headers)).toEqual({
      valid: false,
      reason: 'bad_signature',
    });
    expect(
      provider.verifyWebhook(raw, {
        [RAZORPAY_SIGNATURE_HEADER]: headers[RAZORPAY_SIGNATURE_HEADER],
      }),
    ).toEqual({ valid: false, reason: 'missing_event_id' });
    expect(provider.verifyWebhook(raw, {})).toEqual({ valid: false, reason: 'missing_signature' });
  });
});

describe('Razorpay API calls', () => {
  it('creates an order with checkout parameters', async () => {
    const { provider, calls } = fakeApi({ 'POST /v1/orders': [{ body: { id: 'order_9' } }] });
    const order = await provider.createOrder({
      intentId: 'pi_1',
      amountPaise: 1_000n,
      customerRef: 'usr_1',
    });
    expect(order).toEqual({
      providerOrderRef: 'order_9',
      checkout: {
        provider: 'razorpay',
        key: 'rzp_test_key',
        orderId: 'order_9',
        amountPaise: '1000',
        currency: 'INR',
      },
    });
    expect(calls[0]?.body).toMatchObject({ amount: 1000, currency: 'INR', receipt: 'pi_1' });
    expect(calls[0]?.headers.authorization).toMatch(/^Basic /);
  });

  it('reuses a refund already made for the same refund id', async () => {
    const { provider, calls } = fakeApi({
      'GET /v1/payments/pay_1/refunds': [
        { body: { items: [{ id: 'rfnd_old', notes: { refund_id: 'rf_1' } }] } },
      ],
    });
    const refund = await provider.createRefund({
      refundId: 'rf_1',
      providerPaymentRef: 'pay_1',
      amountPaise: 100n,
    });
    expect(refund.providerRefundRef).toBe('rfnd_old');
    expect(calls.map((c) => c.method)).toEqual(['GET']);
  });

  it('creates a transfer with our ids in the notes, and maps failures', async () => {
    const { provider, calls } = fakeApi({
      'GET /v1/payments/pay_1/transfers': [{ body: { items: [] } }],
      'POST /v1/payments/pay_1/transfers': [{ body: { items: [{ id: 'trf_9' }] } }],
    });
    const created = await provider.createTransfer({
      payoutId: 'pay_A',
      attemptKey: 'pay_A:retry1',
      providerPaymentRef: 'pay_1',
      linkedAccountRef: 'acc_1',
      amountPaise: 900n,
    });
    expect(created.providerTransferRef).toBe('trf_9');
    expect(calls[1]?.body).toEqual({
      transfers: [
        {
          account: 'acc_1',
          amount: 900,
          currency: 'INR',
          notes: { payout_id: 'pay_A', attempt_key: 'pay_A:retry1' },
          on_hold: false,
        },
      ],
    });

    const down = fakeApi({ 'GET /v1/payments/pay_1/transfers': [{ status: 503, body: {} }] });
    await expect(
      down.provider.createTransfer({
        payoutId: 'k',
        attemptKey: 'k',
        providerPaymentRef: 'pay_1',
        linkedAccountRef: 'acc_1',
        amountPaise: 1n,
      }),
    ).rejects.toBeInstanceOf(ProviderUnavailableError);

    const refused = fakeApi({
      'POST /v1/orders': [{ status: 400, body: { error: { code: 'BAD_REQUEST_ERROR' } } }],
    });
    const error = await refused.provider
      .createOrder({ intentId: 'pi_1', amountPaise: 1n, customerRef: 'usr_1' })
      .catch((e: unknown) => e);
    expect(isAppError(error) && error.code).toBe('PROVIDER_REJECTED');
  });

  it("pays a promoted hold's payee from the balance, reusing its live transfer (promotions.md §5)", async () => {
    const since = new Date('2026-10-18T06:00:00.000Z');
    const from = since.getTime() / 1000 - 60;
    const input = {
      payoutId: 'pay_P',
      attemptKey: 'pay_P',
      providerPaymentRef: 'pay_1',
      linkedAccountRef: 'acc_1',
      amountPaise: 1_200n,
      fromBalance: true,
      since,
    };
    const page = (skip: number) => `GET /v1/transfers?from=${from}&count=100&skip=${skip}`;
    const fresh = fakeApi({
      [page(0)]: [{ body: { items: [{ id: 'trf_x', notes: {} }] } }],
      'POST /v1/transfers': [{ body: { id: 'trf_direct' } }],
    });
    expect((await fresh.provider.createTransfer(input)).providerTransferRef).toBe('trf_direct');
    expect(fresh.calls[1]?.body).toEqual({
      account: 'acc_1',
      amount: 1200,
      currency: 'INR',
      notes: { payout_id: 'pay_P', attempt_key: 'pay_P' },
    });
    // The attempt key is the idempotency key too.
    expect(fresh.calls[1]?.headers['idempotency-key']).toBe('pay_P');
    // The payout's live transfer is found however many transfers came after it.
    const others = Array.from({ length: 100 }, (_, i) => ({ id: `trf_${i}`, notes: {} }));
    const landed = fakeApi({
      [page(0)]: [{ body: { items: others } }],
      [page(100)]: [
        {
          body: { items: [{ id: 'trf_live', status: 'processed', notes: { payout_id: 'pay_P' } }] },
        },
      ],
    });
    expect((await landed.provider.createTransfer(input)).providerTransferRef).toBe('trf_live');
    expect(landed.calls.map((c) => c.method)).toEqual(['GET', 'GET']);
    // When the search cannot be finished, nothing is created.
    const endless = fakeApi({ 'GET /v1/transfers?from=': [{ body: { items: others } }] });
    await expect(endless.provider.createTransfer(input)).rejects.toBeInstanceOf(
      ProviderUnavailableError,
    );
    expect(endless.calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('reuses a live transfer of the payout under any attempt key, and replaces only a dead one', async () => {
    const transfer = (input: { payoutId: string; attemptKey: string }) => ({
      ...input,
      providerPaymentRef: 'pay_1',
      linkedAccountRef: 'acc_1',
      amountPaise: 900n,
    });
    // The first transfer landed though its answer was lost; Finance's retry uses a new key.
    const landed = fakeApi({
      'GET /v1/payments/pay_1/transfers': [
        {
          body: {
            items: [
              { id: 'trf_other', status: 'processed', notes: { payout_id: 'pay_B' } },
              {
                id: 'trf_1',
                status: 'processed',
                notes: { payout_id: 'pay_A', attempt_key: 'pay_A' },
              },
            ],
          },
        },
      ],
    });
    const reused = await landed.provider.createTransfer(
      transfer({ payoutId: 'pay_A', attemptKey: 'pay_A:retry1' }),
    );
    expect(reused.providerTransferRef).toBe('trf_1');
    expect(landed.calls.map((c) => c.method)).toEqual(['GET']);

    const failed = fakeApi({
      'GET /v1/payments/pay_1/transfers': [
        {
          body: {
            items: [
              {
                id: 'trf_1',
                status: 'failed',
                notes: { payout_id: 'pay_A', attempt_key: 'pay_A' },
              },
              { id: 'trf_2', status: 'reversed', notes: { payout_id: 'pay_A' } },
            ],
          },
        },
      ],
      'POST /v1/payments/pay_1/transfers': [{ body: { items: [{ id: 'trf_3' }] } }],
    });
    const replaced = await failed.provider.createTransfer(
      transfer({ payoutId: 'pay_A', attemptKey: 'pay_A:retry1' }),
    );
    expect(replaced.providerTransferRef).toBe('trf_3');
  });

  it('onboards a linked account in one call, keyed by the party', async () => {
    const { provider, calls } = fakeApi({ 'POST /v2/accounts': [{ body: { id: 'acc_7' } }] });
    const account = await provider.onboardSubMerchant({
      partyRef: 'org_1',
      partyKind: 'vendor',
      businessType: 'proprietorship',
      legalName: 'Sharma Interiors',
      pan: 'ABCDE1234F',
      email: 'a@b.example',
      bank: { accountNumber: '000123456789', ifsc: 'HDFC0001234', holderName: 'Sharma' },
    });
    expect(account.providerAccountRef).toBe('acc_7');
    expect(calls[0]?.headers['idempotency-key']).toBe('onboard-org_1');
    expect(calls[0]?.body).toMatchObject({
      type: 'route',
      reference_id: 'org_1',
      business_type: 'proprietorship',
      legal_info: { pan: 'ABCDE1234F' },
      settlement_accounts: [{ method: 'bank_account', bank_account: { code: 'HDFC0001234' } }],
    });
  });

  it('onboards a replacement under its own key, and closes the old account once (SVC-17)', async () => {
    const { provider, calls } = fakeApi({
      'DELETE /v2/accounts/acc_7': [
        { body: { id: 'acc_7' } },
        { status: 404, body: { error: { code: 'BAD_REQUEST_ERROR' } } },
      ],
      'POST /v2/accounts': [{ body: { id: 'acc_8' } }],
    });
    await provider.closeSubMerchant('acc_7');
    // Already closed: Razorpay no longer knows it.
    await provider.closeSubMerchant('acc_7');
    const key = 'org_1.2.0123456789ab';
    const account = await provider.onboardSubMerchant(
      {
        partyRef: 'org_1',
        partyKind: 'vendor',
        businessType: 'proprietorship',
        legalName: 'Sharma Interiors LLP',
        pan: 'ABCDE1234F',
        email: 'a@b.example',
        bank: { accountNumber: '000999888777', ifsc: 'ICIC0001234', holderName: 'Sharma' },
      },
      key,
    );
    expect(account.providerAccountRef).toBe('acc_8');
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'DELETE /v2/accounts/acc_7',
      'DELETE /v2/accounts/acc_7',
      'POST /v2/accounts',
    ]);
    expect(calls[2]?.headers['idempotency-key']).toBe(`onboard-${key}`);
    expect(calls[2]?.body).toMatchObject({ reference_id: key });
  });

  it('reports a refused close, and an outage as retryable', async () => {
    const refused = fakeApi({
      'DELETE /v2/accounts/acc_7': [
        { status: 400, body: { error: { code: 'BAD_REQUEST_ERROR' } } },
      ],
    });
    await expect(refused.provider.closeSubMerchant('acc_7')).rejects.toMatchObject({
      code: 'PROVIDER_REJECTED',
    });
    const down = fakeApi({ 'DELETE /v2/accounts/acc_7': [{ status: 503, body: {} }] });
    await expect(down.provider.closeSubMerchant('acc_7')).rejects.toBeInstanceOf(
      ProviderUnavailableError,
    );
  });

  it('treats cancelling a stopped subscription as done, and any other refusal as a failure', async () => {
    const refusal = { status: 400, body: { error: { code: 'BAD_REQUEST_ERROR' } } };
    const stopped = fakeApi({
      'POST /v1/subscriptions/sub_1/cancel': [refusal],
      'GET /v1/subscriptions/sub_1': [{ body: { id: 'sub_1', status: 'cancelled' } }],
    });
    await stopped.provider.cancelSubscription('sub_1');
    expect(stopped.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST /v1/subscriptions/sub_1/cancel',
      'GET /v1/subscriptions/sub_1',
    ]);
    const live = fakeApi({
      'POST /v1/subscriptions/sub_1/cancel': [refusal],
      'GET /v1/subscriptions/sub_1': [{ body: { id: 'sub_1', status: 'active' } }],
    });
    await expect(live.provider.cancelSubscription('sub_1')).rejects.toMatchObject({
      code: 'PROVIDER_REJECTED',
    });
    const done = fakeApi({ 'POST /v1/subscriptions/sub_1/cancel': [{ body: { id: 'sub_1' } }] });
    await done.provider.cancelSubscription('sub_1');
    expect(done.calls).toHaveLength(1);
  });

  it('pages through the settlement report and adds settlement lines', async () => {
    const item = (n: number) => ({
      entity_id: `pay_${n}`,
      type: 'payment',
      debit: 0,
      credit: 100,
      amount: 110,
      fee: 8,
      tax: 2,
      settled: true,
      settlement_id: 'setl_1',
      created_at: 1_760_000_000,
      settled_at: 1_760_050_000,
    });
    const { provider, calls } = fakeApi({
      'GET /v1/settlements/recon/combined': [
        { body: { items: Array.from({ length: 1000 }, (_, i) => item(i)) } },
        { body: { items: [item(1000)] } },
      ],
    });
    const lines = await provider.fetchSettlementReport('2026-10-13');
    expect(calls.map((c) => c.url)).toEqual([
      '/v1/settlements/recon/combined?year=2026&month=10&day=13&count=1000&skip=0',
      '/v1/settlements/recon/combined?year=2026&month=10&day=13&count=1000&skip=1000',
    ]);
    expect(lines).toHaveLength(1002);
    expect(lines.at(-1)).toMatchObject({
      type: 'settlement',
      providerRef: 'setl_1',
      amountPaise: 100_100n,
    });
    expect(lines[0]).toMatchObject({
      type: 'payment',
      amountPaise: 110n,
      feePaise: 8n,
      taxPaise: 2n,
    });
  });

  it('treats unknown report types as adjustments and skips unsettled items', () => {
    const lines = toSettlementLines([
      {
        entity_id: 'x_1',
        type: 'credit_note',
        debit: 50,
        credit: 0,
        amount: 50,
        fee: null,
        tax: null,
        settled: false,
        settlement_id: null,
        created_at: 1,
        settled_at: null,
      },
    ]);
    expect(lines).toEqual([
      {
        type: 'adjustment',
        providerRef: 'x_1',
        amountPaise: 50n,
        feePaise: 0n,
        taxPaise: 0n,
        occurredAt: new Date(1000),
      },
    ]);
  });
});

describe('payment links', () => {
  it('creates a link without transfers, keyed by our link id, and maps payment_link.paid', async () => {
    const { provider, calls } = fakeApi({
      'POST /v1/payment_links': [{ body: { id: 'plink_9', short_url: 'https://rzp.io/i/abc' } }],
    });
    const link = await provider.createPaymentLink({
      linkId: 'pl_1',
      amountPaise: 11_800_000n,
      description: 'Kitchen tiling',
      expiresAt: new Date('2026-10-20T00:00:00.000Z'),
    });
    expect(link).toEqual({ providerLinkRef: 'plink_9', shortUrl: 'https://rzp.io/i/abc' });
    expect(calls[0]?.body).toMatchObject({
      amount: 11_800_000,
      currency: 'INR',
      reference_id: 'pl_1',
      expire_by: 1_792_454_400,
      accept_partial: false,
    });
    expect(calls[0]?.body).not.toHaveProperty('options');
    expect(
      toProviderEvent({
        event: 'payment_link.paid',
        payload: {
          payment_link: { entity: { id: 'plink_9', order_id: 'order_77' } },
          payment: {
            entity: { id: 'pay_77', amount: 11_800_000, method: 'upi', order_id: 'order_77' },
          },
        },
      }),
    ).toEqual({
      type: 'payment_link.paid',
      providerLinkRef: 'plink_9',
      providerOrderRef: 'order_77',
      providerPaymentRef: 'pay_77',
      amountPaise: '11800000',
      method: 'upi',
    });
  });
});

describe('virtual accounts (bank-transfers.md §4)', () => {
  it('opens one per intent with a bank account and a VPA, closing by the window', async () => {
    const { provider, calls } = fakeApi({
      'POST /v1/virtual_accounts': [
        {
          body: {
            id: 'va_9',
            notes: { intent_id: 'pi_1' },
            receivers: [
              {
                entity: 'bank_account',
                account_number: '2223330012345678',
                ifsc: 'RATN0VAAPIS',
                name: 'Brand',
              },
              { entity: 'vpa', address: 'rpy.brand1@icici' },
            ],
          },
        },
      ],
    });
    const va = await provider.createVirtualAccount({
      intentId: 'pi_1',
      amountPaise: 23_600_000n,
      customerRef: 'usr_1',
      closeBy: new Date('2026-10-22T00:00:00.000Z'),
    });
    expect(va).toMatchObject({
      providerVaRef: 'va_9',
      accountNumber: '2223330012345678',
      ifsc: 'RATN0VAAPIS',
      upiId: 'rpy.brand1@icici',
      upiQr: 'upi://pay?pa=rpy.brand1%40icici&cu=INR',
    });
    expect(calls[0]?.body).toMatchObject({
      receivers: { types: ['bank_account', 'vpa'] },
      close_by: 1_792_627_200,
      notes: { intent_id: 'pi_1' },
    });
    // What arrives is checked by Payments (B2): nothing is refused upstream.
    expect(calls[0]?.body).not.toHaveProperty('amount_expected');
    expect(calls[0]?.headers['idempotency-key']).toBe('pi_1');
  });

  it('treats closing a closed account as closed, and any other refusal as a failure', async () => {
    const closed = fakeApi({
      'POST /v1/virtual_accounts/va_old/close': [
        {
          status: 400,
          body: { error: { code: 'BAD_REQUEST_ERROR', description: 'Virtual account is closed' } },
        },
      ],
    });
    await expect(closed.provider.closeVirtualAccount('va_old')).resolves.toBeUndefined();
    const other = fakeApi({
      'POST /v1/virtual_accounts/va_bad/close': [
        { status: 400, body: { error: { code: 'BAD_REQUEST_ERROR', description: 'Invalid id' } } },
      ],
    });
    await expect(other.provider.closeVirtualAccount('va_bad')).rejects.toMatchObject({
      code: 'PROVIDER_REJECTED',
    });
  });

  it('maps a credit, and ignores the payment.captured of a payment without an order', () => {
    const payment = { id: 'pay_bt', amount: 10_000_000, method: 'bank_transfer', order_id: null };
    expect(
      toProviderEvent({
        event: 'virtual_account.credited',
        payload: { payment: { entity: payment }, virtual_account: { entity: { id: 'va_9' } } },
      }),
    ).toEqual({
      type: 'virtual_account.credited',
      providerVaRef: 'va_9',
      providerPaymentRef: 'pay_bt',
      amountPaise: '10000000',
    });
    expect(
      toProviderEvent({ event: 'payment.captured', payload: { payment: { entity: payment } } }),
    ).toEqual({ type: 'ignored', rawType: 'payment.captured' });
  });
});
