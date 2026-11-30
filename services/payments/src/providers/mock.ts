// In-memory aggregator for local runs and tests (payments-ledger.md §7): deterministic refs,
// HMAC-signed webhooks with a replay window, and fault injection. Refused in production.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppError } from '@platform/kernel';
import {
  ProviderUnavailableError,
  type CheckoutOptions,
  type EmiRestriction,
  type PaymentProvider,
  type ProviderEvent,
  type SettlementLine,
  type SubMerchantKyc,
  type VerifiedWebhook,
  type VirtualAccount,
} from './types';

const REPLAY_WINDOW_MS = 5 * 60_000;
export const MOCK_SIGNATURE_HEADER = 'x-mock-signature';
export const MOCK_TIMESTAMP_HEADER = 'x-mock-timestamp';

type Operation =
  | 'checkoutOptions'
  | 'createOrder'
  | 'createVirtualAccount'
  | 'createPaymentLink'
  | 'createRefund'
  | 'createTransfer'
  | 'onboardSubMerchant'
  | 'closeSubMerchant'
  | 'createPlan'
  | 'createSubscription'
  | 'cancelSubscription'
  | 'fetchSettlementReport';

/** Made-up banks, so no real bank is shown with rates it never offered. */
const MOCK_ISSUERS = [
  { issuer: 'KONKAN', issuerName: 'Konkan Bank', rates: [1500, 1500, 1500, 1500] },
  { issuer: 'GODAVARI', issuerName: 'Godavari Bank', rates: [1400, 1400, 1450, 1450] },
  { issuer: 'NILGIRI', issuerName: 'Nilgiri Bank', rates: [1550, 1550, 1600, 1600] },
] as const;
const MOCK_TENURES = [3, 6, 9, 12] as const;

/**
 * The mock aggregator's checkout options (financing.md §6): three banks' card EMI at 3 to 12
 * months from ₹3,000, a pay-later provider, and two bank-funded offers. Fixed, so tests and the
 * local stack see the same numbers every run.
 */
export const MOCK_CHECKOUT_OPTIONS: CheckoutOptions = {
  emiPlans: MOCK_ISSUERS.flatMap((bank) =>
    MOCK_TENURES.map((tenureMonths, i) => ({
      issuer: bank.issuer,
      issuerName: bank.issuerName,
      tenureMonths,
      annualRateBps: bank.rates[i]!,
      minAmountPaise: 300_000n,
    })),
  ),
  payLater: [
    {
      provider: 'mock_paylater',
      name: 'Pay Later (test)',
      minAmountPaise: 50_000n,
      maxAmountPaise: 10_000_000n,
    },
  ],
  offers: [
    {
      ref: 'offer_mock_konkan_card',
      title: '10% off with Konkan Bank credit cards, up to ₹1,500',
      issuer: 'KONKAN',
      method: 'card',
      percentBps: 1_000,
      flatPaise: null,
      maxDiscountPaise: 150_000n,
      minAmountPaise: 500_000n,
      validUntil: new Date('2099-12-31T18:29:59.000Z'),
    },
    {
      ref: 'offer_mock_godavari_emi',
      title: '₹1,000 off on Godavari Bank card EMI',
      issuer: 'GODAVARI',
      method: 'emi',
      percentBps: null,
      flatPaise: 100_000n,
      maxDiscountPaise: null,
      minAmountPaise: 1_000_000n,
      validUntil: new Date('2099-12-31T18:29:59.000Z'),
    },
  ],
};

export interface MockWebhook {
  body: string;
  headers: Record<string, string>;
}

export class MockProvider implements PaymentProvider {
  readonly name = 'mock';
  private sequence = 0;
  /** Differs per process, so refs never repeat across restarts of a long-lived local database. */
  private readonly run = randomBytes(3).toString('hex');
  private readonly failures = new Map<Operation, number>();
  /** Calls that take effect but whose answer is lost, as after a timeout. */
  private readonly lostAnswers = new Map<Operation, number>();
  private readonly refundsById = new Map<string, string>();
  /** Every transfer made, by ref; a `transfer.failed` webhook marks one failed. */
  readonly transfers = new Map<
    string,
    {
      payoutId: string;
      attemptKey: string;
      linkedAccountRef: string;
      amountPaise: bigint;
      /** A direct transfer from {Brand}'s balance rather than from a payment. */
      fromBalance: boolean;
      failed: boolean;
    }
  >();
  /** Each party's latest linked account, with the KYC the aggregator received (tests inspect it). */
  readonly accounts = new Map<string, { providerAccountRef: string; kyc: SubMerchantKyc }>();
  /** Linked accounts by onboarding key: the same key returns the same account. */
  private readonly accountsByKey = new Map<string, string>();
  /** Linked accounts closed after a replacement; transfers to them are refused. */
  readonly closedAccounts = new Set<string>();
  readonly orders = new Map<
    string,
    { intentId: string; amountPaise: bigint; emi?: EmiRestriction | undefined }
  >();
  /** Settlement reports by IST day; tests put the lines the aggregator would report. */
  readonly reports = new Map<string, SettlementLine[]>();
  /**
   * What this aggregator did, by IST day, when it keeps its own report (a local launch rehearsal,
   * Payments' RECONCILE_TODAY): each capture and each settled transfer it announced, reported for
   * the day unless a test put that day's lines.
   */
  private readonly kept = new Map<string, SettlementLine[]>();
  /** The escrow balance the aggregator reports; undefined means it offers no such API. */
  escrowBalancePaise: bigint | undefined;

