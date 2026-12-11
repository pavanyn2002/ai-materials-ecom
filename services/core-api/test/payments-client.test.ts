// The payments client (docs/design/milestones.md §4, editions.md §4.2) against a scripted Payments:
// what each money call sends (amounts as paise strings, the idempotency key, the method Payments is
// asked for), how Payments' answers are read back, and what a refusal, an outage and an unreachable
// Payments become for the caller. No database: the client only talks to Payments.
import type { createPaymentsClient } from '@platform/contracts/clients/payments';
import { AppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import {
  breakdownWire,
  paymentsKey,
  paymentsMethodOf,
  paymentsMilestones,
  unavailableMilestonePayments,
  type MilestoneBreakdown,
  type MilestonePayments,
} from '../src/modules/payments-client';

interface Call {
  verb: string;
  path: string;
  params: { path?: Record<string, string>; header?: Record<string, string>; query?: unknown };
  body: Record<string, unknown>;
}

type Answer = { data?: unknown; error?: unknown; response: Response };

const answered = (data: unknown, status = 200): Answer => ({
  data,
  response: new Response(null, { status }),
});
/** Payments' refusal: no data, its error envelope when it sent one. */
const refused = (status: number, error?: { code?: string; message?: string }): Answer => ({
  error: error ? { error } : undefined,
  response: new Response(null, { status }),
});

/** A Payments that answers each call from `answer` and keeps what it was sent. */
function scripted(answer: (call: Call) => Answer | Promise<Answer>) {
  const calls: Call[] = [];
  const verb =
    (name: string) =>
    async (path: string, init: { params?: Call['params']; body?: Call['body'] } = {}) => {
      const call: Call = { verb: name, path, params: init.params ?? {}, body: init.body ?? {} };
      calls.push(call);
      return answer(call);
    };
  const client = {
    GET: verb('GET'),
    POST: verb('POST'),
    PATCH: verb('PATCH'),
    DELETE: verb('DELETE'),
  } as unknown as ReturnType<typeof createPaymentsClient>;
  return { calls, client };
}

const intent = (over: Record<string, unknown> = {}) => ({
  id: 'pi_1',
  holdId: 'hold_1',
  status: 'created',
  expiresAt: '2026-12-12T10:00:00.000Z',
  checkout: { orderId: 'order_x' },
  methodRequested: 'checkout',
  amount: { amountPaise: '250000' },
  paid: { amountPaise: '0' },
  ...over,
});

const money = (paise: string) => ({ amountPaise: paise });

const hold = (over: Record<string, unknown> = {}) => ({
  id: 'hold_1',
  status: 'held',
  amount: money('250000'),
  refunded: money('0'),
  contribution: money('0'),
  contributionReturned: money('0'),
  heldAt: '2026-12-01T09:00:00.000Z',
  releasedAt: null,
  disputes: [],
  refunds: [],
  payments: [],
  ...over,
});

const payout = (over: Record<string, unknown> = {}) => ({
  id: 'po_1',
  amount: money('200000'),
  status: 'settled',
  settledAt: '2026-12-03T09:00:00.000Z',
  createdAt: '2026-12-02T09:00:00.000Z',
  instructedAt: '2026-12-02T10:00:00.000Z',
  providerTransferRef: 'tr_1',
  utr: 'UTR1',
  lastError: null,
  ...over,
});

const breakdown = (over: Partial<MilestoneBreakdown> = {}): MilestoneBreakdown => ({
  payeeRef: 'org_payee',
  payeeKind: 'seller',
  gstClassification: 'registered',
  supplyPaise: 118_000n,
  supplyTaxablePaise: 100_000n,
  gst95Paise: 0n,
  platformFeePaise: 2_000n,
  platformFeeGstPaise: 360n,
  commissionPaise: 5_000n,
  commissionGstPaise: 900n,
  tdsPaise: 100n,
  tcsCgstPaise: 250n,
  tcsSgstPaise: 250n,
  tcsIgstPaise: 0n,
  ...over,
});

const createInput = {
  customerRef: 'usr_buyer',
  purpose: 'order' as const,
  purposeRef: 'ord_1',
  amountPaise: 250_000n,
};

/** The error a call rejects with. */
async function errorOf(call: Promise<unknown>): Promise<AppError> {
  const error = await call.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(AppError);
  return error as AppError;
}

describe('the method Payments is asked for', () => {
  it('is a bank transfer for a lender, and a deposit whenever the project is in bank escrow', () => {
    expect(paymentsMethodOf('checkout')).toBe('checkout');
    expect(paymentsMethodOf('bank_transfer')).toBe('bank_transfer');
    expect(paymentsMethodOf('lending_partner')).toBe('bank_transfer');
    expect(paymentsMethodOf('bank_escrow')).toBe('bank_escrow');
    expect(paymentsMethodOf('checkout', true)).toBe('bank_escrow');
    expect(paymentsMethodOf('lending_partner', true)).toBe('bank_escrow');
  });
});

describe('the idempotency key', () => {
  it('is the same UUID for the same subject and another for any other', () => {
    const key = paymentsKey('order', 'ord_1', 'refund', '2');
    expect(key).toBe(paymentsKey('order', 'ord_1', 'refund', '2'));
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(paymentsKey('order', 'ord_1', 'refund', '3')).not.toBe(key);
    expect(paymentsKey('order', 'ord_2', 'refund', '2')).not.toBe(key);
  });
});

describe("the breakdown in Payments' wire form", () => {
  it('sends every amount as a paise string and leaves out what the release does not have', () => {
    expect(breakdownWire(breakdown())).toEqual({
      payeeRef: 'org_payee',
      payeeKind: 'seller',
      gstClassification: 'registered',
      supplyPaise: '118000',
      supplyTaxablePaise: '100000',
      gst95Paise: '0',
      platformFeePaise: '2000',
      platformFeeGstPaise: '360',
      commissionPaise: '5000',
      commissionGstPaise: '900',
      tdsPaise: '100',
      tcsCgstPaise: '250',
      tcsSgstPaise: '250',
      tcsIgstPaise: '0',
    });
    expect(breakdownWire(breakdown({ settingRefs: [], labourLevies: [] }))).not.toHaveProperty(
      'settingRefs',
    );
    expect(breakdownWire(breakdown({ labourLevies: [] }))).not.toHaveProperty('labourLevies');
  });

  it('carries the invoice facts, the settings used, each withholding head and the labour levies', () => {
    const wire = breakdownWire(
      breakdown({
        tdsPaise: 0n,
        tdsExemptReason: 'below_5_lakh_individual',
        customerStateCode: '29',
        payeeStateCode: '27',
        serviceSacCode: '9954',
        supplierGstin: '27AAAAA0000A1Z5',
        supplierName: 'Supplier Private Limited',
        supplierAddress: '1 Trade Street, Pune',
        serviceProviderName: 'A Mason',
        settingRefs: [{ key: 'tax.ecom_tds_bps', rowId: 'set_1', value: 10 }],
        withholdings: [
          { head: 'ECOM_TDS', basePaise: 100_000n, rateBps: 10n, amountPaise: 0n },
          {
            head: 'GST_TCS',
            basePaise: 100_000n,
            rateBps: 50n,
            amountPaise: 500n,
            cgstPaise: 250n,
            sgstPaise: 250n,
            igstPaise: 0n,
          },
        ],
        labourLevies: [
          {
            head: 'BOCW_CESS',
            basePaise: 100_000n,
            rateBps: 100n,
            amountPaise: 1_000n,
            bearer: 'vendor',
          },
        ],
        labourLevyScope: { serviceCode: 'masonry', payeeIndividual: true },
      }),
    );
    expect(wire).toMatchObject({
      tdsPaise: '0',
      tdsExemptReason: 'below_5_lakh_individual',
      customerStateCode: '29',
      payeeStateCode: '27',
      serviceSacCode: '9954',
      supplierGstin: '27AAAAA0000A1Z5',
      supplierName: 'Supplier Private Limited',
      supplierAddress: '1 Trade Street, Pune',
      serviceProviderName: 'A Mason',
      settingRefs: [{ key: 'tax.ecom_tds_bps', rowId: 'set_1', value: 10 }],
      labourLevies: [
        {
          head: 'BOCW_CESS',
          basePaise: '100000',
          rateBps: '100',
          amountPaise: '1000',
          bearer: 'vendor',
        },
      ],
      labourLevyScope: { serviceCode: 'masonry', payeeIndividual: true },
    });
    expect(wire.withholdings).toEqual([
      { head: 'ECOM_TDS', basePaise: '100000', rateBps: '10', amountPaise: '0' },
      {
        head: 'GST_TCS',
        basePaise: '100000',
        rateBps: '50',
        amountPaise: '500',
        cgstPaise: '250',
        sgstPaise: '250',
        igstPaise: '0',
      },
    ]);
  });
});

describe('a payment intent', () => {
  it('asks for a checkout with the key in the header and reads the intent back', async () => {
    const { calls, client } = scripted(() =>
      answered({ intent: intent(), holds: [{ id: 'hold_1', purposeRef: 'ord_1' }] }),
    );
    const made = await paymentsMilestones(client).createIntent(createInput, 'key-1');

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ verb: 'POST', path: '/v1/payment-intents' });
    expect(calls[0]!.params.header).toEqual({ 'idempotency-key': 'key-1' });
    expect(calls[0]!.body).toEqual({
      customerRef: 'usr_buyer',
      purpose: 'order',
      purposeRef: 'ord_1',
      amountPaise: '250000',
    });
    expect(made).toEqual({
      intentId: 'pi_1',
      holdId: 'hold_1',
      status: 'created',
      expiresAt: new Date('2026-12-12T10:00:00.000Z'),
      checkout: { orderId: 'order_x' },
      method: 'checkout',
      amountPaise: 250_000n,
      paidPaise: 0n,
      holds: [{ holdId: 'hold_1', purposeRef: 'ord_1' }],
    });
  });

  it('asks for a bank transfer when a lender pays, and gives each method its own window', async () => {
    const { calls, client } = scripted(() => answered({ intent: intent() }));
    const windows: string[] = [];
    const expiry = (method: 'checkout' | 'bank_transfer') => {
      windows.push(method);
      return new Date(method === 'checkout' ? '2026-12-11T10:30:00Z' : '2026-12-14T10:00:00Z');
    };
    const payments = paymentsMilestones(client, expiry);

    await payments.createIntent(createInput, 'k1');
    await payments.createIntent({ ...createInput, method: 'lending_partner' }, 'k2');

    expect(windows).toEqual(['checkout', 'bank_transfer']);
    expect(calls[0]!.body).not.toHaveProperty('method');
    expect(calls[0]!.body.expiresAt).toBe('2026-12-11T10:30:00.000Z');
    expect(calls[1]!.body).toMatchObject({
      method: 'bank_transfer',
      expiresAt: '2026-12-14T10:00:00.000Z',
    });
  });

  it('asks for a deposit into bank escrow, with the project and its vendor, on the transfer window', async () => {
    const { calls, client } = scripted(() => answered({ intent: intent() }));
    const windows: string[] = [];
    const payments = paymentsMilestones(client, (method) => {
      windows.push(method);
      return new Date('2026-12-14T10:00:00Z');
    });

    await payments.createIntent(
      { ...createInput, escrow: { projectRef: 'prj_1', vendorRef: 'org_vendor' } },
      'k1',
    );

    expect(calls[0]!.body).toMatchObject({
      method: 'bank_escrow',
      escrow: { projectRef: 'prj_1', vendorRef: 'org_vendor' },
    });
    expect(windows).toEqual(['bank_transfer']);
  });

  it('opens a hold per share, and one share holding the contribution with what the customer pays', async () => {
    const { calls, client } = scripted(() => answered({ intent: intent() }));
    const payments = paymentsMilestones(client);

    await payments.createIntent(
      {
        ...createInput,
        shares: [
          { purposeRef: 'visit_1', amountPaise: 100_000n },
          { purposeRef: 'visit_2', amountPaise: 150_000n },
        ],
      },
      'k1',
    );
    await payments.createIntent({ ...createInput, contributionPaise: 50_000n }, 'k2');

    expect(calls[0]!.body.shares).toEqual([
      { purposeRef: 'visit_1', amountPaise: '100000' },
      { purposeRef: 'visit_2', amountPaise: '150000' },
    ]);
    expect(calls[1]!.body.amountPaise).toBe('250000');
    expect(calls[1]!.body.shares).toEqual([
      { purposeRef: 'ord_1', amountPaise: '300000', contributionPaise: '50000' },
    ]);
  });

  it('refuses a contribution with shares, with escrow or by bank transfer, before any call', async () => {
    const { calls, client } = scripted(() => answered({ intent: intent() }));
    const payments = paymentsMilestones(client);
    const withContribution = { ...createInput, contributionPaise: 1n };

    await expect(
      payments.createIntent(
        { ...withContribution, shares: [{ purposeRef: 'a', amountPaise: 250_000n }] },
        'k',
      ),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      payments.createIntent(
        { ...withContribution, escrow: { projectRef: 'prj_1', vendorRef: 'org_v' } },
        'k',
      ),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      payments.createIntent({ ...withContribution, method: 'bank_transfer' }, 'k'),
    ).rejects.toBeInstanceOf(RangeError);
    expect(calls).toHaveLength(0);
  });

  it('reads one as it stands with its one hold, and never an intent on supplier credit', async () => {
    const { calls, client } = scripted((call) =>
      answered(
        call.params.path?.intentId === 'pi_credit'
          ? intent({ id: 'pi_credit', methodRequested: 'supplier_credit' })
          : intent({ status: 'captured', paid: money('250000'), methodRequested: 'bank_transfer' }),
      ),
    );
    const payments = paymentsMilestones(client);

    const read = await payments.intent('pi_1');
    expect(calls[0]).toMatchObject({ verb: 'GET', path: '/v1/payment-intents/{intentId}' });
    expect(read).toMatchObject({
      status: 'captured',
      method: 'bank_transfer',
      paidPaise: 250_000n,
      holds: [{ holdId: 'hold_1', purposeRef: '' }],
    });
    await expect(payments.intent('pi_credit')).rejects.toThrow(/supplier credit/);
  });

  it('is given up at Payments, whose refusal of a paid one reaches the caller', async () => {
    const { calls, client } = scripted((call) =>
      call.params.path?.intentId === 'pi_paid'
        ? refused(409, { code: 'INTENT_PAID', message: 'The intent was paid.' })
        : answered({}),
    );
    const payments = paymentsMilestones(client);

    await payments.cancelIntent('pi_1');
    expect(calls[0]).toMatchObject({
      verb: 'POST',
      path: '/v1/payment-intents/{intentId}/cancel',
      params: { path: { intentId: 'pi_1' } },
    });
    const error = await errorOf(payments.cancelIntent('pi_paid'));
    expect(error).toMatchObject({
      code: 'INTENT_PAID',
      status: 409,
      message: 'The intent was paid.',
    });
  });
});

