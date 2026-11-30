// Razorpay adapter (payments-ledger.md §7, ADR-0012): Orders, Refunds, Route transfers and
// linked accounts, the combined settlement report, and webhooks. Refunds and transfers are made
// idempotent by looking for our id in the notes of what already exists before creating anything.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  ProviderUnavailableError,
  type BankOffer,
  type CheckoutOptions,
  type EmiPlan,
  type EmiRestriction,
  type PaymentProvider,
  type ProviderEvent,
  type SettlementLine,
  type SubMerchantKyc,
  type VerifiedWebhook,
} from './types';

export const RAZORPAY_SIGNATURE_HEADER = 'x-razorpay-signature';
export const RAZORPAY_EVENT_ID_HEADER = 'x-razorpay-event-id';
const DEFAULT_BASE_URL = 'https://api.razorpay.com';
const DEFAULT_TIMEOUT_MS = 10_000;
const REPORT_PAGE = 1000;

export interface RazorpayOptions {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  baseUrl?: string | undefined;
  fetch?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
  /**
   * The bank offers set up on the account (financing.md §6): Razorpay has no API listing them,
   * so they come from configuration (`RAZORPAY_OFFERS`), issuer-funded only (Q2).
   */
  offers?: readonly BankOffer[] | undefined;
}

type Notes = Record<string, string | undefined> | null | undefined;
interface Entity {
  id: string;
  notes?: Notes;
}
interface Collection<T> {
  items: T[];
}
interface TransferEntity extends Entity {
  status?: string;
}
/** Transfers that moved no money (or took it back): a new one may be made for the payout. */
const DEAD_TRANSFERS = new Set(['failed', 'reversed']);
/** A direct transfer's search for an earlier one: pages of this many, at most this many pages. */
const TRANSFER_PAGE = 100;
const MAX_TRANSFER_PAGES = 50;
interface ReconItem {
  entity_id: string;
  type: string;
  debit: number;
  credit: number;
  amount: number;
  fee: number | null;
  tax: number | null;
  settled: boolean;
  settlement_id: string | null;
  created_at: number;
  settled_at: number | null;
}