  constructor(
    private readonly secret: string,
    private readonly reporting: { keepsReport?: boolean } = {},
  ) {
    if (secret.length < 16) throw new Error('Mock webhook secret must be at least 16 characters.');
  }

  /** A transaction for this aggregator's own report, on its IST day (only when it keeps one). */
  private keep(line: Omit<SettlementLine, 'feePaise' | 'taxPaise'>): void {
    if (!this.reporting.keepsReport) return;
    const day = new Date(line.occurredAt.getTime() + 330 * 60_000).toISOString().slice(0, 10);
    this.kept.set(day, [...(this.kept.get(day) ?? []), { ...line, feePaise: 0n, taxPaise: 0n }]);
  }

  /** The next `times` calls to `operation` fail as if the aggregator were down. */
  failNext(operation: Operation, times = 1): void {
    this.failures.set(operation, times);
  }

  /** The next `times` calls to `operation` take effect, then fail as if the answer timed out. */
  loseAnswerNext(operation: Operation, times = 1): void {
    this.lostAnswers.set(operation, times);
  }

  private maybeFail(operation: Operation): void {
    const remaining = this.failures.get(operation) ?? 0;
    if (remaining > 0) {
      this.failures.set(operation, remaining - 1);
      throw new ProviderUnavailableError(operation);
    }
  }

  private maybeLoseAnswer(operation: Operation): void {
    const remaining = this.lostAnswers.get(operation) ?? 0;
    if (remaining > 0) {
      this.lostAnswers.set(operation, remaining - 1);
      throw new ProviderUnavailableError(operation);
    }
  }

  private nextRef(prefix: string): string {
    this.sequence += 1;
    return `${prefix}_mock_${this.run}_${String(this.sequence).padStart(6, '0')}`;
  }

  readonly links = new Map<string, { linkId: string; amountPaise: bigint }>();

  async createPaymentLink(input: { linkId: string; amountPaise: bigint }) {
    this.maybeFail('createPaymentLink');
    const providerLinkRef = this.nextRef('plink');
    this.links.set(providerLinkRef, { linkId: input.linkId, amountPaise: input.amountPaise });
    return { providerLinkRef, shortUrl: `https://pay.mock.example/${providerLinkRef}` };
  }

  async createOrder(input: {
    intentId: string;
    amountPaise: bigint;
    emi?: EmiRestriction | undefined;
  }) {
    this.maybeFail('createOrder');
    const providerOrderRef = this.nextRef('order');
    this.orders.set(providerOrderRef, {
      intentId: input.intentId,
      amountPaise: input.amountPaise,
      ...(input.emi ? { emi: input.emi } : {}),
    });
    return {
      providerOrderRef,
      checkout: {
        provider: this.name,
        orderRef: providerOrderRef,
        amountPaise: input.amountPaise.toString(),
        // A no-cost EMI order is paid by its plan only (financing.md F3).
        ...(input.emi
          ? {
              method: 'emi',
              emiTenureMonths: input.emi.tenureMonths,
              ...(input.emi.issuer ? { emiIssuer: input.emi.issuer } : {}),
            }
          : {}),
      },
    };
  }

  /** What the checkout offers; tests may replace it to see a plan change. */
  options: CheckoutOptions = MOCK_CHECKOUT_OPTIONS;

  async checkoutOptions(): Promise<CheckoutOptions> {
    this.maybeFail('checkoutOptions');
    return this.options;
  }

  /** Virtual accounts by ref, with their intent; closed ones refuse credits at a real bank. */
  readonly virtualAccounts = new Map<
    string,
    { intentId: string; amountPaise: bigint; closed: boolean; account: VirtualAccount }
  >();