describe('what a failed call becomes', () => {
  const each = (payments: MilestonePayments): Promise<unknown>[] => [
    payments.createIntent(createInput, 'k'),
    payments.intent('pi_1'),
    payments.cancelIntent('pi_1'),
    payments.refund('hold_1', 1n, 'why', 'k'),
    payments.heldPaise('hold_1'),
    payments.release('hold_1', breakdown()),
    payments.earn(
      'hold_1',
      {
        description: 'Inspection',
        sacCode: '9983',
        taxablePaise: 1n,
        gstPaise: 0n,
        gstRateBps: 1800,
        customerStateCode: '29',
      },
      'k',
    ),
    payments.scheduleAutoRelease('hold_1', new Date('2026-12-20T00:00:00Z'), breakdown()),
    payments.dispute('hold_1', 'dsp_1'),
    payments.clearDispute('hold_1', 'dsp_1'),
    payments.grossThisYear('org_payee'),
    payments.releasedWith('hold_1'),
    payments.holdState('hold_1'),
    payments.holdView!('hold_1'),
    payments.payoutsOfHold!('hold_1'),
    payments.invoicesFor!(['hold_1']),
  ];

  it("passes Payments' own refusal through, with a plain message when it sent none", async () => {
    const { client } = scripted(() => refused(422, { code: 'HOLD_DISPUTED' }));
    for (const call of each(paymentsMilestones(client))) {
      expect(await errorOf(call)).toMatchObject({
        code: 'HOLD_DISPUTED',
        status: 422,
        message: 'Payments refused.',
      });
    }
  });

  it('is a 503 when Payments fails, answers without a code, or cannot be reached', async () => {
    const down = { code: 'PAYMENTS_UNAVAILABLE', status: 503 };
    const failing = scripted(() => refused(500, { code: 'INTERNAL' }));
    const codeless = scripted(() => refused(400));
    const unreachable = scripted(() => {
      throw new TypeError('fetch failed');
    });
    for (const { client } of [failing, codeless, unreachable]) {
      for (const call of each(paymentsMilestones(client))) {
        expect(await errorOf(call)).toMatchObject(down);
      }
    }
  });

  it('is a 503 for every call where Payments is not configured', async () => {
    const payments = unavailableMilestonePayments();
    expect(payments.payoutsOfHold).toBeUndefined();
    expect(payments.invoicesFor).toBeUndefined();
    const calls = each({
      ...payments,
      payoutsOfHold: payments.holdState as never,
      invoicesFor: payments.holdState as never,
    });
    for (const call of calls) {
      expect(await errorOf(call)).toMatchObject({ code: 'PAYMENTS_UNAVAILABLE', status: 503 });
    }
  });
});