type Raw = Record<string, unknown>;
const at = (raw: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>((value, key) => (value as Raw | undefined)?.[key], raw);
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const paise = (value: unknown): string => String(typeof value === 'number' ? value : 0);
const unix = (seconds: number) => new Date(seconds * 1000);

/** Razorpay's bank codes as customers know them. */
const ISSUER_NAMES: Readonly<Record<string, string>> = {
  HDFC: 'HDFC Bank',
  ICIC: 'ICICI Bank',
  UTIB: 'Axis Bank',
  SBIN: 'State Bank of India',
  KKBK: 'Kotak Mahindra Bank',
  BARB: 'Bank of Baroda',
  INDB: 'IndusInd Bank',
  RATN: 'RBL Bank',
  YESB: 'Yes Bank',
  AMEX: 'American Express',
};

/**
 * `GET /v1/methods`' `emi_plans` (`{ HDFC: { min_amount, plans: { "3": 15, "6": 15 } } }`,
 * rates in percent, possibly with decimals) and its pay-later flags, as checkout options. A rate
 * is turned into basis points from its decimal text, never through a float multiplication.
 */
export function toCheckoutOptions(methods: Raw, offers: readonly BankOffer[]): CheckoutOptions {
  const emiPlans: EmiPlan[] = [];
  const plans = (methods.emi_plans as Raw | undefined) ?? {};
  for (const [issuer, raw] of Object.entries(plans)) {
    const min = at(raw, 'min_amount');
    const rates = (at(raw, 'plans') as Raw | undefined) ?? {};
    for (const [months, rate] of Object.entries(rates)) {
      const tenureMonths = Number(months);
      const bps = percentToBps(rate);
      if (!Number.isInteger(tenureMonths) || tenureMonths <= 0 || bps === null) continue;
      emiPlans.push({
        issuer,
        issuerName: ISSUER_NAMES[issuer] ?? issuer,
        tenureMonths,
        annualRateBps: bps,
        minAmountPaise: BigInt(typeof min === 'number' && Number.isInteger(min) ? min : 0),
      });
    }
  }
  const payLater = Object.entries((methods.paylater as Raw | undefined) ?? {})
    .filter(([, enabled]) => enabled === true)
    .map(([provider]) => ({
      provider,
      name: provider,
      minAmountPaise: 0n,
      maxAmountPaise: 0n,
    }));
  emiPlans.sort((a, b) => a.issuer.localeCompare(b.issuer) || a.tenureMonths - b.tenureMonths);
  return { emiPlans, payLater, offers: [...offers] };
}

const OfferConfig = z.array(
  z
    .object({
      ref: z.string().min(1).max(64),
      title: z.string().min(1).max(120),
      issuer: z.string().min(2).max(20),
      method: z.enum(['card', 'emi', 'upi', 'netbanking']),
      percentBps: z.number().int().min(1).max(10_000).nullable(),
      flatPaise: z
        .string()
        .regex(/^[1-9]\d{0,12}$/)
        .nullable(),
      maxDiscountPaise: z
        .string()
        .regex(/^[1-9]\d{0,12}$/)
        .nullable(),
      minAmountPaise: z.string().regex(/^(0|[1-9]\d{0,12})$/),
      validUntil: z.iso.datetime(),
    })
    .refine((o) => (o.percentBps === null) !== (o.flatPaise === null), 'percent or flat'),
);

/**
 * `RAZORPAY_OFFERS`: the account's bank offers as JSON (financing.md §6); unset means none. A
 * malformed value refuses to boot rather than showing offers the checkout will not apply.
 */
export function parseRazorpayOffers(json: string | undefined): BankOffer[] {
  if (!json) return [];
  return OfferConfig.parse(JSON.parse(json)).map((o) => ({
    ref: o.ref,
    title: o.title,
    issuer: o.issuer,
    method: o.method,
    percentBps: o.percentBps,
    flatPaise: o.flatPaise === null ? null : BigInt(o.flatPaise),
    maxDiscountPaise: o.maxDiscountPaise === null ? null : BigInt(o.maxDiscountPaise),
    minAmountPaise: BigInt(o.minAmountPaise),
    validUntil: new Date(o.validUntil),
  }));
}

/** `15`, `15.5` or `"14.99"` percent as basis points; null for anything else. */
function percentToBps(rate: unknown): number | null {
  const text = typeof rate === 'number' || typeof rate === 'string' ? String(rate) : '';
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

/** The duration of an EMI payment's plan, where the payment carries one. */
function emiDuration(payment: unknown): number | undefined {
  const months = at(payment, 'emi_plan', 'duration') ?? at(payment, 'emi', 'duration');
  return typeof months === 'number' && Number.isInteger(months) ? months : undefined;
}

/** Maps a verified Razorpay webhook body to the provider-neutral event. */
export function toProviderEvent(body: Raw): ProviderEvent {
  const type = str(body.event) ?? '';
  const payment = at(body, 'payload', 'payment', 'entity');
  const refund = at(body, 'payload', 'refund', 'entity');
  const transfer = at(body, 'payload', 'transfer', 'entity');
  const link = at(body, 'payload', 'payment_link', 'entity');
  const subscription = at(body, 'payload', 'subscription', 'entity');
  const subscriptionRef = str(at(subscription, 'id')) ?? '';
  // A subscription's payment (pro-subscription.md §6) goes through an invoice of the aggregator's;
  // its `subscription.charged` carries it, so its own payment events are not a hold's.
  if (type.startsWith('payment.') && str(at(payment, 'invoice_id'))) {
    return { type: 'ignored', rawType: type };
  }
  switch (type) {
    case 'subscription.authenticated':
    case 'subscription.activated':
      return { type: 'subscription.authenticated', providerSubscriptionRef: subscriptionRef };
    case 'subscription.charged': {
      const start = at(subscription, 'current_start');
      const end = at(subscription, 'current_end');
      if (typeof start !== 'number' || typeof end !== 'number') {
        return { type: 'ignored', rawType: type };
      }
      return {
        type,
        providerSubscriptionRef: subscriptionRef,
        providerPaymentRef: str(at(payment, 'id')) ?? '',
        amountPaise: paise(at(payment, 'amount')),
        periodStart: unix(start).toISOString(),
        periodEnd: unix(end).toISOString(),
      };
    }
    case 'subscription.halted':
      return { type, providerSubscriptionRef: subscriptionRef };
    case 'subscription.cancelled':
    case 'subscription.completed':
      return { type: 'subscription.cancelled', providerSubscriptionRef: subscriptionRef };
    case 'payment_link.paid':
      return {
        type,
        providerLinkRef: str(at(link, 'id')) ?? '',
        providerOrderRef: str(at(link, 'order_id')) ?? str(at(payment, 'order_id')) ?? '',
        providerPaymentRef: str(at(payment, 'id')) ?? '',
        amountPaise: paise(at(payment, 'amount')),
        method: str(at(payment, 'method')),
      };
    case 'virtual_account.credited':
      // A bank transfer to a virtual account (bank-transfers.md §4): the payment it made.
      return {
        type,
        providerVaRef: str(at(body, 'payload', 'virtual_account', 'entity', 'id')) ?? '',
        providerPaymentRef: str(at(payment, 'id')) ?? '',
        amountPaise: paise(at(payment, 'amount')),
        // The sending bank's reference (money-edges.md M3), where Smart Collect gives one.
        utr: str(at(body, 'payload', 'bank_transfer', 'entity', 'utr')),
      };
    case 'payment.captured':
      // A virtual account's payment has no order: its `virtual_account.credited` carries it.
      if (!str(at(payment, 'order_id'))) return { type: 'ignored', rawType: type };
      return {
        type,
        providerOrderRef: str(at(payment, 'order_id')) ?? '',
        providerPaymentRef: str(at(payment, 'id')) ?? '',
        amountPaise: paise(at(payment, 'amount')),
        method: str(at(payment, 'method')),
        offerRef: str(at(payment, 'offer_id')),
        emiTenureMonths: emiDuration(payment),
        // The issuing bank of a card EMI (financing.md F3); a missing one is not the plan's.
        emiIssuer: str(at(payment, 'card', 'issuer')) ?? str(at(payment, 'bank')),
      };
    case 'payment.failed':
      return {
        type,
        providerOrderRef: str(at(payment, 'order_id')) ?? '',
        providerPaymentRef: str(at(payment, 'id')) ?? '',
        failureCode: str(at(payment, 'error_code')) ?? 'unknown',
      };
    case 'refund.processed':
      return {
        type,
        providerRefundRef: str(at(refund, 'id')) ?? '',
        refundId: str(at(refund, 'notes', 'refund_id')),
      };
    case 'refund.failed':
      return {
        type,
        providerRefundRef: str(at(refund, 'id')) ?? '',
        refundId: str(at(refund, 'notes', 'refund_id')),
        failureCode: str(at(refund, 'error_code')) ?? 'refund_failed',
      };
    // `processed` means the money reached the linked account: our debt to the payee is paid.
    case 'transfer.processed':
      return {
        type: 'transfer.settled',
        providerTransferRef: str(at(transfer, 'id')) ?? '',
        payoutId: str(at(transfer, 'notes', 'payout_id')),
      };
    case 'transfer.failed':
      return {
        type: 'transfer.failed',
        providerTransferRef: str(at(transfer, 'id')) ?? '',
        payoutId: str(at(transfer, 'notes', 'payout_id')),
        failureCode: str(at(transfer, 'error', 'code')) ?? 'transfer_failed',
      };
    case 'product.route.activated':
    case 'product.route.needs_clarification':
      return {
        type: 'submerchant.updated',
        providerAccountRef: str(body.account_id) ?? '',
        status: type === 'product.route.activated' ? 'activated' : 'needs_clarification',
      };
    default:
      return { type: 'ignored', rawType: type };
  }
}

/** Turns the combined report into lines, adding one `settlement` line per payout to {Brand}. */
export function toSettlementLines(items: ReconItem[]): SettlementLine[] {
  const known = new Set(['payment', 'refund', 'transfer', 'adjustment']);
  const lines: SettlementLine[] = items.map((item) => ({
    type: (known.has(item.type) ? item.type : 'adjustment') as SettlementLine['type'],
    providerRef: item.entity_id,
    amountPaise: BigInt(item.amount),
    feePaise: BigInt(item.fee ?? 0),
    taxPaise: BigInt(item.tax ?? 0),
    occurredAt: unix(item.created_at),
  }));
  const settlements = new Map<string, { net: bigint; at: number }>();
  for (const item of items) {
    if (!item.settled || !item.settlement_id) continue;
    const current = settlements.get(item.settlement_id) ?? { net: 0n, at: 0 };
    current.net += BigInt(item.credit) - BigInt(item.debit);
    current.at = Math.max(current.at, item.settled_at ?? item.created_at);
    settlements.set(item.settlement_id, current);
  }
  for (const [ref, { net, at: when }] of settlements) {
    if (net <= 0n) continue;
    lines.push({
      type: 'settlement',
      providerRef: ref,
      amountPaise: net,
      feePaise: 0n,
      taxPaise: 0n,
      occurredAt: unix(when),
    });
  }
  return lines;
}

/** Razorpay's subscription states that charge no more. */
const STOPPED_SUBSCRIPTIONS = new Set(['cancelled', 'completed', 'expired']);

export class RazorpayProvider implements PaymentProvider {
  readonly name = 'razorpay';
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly authorization: string;

  constructor(private readonly options: RazorpayOptions) {
    if (options.webhookSecret.length < 16) {
      throw new Error('Razorpay webhook secret must be at least 16 characters.');
    }
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.fetchImpl = options.fetch ?? fetch;
    const credentials = Buffer.from(`${options.keyId}:${options.keySecret}`).toString('base64');
    this.authorization = `Basic ${credentials}`;
  }

  private async call<T>(
    operation: string,
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          authorization: this.authorization,
          'content-type': 'application/json',
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
    } catch (error) {
      throw new ProviderUnavailableError(operation, error);
    }
    if (res.status === 429 || res.status >= 500) throw new ProviderUnavailableError(operation);
    const json = (await res.json().catch(() => ({}))) as Raw;
    if (!res.ok) {
      // A refusal (bad account, invalid amount) is not retried as an outage.
      throw new AppError('PROVIDER_REJECTED', 502, `Razorpay refused ${operation}.`, {
        status: res.status,
        code: str(at(json, 'error', 'code')),
        reason: str(at(json, 'error', 'description')),
      });
    }
    return json as T;
  }

  async createPaymentLink(input: {
    linkId: string;
    amountPaise: bigint;
    description: string;
    expiresAt: Date;
  }) {
    // No transfers on the link: the payee is paid at release, like every other hold.
    const link = await this.call<Entity & { short_url?: string }>(
      'createPaymentLink',
      'POST',
      '/v1/payment_links',
      {
        amount: Number(input.amountPaise),
        currency: 'INR',
        accept_partial: false,
        description: input.description,
        reference_id: input.linkId,
        expire_by: Math.floor(input.expiresAt.getTime() / 1000),
        notify: { sms: false, email: false },
        reminder_enable: false,
        notes: { link_id: input.linkId },
      },
      input.linkId,
    );
    return { providerLinkRef: link.id, shortUrl: link.short_url ?? '' };
  }

  async createOrder(input: {
    intentId: string;
    amountPaise: bigint;
    customerRef: string;
    emi?: EmiRestriction | undefined;
  }) {
    const order = await this.call<Entity>('createOrder', 'POST', '/v1/orders', {
      amount: Number(input.amountPaise),
      currency: 'INR',
      receipt: input.intentId,
      notes: {
        intent_id: input.intentId,
        customer_ref: input.customerRef,
        ...(input.emi ? { emi_tenure: String(input.emi.tenureMonths) } : {}),
      },
    });
    return {
      providerOrderRef: order.id,
      checkout: {
        provider: this.name,
        key: this.options.keyId,
        orderId: order.id,
        amountPaise: input.amountPaise.toString(),
        currency: 'INR',
        // A no-cost EMI order (financing.md F3): the checkout shows the EMI block only.
        ...(input.emi
          ? {
              method: 'emi',
              emiTenureMonths: input.emi.tenureMonths,
              ...(input.emi.issuer ? { emiIssuer: input.emi.issuer } : {}),
              config: {
                display: {
                  blocks: {
                    emi: {
                      name: `EMI for ${input.emi.tenureMonths} months`,
                      instruments: [
                        {
                          method: 'emi',
                          ...(input.emi.issuer ? { issuers: [input.emi.issuer] } : {}),
                        },
                      ],
                    },
                  },
                  sequence: ['block.emi'],
                  preferences: { show_default_blocks: false },
                },
              },
            }
          : {}),
      },
    };
  }

  async checkoutOptions(): Promise<CheckoutOptions> {
    const methods = await this.call<Raw>('checkoutOptions', 'GET', '/v1/methods');
    return toCheckoutOptions(methods, this.options.offers ?? []);
  }

  /**
   * Smart Collect (bank-transfers.md §4): a virtual account with a bank account and a VPA, for
   * one intent, closing itself at `closeBy`. One already made for the intent is returned.
   */
  async createVirtualAccount(input: {
    intentId: string;
    amountPaise: bigint;
    customerRef: string;
    closeBy: Date;
  }) {
    // No `amount_expected`: what arrives is checked here (B2), and an over-payment is refunded
    // rather than refused upstream. Each intent asks once (a new intent id per request).
    const va = await this.call<Raw>(
      'createVirtualAccount',
      'POST',
      '/v1/virtual_accounts',
      {
        receivers: { types: ['bank_account', 'vpa'] },
        description: `Payment ${input.intentId}`,
        close_by: Math.floor(input.closeBy.getTime() / 1000),
        notes: { intent_id: input.intentId, customer_ref: input.customerRef },
      },
      input.intentId,
    );
    const receivers = (at(va, 'receivers') as Raw[] | undefined) ?? [];
    const bank = receivers.find((r) => r.entity === 'bank_account');
    const vpa = receivers.find((r) => r.entity === 'vpa');
    const upiId = str(at(vpa, 'address')) ?? '';
    return {
      providerVaRef: str(at(va, 'id')) ?? '',
      accountNumber: str(at(bank, 'account_number')) ?? '',
      ifsc: str(at(bank, 'ifsc')) ?? '',
      beneficiaryName: str(at(bank, 'name')) ?? '',
      upiId,
      // No amount in the QR: UPI apps cap a payment below most of these, and the bank transfer
      // details carry the amount (bank-transfers.md §4).
      upiQr: `upi://pay?pa=${encodeURIComponent(upiId)}&cu=INR`,
    };
  }

  async closeVirtualAccount(providerVaRef: string) {
    try {
      await this.call<Raw>(
        'closeVirtualAccount',
        'POST',
        `/v1/virtual_accounts/${encodeURIComponent(providerVaRef)}/close`,
      );
    } catch (error) {
      // One closed already (by its `close_by`, or a repeat) is refused with a 400 that says so;
      // any other refusal stays a failure, tried again later.
      const details =
        error instanceof AppError
          ? (error.details as { status?: number; reason?: string } | undefined)
          : undefined;
      if (details?.status !== 400 || !/closed/i.test(details.reason ?? '')) throw error;
    }
  }

  async createRefund(input: { refundId: string; providerPaymentRef: string; amountPaise: bigint }) {
    const path = `/v1/payments/${encodeURIComponent(input.providerPaymentRef)}/refunds`;
    const existing = await this.call<Collection<Entity>>('createRefund', 'GET', path);
    const found = existing.items.find((r) => r.notes?.refund_id === input.refundId);
    if (found) return { providerRefundRef: found.id };
    const refund = await this.call<Entity>(
      'createRefund',
      'POST',
      `/v1/payments/${encodeURIComponent(input.providerPaymentRef)}/refund`,
      {
        amount: Number(input.amountPaise),
        receipt: input.refundId,
        notes: { refund_id: input.refundId },
      },
    );
    return { providerRefundRef: refund.id };
  }

  async createTransfer(input: {
    payoutId: string;
    attemptKey: string;
    providerPaymentRef: string;
    linkedAccountRef: string;
    amountPaise: bigint;
    fromBalance?: boolean | undefined;
  }) {
    if (input.fromBalance) return this.createDirectTransfer(input);
    const path = `/v1/payments/${encodeURIComponent(input.providerPaymentRef)}/transfers`;
    const existing = await this.call<Collection<TransferEntity>>('createTransfer', 'GET', path);
    // Any live transfer of this payout, under any attempt key: a retry after a timed-out first
    // transfer that in fact landed must not pay the payee twice (R1-52).
    const live = existing.items.find(
      (t) => t.notes?.payout_id === input.payoutId && !DEAD_TRANSFERS.has(t.status ?? ''),
    );
    if (live) return { providerTransferRef: live.id };
    const created = await this.call<Collection<Entity>>('createTransfer', 'POST', path, {
      transfers: [
        {
          account: input.linkedAccountRef,
          amount: Number(input.amountPaise),
          currency: 'INR',
          notes: { payout_id: input.payoutId, attempt_key: input.attemptKey },
          on_hold: false,
        },
      ],
    });
    const transfer = created.items[0];
    if (!transfer) throw new ProviderUnavailableError('createTransfer');
    return { providerTransferRef: transfer.id };
  }

  /**
   * Route's direct transfer from the merchant balance (promotions.md §5). The payout's live
   * transfer is looked for by its note among every transfer made since the payout was (a page at
   * a time), so a retry after a lost answer never pays twice (R1-52); when they cannot all be
   * read, nothing is created and the payout waits for its retry or Finance. The attempt key is
   * the idempotency key too.
   */
  private async createDirectTransfer(input: {
    payoutId: string;
    attemptKey: string;
    linkedAccountRef: string;
    amountPaise: bigint;
    since?: Date | undefined;
  }) {
    // A minute's slack for clocks; without a start, the last day's.
    const from = Math.floor(((input.since?.getTime() ?? Date.now() - 86_400_000) - 60_000) / 1000);
    for (let page = 0; ; page += 1) {
      if (page >= MAX_TRANSFER_PAGES) throw new ProviderUnavailableError('createTransfer');
      const found = await this.call<Collection<TransferEntity>>(
        'createTransfer',
        'GET',
        `/v1/transfers?from=${from}&count=${TRANSFER_PAGE}&skip=${page * TRANSFER_PAGE}`,
      );
      const live = found.items.find(
        (t) => t.notes?.payout_id === input.payoutId && !DEAD_TRANSFERS.has(t.status ?? ''),
      );
      if (live) return { providerTransferRef: live.id };
      if (found.items.length < TRANSFER_PAGE) break;
    }
    const created = await this.call<Entity>(
      'createTransfer',
      'POST',
      '/v1/transfers',
      {
        account: input.linkedAccountRef,
        amount: Number(input.amountPaise),
        currency: 'INR',
        notes: { payout_id: input.payoutId, attempt_key: input.attemptKey },
      },
      input.attemptKey,
    );
    return { providerTransferRef: created.id };
  }

  async onboardSubMerchant(kyc: SubMerchantKyc, key: string = kyc.partyRef) {
    const account = await this.call<Entity>(
      'onboardSubMerchant',
      'POST',
      '/v2/accounts',
      {
        type: 'route',
        tnc_accepted: true,
        reference_id: key,
        legal_business_name: kyc.legalName,
        business_type: kyc.businessType,
        email: kyc.email,
        ...(kyc.phone ? { phone: kyc.phone } : {}),
        legal_info: { pan: kyc.pan, ...(kyc.gstin ? { gst: kyc.gstin } : {}) },
        settlement_accounts: [
          {
            method: 'bank_account',
            bank_account: {
              account_number: kyc.bank.accountNumber,
              beneficiary_name: kyc.bank.holderName,
              code_type: 'ifsc',
              code: kyc.bank.ifsc,
              currency: 'INR',
              is_default: true,
            },
          },
        ],
      },
      // Onboarding a party twice must not open two linked accounts.
      `onboard-${key}`,
    );
    return { providerAccountRef: account.id };
  }

  /** A monthly plan (Subscriptions), keyed by our id so a retry makes no second plan. */
  async createPlan(input: { planId: string; amountPaise: bigint; name: string }) {
    const plan = await this.call<Entity>(
      'createPlan',
      'POST',
      '/v1/plans',
      {
        period: 'monthly',
        interval: 1,
        item: { name: input.name, amount: Number(input.amountPaise), currency: 'INR' },
        notes: { plan_id: input.planId },
      },
      `plan-${input.planId}`,
    );
    return { providerPlanRef: plan.id };
  }

  /** The vendor authorises the mandate at `short_url`; charges start at `start_at`. */
  async createSubscription(input: {
    subscriptionId: string;
    providerPlanRef: string;
    startAt: Date;
    totalCount: number;
  }) {
    const subscription = await this.call<Entity & { short_url?: string }>(
      'createSubscription',
      'POST',
      '/v1/subscriptions',
      {
        plan_id: input.providerPlanRef,
        total_count: input.totalCount,
        customer_notify: 1,
        // A start in the past is refused: within the minute is "now".
        ...(input.startAt.getTime() > Date.now() + 60_000
          ? { start_at: Math.floor(input.startAt.getTime() / 1000) }
          : {}),
        notes: { subscription_id: input.subscriptionId },
      },
      `subscription-${input.subscriptionId}`,
    );
    return { providerSubscriptionRef: subscription.id, authUrl: subscription.short_url ?? '' };
  }

  /** Cancels at once (the paid period is honoured by Network, not the aggregator). */
  async cancelSubscription(providerSubscriptionRef: string) {
    const path = `/v1/subscriptions/${encodeURIComponent(providerSubscriptionRef)}`;
    try {
      await this.call<Entity>('cancelSubscription', 'POST', `${path}/cancel`, {
        cancel_at_cycle_end: 0,
      });
    } catch (error) {
      if (!(error instanceof AppError) || error.details?.status !== 400) throw error;
      // Razorpay refuses to cancel one already stopped; any other refusal is not a cancellation,
      // so the subscription is read to tell them apart.
      const current = await this.call<Entity & { status?: string }>(
        'fetchSubscription',
        'GET',
        path,
      );
      if (!STOPPED_SUBSCRIPTIONS.has(current.status ?? '')) throw error;
    }
  }

  /** Deletes the linked account (Route v2); one Razorpay no longer knows is already closed. */
  async closeSubMerchant(providerAccountRef: string) {
    try {
      await this.call<Entity>(
        'closeSubMerchant',
        'DELETE',
        `/v2/accounts/${encodeURIComponent(providerAccountRef)}`,
      );
    } catch (error) {
      if (error instanceof AppError && error.details?.status === 404) return;
      throw error;
    }
  }

  async fetchSettlementReport(reportDate: string): Promise<SettlementLine[]> {
    const [year, month, day] = reportDate.split('-');
    const items: ReconItem[] = [];
    for (let skip = 0; ; skip += REPORT_PAGE) {
      const query = `year=${year}&month=${month}&day=${Number(day)}&count=${REPORT_PAGE}&skip=${skip}`;
      const page = await this.call<Collection<ReconItem>>(
        'fetchSettlementReport',
        'GET',
        `/v1/settlements/recon/combined?${query}`,
      );
      items.push(...page.items);
      if (page.items.length < REPORT_PAGE) break;
    }
    return toSettlementLines(items);
  }

  /**
   * Razorpay signs the body only, so there is no timestamp to bound replays; redelivery for
   * hours is normal. Replays are dropped by the unique event id instead (ADR-0012).
   */
  verifyWebhook(rawBody: Buffer, headers: Record<string, unknown>): VerifiedWebhook {
    const signature = headers[RAZORPAY_SIGNATURE_HEADER];
    const eventId = headers[RAZORPAY_EVENT_ID_HEADER];
    if (typeof signature !== 'string') return { valid: false, reason: 'missing_signature' };
    if (typeof eventId !== 'string' || eventId === '') {
      return { valid: false, reason: 'missing_event_id' };
    }
    const expected = createHmac('sha256', this.options.webhookSecret).update(rawBody).digest();
    const given = Buffer.from(signature, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return { valid: false, reason: 'bad_signature' };
    }
    const payload = JSON.parse(rawBody.toString('utf8')) as Raw;
    return {
      valid: true,
      eventId,
      rawType: str(payload.event) ?? 'unknown',
      event: toProviderEvent(payload),
      payload,
    };
  }
}