  async createVirtualAccount(input: { intentId: string; amountPaise: bigint }) {
    this.maybeFail('createVirtualAccount');
    for (const known of this.virtualAccounts.values()) {
      if (known.intentId === input.intentId) return known.account;
    }
    const providerVaRef = this.nextRef('va');
    const digits = String(this.virtualAccounts.size + 1).padStart(10, '0');
    const account: VirtualAccount = {
      providerVaRef,
      accountNumber: `2223330${digits}`,
      ifsc: 'MOCK0000001',
      beneficiaryName: 'Brand Escrow (mock)',
      upiId: `brand.${digits}@mock`,
      upiQr: `upi://pay?pa=brand.${digits}@mock&pn=Brand&cu=INR`,
    };
    this.virtualAccounts.set(providerVaRef, {
      intentId: input.intentId,
      amountPaise: input.amountPaise,
      closed: false,
      account,
    });
    return account;
  }

  async closeVirtualAccount(providerVaRef: string) {
    const known = this.virtualAccounts.get(providerVaRef);
    if (known) this.virtualAccounts.set(providerVaRef, { ...known, closed: true });
  }

  async createRefund(input: { refundId: string }) {
    this.maybeFail('createRefund');
    const existing = this.refundsById.get(input.refundId);
    if (existing) return { providerRefundRef: existing };
    const providerRefundRef = this.nextRef('rfnd');
    this.refundsById.set(input.refundId, providerRefundRef);
    return { providerRefundRef };
  }

  async createTransfer(input: {
    payoutId: string;
    attemptKey: string;
    linkedAccountRef: string;
    amountPaise: bigint;
    fromBalance?: boolean | undefined;
    since?: Date | undefined;
  }) {
    this.maybeFail('createTransfer');
    if (this.closedAccounts.has(input.linkedAccountRef)) {
      throw new AppError('PROVIDER_REJECTED', 502, 'The linked account is closed.');
    }
    // One live transfer per payout, whatever the attempt key.
    const live = [...this.transfers].find(([, t]) => t.payoutId === input.payoutId && !t.failed);
    let providerTransferRef = live?.[0];
    if (!providerTransferRef) {
      providerTransferRef = this.nextRef('trf');
      this.transfers.set(providerTransferRef, {
        payoutId: input.payoutId,
        attemptKey: input.attemptKey,
        linkedAccountRef: input.linkedAccountRef,
        amountPaise: input.amountPaise,
        fromBalance: input.fromBalance === true,
        failed: false,
      });
    }
    this.maybeLoseAnswer('createTransfer');
    return { providerTransferRef };
  }

  async onboardSubMerchant(kyc: SubMerchantKyc, key: string = kyc.partyRef) {
    this.maybeFail('onboardSubMerchant');
    const existing = this.accountsByKey.get(key);
    if (existing) return { providerAccountRef: existing };
    const providerAccountRef = this.nextRef('acc');
    this.accountsByKey.set(key, providerAccountRef);
    this.accounts.set(kyc.partyRef, { providerAccountRef, kyc });
    return { providerAccountRef };
  }

  /** Forgets every linked account, as a fresh aggregator sandbox (tests). */
  clearAccounts(): void {
    this.accounts.clear();
    this.accountsByKey.clear();
    this.closedAccounts.clear();
  }

  async closeSubMerchant(providerAccountRef: string) {
    this.maybeFail('closeSubMerchant');
    this.closedAccounts.add(providerAccountRef);
  }

  /** The Pro plan's monthly plans by ref, with our id (pro-subscription.md §2). */
  readonly plans = new Map<string, { planId: string; amountPaise: bigint }>();
  /** Subscriptions by ref, with our id; their webhooks are what tests send. */
  readonly subscriptions = new Map<
    string,
    { subscriptionId: string; providerPlanRef: string; startAt: Date; totalCount: number }
  >();
  /** Refs cancelled, in order, once each. */
  readonly cancelledSubscriptions: string[] = [];

  async createPlan(input: { planId: string; amountPaise: bigint }) {
    this.maybeFail('createPlan');
    const known = [...this.plans].find(([, p]) => p.planId === input.planId);
    if (known) return { providerPlanRef: known[0] };
    const providerPlanRef = this.nextRef('plan');
    this.plans.set(providerPlanRef, { planId: input.planId, amountPaise: input.amountPaise });
    return { providerPlanRef };
  }