describe('a hold', () => {
  it('is refunded with the key, and with the dispute and the contribution only when given', async () => {
    const { calls, client } = scripted(() => answered({ status: 'requested' }));
    const payments = paymentsMilestones(client);

    expect(await payments.refund('hold_1', 40_000n, 'Returned', 'k1')).toEqual({
      status: 'requested',
    });
    await payments.refund('hold_1', 40_000n, 'Split', 'k2', 'dsp_1', 5_000n);

    expect(calls[0]).toMatchObject({
      verb: 'POST',
      path: '/v1/holds/{holdId}/refund',
      params: { path: { holdId: 'hold_1' }, header: { 'idempotency-key': 'k1' } },
    });
    expect(calls[0]!.body).toEqual({ amountPaise: '40000', reason: 'Returned' });
    expect(calls[1]!.body).toEqual({
      amountPaise: '40000',
      reason: 'Split',
      disputeRef: 'dsp_1',
      contributionPaise: '5000',
    });
  });

  it('still holds its amount less what was refunded and what part releases paid out', async () => {
    const whole = scripted(() => answered(hold({ refunded: money('50000') })));
    const parted = scripted(() =>
      answered(hold({ refunded: money('50000'), releasedInParts: money('120000') })),
    );
    expect(await paymentsMilestones(whole.client).heldPaise('hold_1')).toBe(200_000n);
    expect(await paymentsMilestones(parted.client).heldPaise('hold_1')).toBe(80_000n);
  });

  it('is released, and set to release by itself, with the breakdown in wire form', async () => {
    const { calls, client } = scripted(() => answered({}));
    const payments = paymentsMilestones(client);
    const at = new Date('2026-12-20T00:00:00.000Z');

    await payments.release('hold_1', breakdown());
    await payments.scheduleAutoRelease('hold_1', at, breakdown());

    expect(calls[0]).toMatchObject({ verb: 'POST', path: '/v1/holds/{holdId}/release' });
    expect(calls[0]!.body).toEqual(breakdownWire(breakdown()));
    expect(calls[1]).toMatchObject({ verb: 'PATCH', path: '/v1/holds/{holdId}/auto-release' });
    expect(calls[1]!.body).toEqual({
      autoReleaseAt: '2026-12-20T00:00:00.000Z',
      breakdown: breakdownWire(breakdown()),
    });
  });

  it('is earned with its supply as paise strings, whether or not Payments sends a body back', async () => {
    const { calls, client } = scripted(() => ({ response: new Response(null, { status: 204 }) }));
    await paymentsMilestones(client).earn(
      'hold_1',
      {
        description: 'Site inspection',
        sacCode: '998399',
        taxablePaise: 100_000n,
        gstPaise: 18_000n,
        gstRateBps: 1800,
        customerStateCode: '29',
      },
      'k-earn',
    );
    expect(calls[0]).toMatchObject({
      verb: 'POST',
      path: '/v1/holds/{holdId}/earn',
      params: { header: { 'idempotency-key': 'k-earn' } },
    });
    expect(calls[0]!.body).toEqual({
      description: 'Site inspection',
      sacCode: '998399',
      taxablePaise: '100000',
      gstPaise: '18000',
      gstRateBps: 1800,
      customerStateCode: '29',
    });
  });

  it('is frozen and freed by the dispute named', async () => {
    const { calls, client } = scripted(() => answered({}));
    const payments = paymentsMilestones(client);

    await payments.dispute('hold_1', 'dsp_1');
    await payments.clearDispute('hold_1', 'dsp_1');

    expect(calls.map((c) => [c.verb, c.path, c.body])).toEqual([
      ['POST', '/v1/holds/{holdId}/dispute', { disputeRef: 'dsp_1' }],
      ['DELETE', '/v1/holds/{holdId}/dispute', { disputeRef: 'dsp_1' }],
    ]);
  });

  it('counts as refunded what was asked, and as completed only finished refunds of the hold', async () => {
    const { client } = scripted(() =>
      answered(
        hold({
          status: 'refunding',
          refunded: money('90000'),
          contribution: money('10000'),
          contributionReturned: money('4000'),
          refunds: [
            {
              kind: 'hold',
              status: 'completed',
              amount: money('30000'),
              contribution: money('4000'),
            },
            { kind: 'hold', status: 'requested', amount: money('50000'), contribution: money('0') },
            {
              kind: 'excess_payment',
              status: 'completed',
              amount: money('7000'),
              contribution: money('0'),
            },
          ],
        }),
      ),
    );
    expect(await paymentsMilestones(client).holdState('hold_1')).toEqual({
      status: 'refunding',
      amountPaise: 250_000n,
      refundedPaise: 90_000n,
      refundsCompletedPaise: 34_000n,
      contributionPaise: 10_000n,
      contributionReturnedPaise: 4_000n,
    });
  });

  it('is shown with its disputes, refunds and the payments that funded it', async () => {
    const { client } = scripted(() =>
      answered(
        hold({
          disputes: [{ disputeRef: 'dsp_1', openedAt: '2026-12-02T09:00:00.000Z' }],
          refunds: [
            {
              id: 'rf_1',
              kind: 'hold',
              amount: money('30000'),
              contribution: money('0'),
              status: 'completed',
              reason: 'Returned',
              failureCode: null,
              createdAt: '2026-12-03T09:00:00.000Z',
              completedAt: '2026-12-04T09:00:00.000Z',
            },
            {
              id: 'rf_2',
              kind: 'hold',
              amount: money('1000'),
              contribution: money('0'),
              status: 'requested',
              failureCode: null,
              createdAt: '2026-12-05T09:00:00.000Z',
              completedAt: null,
            },
          ],
          payments: [
            {
              intentId: 'pi_1',
              kind: 'first',
              amount: money('200000'),
              capturedAt: '2026-12-01T09:00:00.000Z',
              refunded: money('30000'),
            },
            {
              intentId: 'pi_2',
              kind: 'top_up',
              amount: money('50000'),
              capturedAt: null,
              refunded: money('0'),
            },
          ],
        }),
      ),
    );
    const view = await paymentsMilestones(client).holdView!('hold_1');

    expect(view).toMatchObject({
      id: 'hold_1',
      status: 'held',
      amountPaise: 250_000n,
      heldAt: new Date('2026-12-01T09:00:00.000Z'),
      releasedAt: null,
      disputes: [{ ref: 'dsp_1', openedAt: new Date('2026-12-02T09:00:00.000Z') }],
    });
    expect(view.refunds).toEqual([
      {
        id: 'rf_1',
        kind: 'hold',
        amountPaise: 30_000n,
        contributionPaise: 0n,
        status: 'completed',
        reason: 'Returned',
        failureCode: null,
        createdAt: new Date('2026-12-03T09:00:00.000Z'),
        completedAt: new Date('2026-12-04T09:00:00.000Z'),
      },
      {
        id: 'rf_2',
        kind: 'hold',
        amountPaise: 1_000n,
        contributionPaise: 0n,
        status: 'requested',
        reason: undefined,
        failureCode: null,
        createdAt: new Date('2026-12-05T09:00:00.000Z'),
        completedAt: null,
      },
    ]);
    expect(view.payments).toEqual([
      {
        intentId: 'pi_1',
        kind: 'first',
        amountPaise: 200_000n,
        capturedAt: new Date('2026-12-01T09:00:00.000Z'),
        refundedPaise: 30_000n,
      },
      {
        intentId: 'pi_2',
        kind: 'top_up',
        amountPaise: 50_000n,
        capturedAt: null,
        refundedPaise: 0n,
      },
    ]);
  });
});