  async createSubscription(input: {
    subscriptionId: string;
    providerPlanRef: string;
    startAt: Date;
    totalCount: number;
  }) {
    this.maybeFail('createSubscription');
    const mine = [...this.subscriptions].find(([, s]) => s.subscriptionId === input.subscriptionId);
    let ref = mine?.[0];
    if (!ref) {
      ref = this.nextRef('sub');
      this.subscriptions.set(ref, { ...input });
    }
    this.maybeLoseAnswer('createSubscription');
    const authUrl = `https://pay.mock.example/subscriptions/${ref}`;
    return { providerSubscriptionRef: ref, authUrl };
  }

  async cancelSubscription(providerSubscriptionRef: string) {
    this.maybeFail('cancelSubscription');
    if (!this.cancelledSubscriptions.includes(providerSubscriptionRef)) {
      this.cancelledSubscriptions.push(providerSubscriptionRef);
    }
  }

  /** Forgets every plan and subscription, as a fresh sandbox (tests). */
  clearSubscriptions(): void {
    this.plans.clear();
    this.subscriptions.clear();
    this.cancelledSubscriptions.length = 0;
  }

  async fetchSettlementReport(reportDate: string): Promise<SettlementLine[]> {
    this.maybeFail('fetchSettlementReport');
    return this.reports.get(reportDate) ?? this.kept.get(reportDate) ?? [];
  }

  async fetchEscrowBalance() {
    if (this.escrowBalancePaise === undefined) return null;
    return { balancePaise: this.escrowBalancePaise, asOf: new Date() };
  }

  private sign(timestamp: string, body: string): string {
    return createHmac('sha256', this.secret).update(`${timestamp}.${body}`).digest('hex');
  }

  /** Builds a signed webhook the way the aggregator would send it; a failed transfer stays failed. */
  webhook(event: ProviderEvent, options: { eventId?: string; at: Date }): MockWebhook {
    if (event.type === 'transfer.failed') {
      const transfer = this.transfers.get(event.providerTransferRef);
      if (transfer) this.transfers.set(event.providerTransferRef, { ...transfer, failed: true });
    }
    const body = JSON.stringify({
      id: options.eventId ?? this.nextRef('evt'),
      type: event.type === 'ignored' ? event.rawType : event.type,
      data: event,
    });
    const timestamp = String(options.at.getTime());
    return {
      body,
      headers: {
        'content-type': 'application/json',
        [MOCK_TIMESTAMP_HEADER]: timestamp,
        [MOCK_SIGNATURE_HEADER]: this.sign(timestamp, body),
      },
    };
  }

  verifyWebhook(rawBody: Buffer, headers: Record<string, unknown>, now: Date): VerifiedWebhook {
    const timestamp = headers[MOCK_TIMESTAMP_HEADER];
    const signature = headers[MOCK_SIGNATURE_HEADER];
    if (typeof timestamp !== 'string' || typeof signature !== 'string') {
      return { valid: false, reason: 'missing_signature' };
    }
    const body = rawBody.toString('utf8');
    const expected = Buffer.from(this.sign(timestamp, body), 'hex');
    const given = Buffer.from(signature, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return { valid: false, reason: 'bad_signature' };
    }
    if (Math.abs(now.getTime() - Number(timestamp)) > REPLAY_WINDOW_MS) {
      return { valid: false, reason: 'outside_replay_window' };
    }
    const payload = JSON.parse(body) as { id: string; type: string; data: ProviderEvent };
    const known = [
      'payment.captured',
      'payment.failed',
      'refund.processed',
      'refund.failed',
      'transfer.settled',
      'transfer.failed',
      'submerchant.updated',
      'payment_link.paid',
      'virtual_account.credited',
      'subscription.authenticated',
      'subscription.charged',
      'subscription.halted',
      'subscription.cancelled',
    ];
    const event: ProviderEvent = known.includes(payload.type)
      ? payload.data
      : { type: 'ignored', rawType: payload.type };
    if (event.type === 'payment.captured') {
      this.keep({
        type: 'payment',
        providerRef: event.providerPaymentRef,
        amountPaise: BigInt(event.amountPaise),
        occurredAt: now,
      });
    }
    // A transfer is reported once it settled, as an aggregator's report lists it.
    const transfer =
      event.type === 'transfer.settled' && this.transfers.get(event.providerTransferRef);
    if (event.type === 'transfer.settled' && transfer) {
      this.keep({
        type: 'transfer',
        providerRef: event.providerTransferRef,
        amountPaise: transfer.amountPaise,
        occurredAt: now,
      });
    }
    return { valid: true, eventId: payload.id, rawType: payload.type, event, payload };
  }
}