describe('what a hold paid out', () => {
  const waitingPayout = payout({
    id: 'po_2',
    status: 'pending',
    settledAt: null,
    instructedAt: null,
    providerTransferRef: null,
    utr: undefined,
    lastError: 'PAYEE_ACCOUNT_INACTIVE',
  });
  const read = [
    {
      id: 'po_1',
      amountPaise: 200_000n,
      status: 'settled',
      settledAt: new Date('2026-12-03T09:00:00.000Z'),
      createdAt: new Date('2026-12-02T09:00:00.000Z'),
      instructedAt: new Date('2026-12-02T10:00:00.000Z'),
      transferRef: 'tr_1',
      utr: 'UTR1',
      waiting: false,
    },
    {
      id: 'po_2',
      amountPaise: 200_000n,
      status: 'pending',
      settledAt: null,
      createdAt: new Date('2026-12-02T09:00:00.000Z'),
      instructedAt: null,
      transferRef: null,
      utr: null,
      waiting: true,
    },
  ];

  it('lists each payout, one that waits for its payee marked so', async () => {
    const { calls, client } = scripted(() => answered({ payouts: [payout(), waitingPayout] }));
    expect(await paymentsMilestones(client).payoutsOfHold!('hold_1')).toEqual(read);
    expect(calls[0]).toMatchObject({ verb: 'GET', path: '/v1/holds/{holdId}/payouts' });
  });

  it('is null while the hold is not released, and then the breakdown with its payouts', async () => {
    const unreleased = scripted(() => refused(404, { code: 'HOLD_NOT_RELEASED' }));
    const released = scripted(() =>
      answered({
        breakdown: { supplyPaise: '118000' },
        releasedAt: '2026-12-02T09:00:00.000Z',
        payouts: [payout(), waitingPayout],
      }),
    );
    expect(await paymentsMilestones(unreleased.client).releasedWith('hold_1')).toBeNull();
    expect(await paymentsMilestones(released.client).releasedWith('hold_1')).toEqual({
      breakdown: { supplyPaise: '118000' },
      releasedAt: new Date('2026-12-02T09:00:00.000Z'),
      payouts: read,
    });
  });

  it("is the payee's gross this financial year, in paise", async () => {
    const { calls, client } = scripted(() => answered({ gross: money('45000000') }));
    expect(await paymentsMilestones(client).grossThisYear('org_payee')).toBe(45_000_000n);
    expect(calls[0]).toMatchObject({
      path: '/v1/parties/{partyRef}/tax-summary',
      params: { path: { partyRef: 'org_payee' } },
    });
  });
});

describe('the invoices on a set of holds', () => {
  const invoice = (holdId: string) => ({
    id: `inv_${holdId}`,
    number: `N-${holdId}`,
    kind: 'supply',
    holdId,
    recipientRef: 'usr_buyer',
    issuedAt: '2026-12-02T09:00:00.000Z',
    documentMediaId: null,
  });

  it('asks once for each hold, at most four at a time, and keeps the holds in order', async () => {
    let inFlight = 0;
    let most = 0;
    const { calls, client } = scripted(async (call) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      const { holdId } = call.params.query as { holdId: string };
      return answered({ invoices: [invoice(holdId)] });
    });
    const ids = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h2', 'h1'];

    const invoices = await paymentsMilestones(client).invoicesFor!(ids);

    expect(calls).toHaveLength(6);
    expect(most).toBe(4);
    expect(invoices.map((i) => i.holdId)).toEqual(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
    expect(invoices[0]).toEqual({
      id: 'inv_h1',
      number: 'N-h1',
      kind: 'supply',
      holdId: 'h1',
      recipientRef: 'usr_buyer',
      issuedAt: new Date('2026-12-02T09:00:00.000Z'),
      documentMediaId: null,
    });
  });

  it('asks nothing for no holds', async () => {
    const { calls, client } = scripted(() => answered({ invoices: [] }));
    expect(await paymentsMilestones(client).invoicesFor!([])).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});
