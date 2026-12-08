// Payments for checkouts in memory (docs/design/marketplace-orders.md §6), on top of the harness's
// milestone fake so holds, refunds, disputes and releases are one picture: a split intent opens a
// hold per share, a return's refund clears the order's own dispute first and is refused while
// another party's stands, and releases carry the freight's fields through.
import { AppError } from '@platform/kernel';
import type {
  CheckoutOptions,
  CheckoutPayments,
  TransferCredit,
  TransferIntent,
} from '../src/modules/commerce';
import { fakeRefundId, type fakeMilestonePayments } from './harness';

export { fakeRefundId };

/** The aggregator's options as the mock's (financing.md §6): HDFC and ICICI EMI, pay-later, offers. */
export const FAKE_CHECKOUT_OPTIONS: CheckoutOptions = {
  emiPlans: [
    {
      issuer: 'HDFC',
      issuerName: 'HDFC Bank',
      tenureMonths: 3,
      annualRateBps: 1500,
      minAmountPaise: 300_000n,
    },
    {
      issuer: 'HDFC',
      issuerName: 'HDFC Bank',
      tenureMonths: 6,
      annualRateBps: 1500,
      minAmountPaise: 300_000n,
    },
    {
      issuer: 'HDFC',
      issuerName: 'HDFC Bank',
      tenureMonths: 12,
      annualRateBps: 1500,
      minAmountPaise: 300_000n,
    },
    {
      issuer: 'ICICI',
      issuerName: 'ICICI Bank',
      tenureMonths: 6,
      annualRateBps: 1400,
      minAmountPaise: 300_000n,
    },
    {
      issuer: 'ZERO',
      issuerName: 'Zero Bank',
      tenureMonths: 6,
      annualRateBps: 0,
      minAmountPaise: 300_000n,
    },
  ],
  payLater: [
    {
      provider: 'mock_paylater',
      name: 'Pay Later (mock)',
      minAmountPaise: 50_000n,
      maxAmountPaise: 10_000_000n,
    },
  ],
  offers: [
    {
      ref: 'offer_mock_hdfc_card',
      title: '10% off with HDFC Bank credit cards, up to ₹1,500',
      issuer: 'HDFC',
      method: 'card',
      percentBps: 1_000,
      flatPaise: null,
      maxDiscountPaise: 150_000n,
      minAmountPaise: 500_000n,
      validUntil: new Date('2099-12-31T18:29:59.000Z'),
    },
  ],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A transfer's account as the mock aggregator opens it: one per intent (bank-transfers.md B1). */
const transferDetails = (
  intentId: string,
  shares: readonly { amountPaise: bigint; contributionPaise?: bigint | undefined }[],
  closes: Date | undefined,
): Record<string, unknown> => ({
  kind: 'bank_transfer',
  vaRef: `va_${intentId}`,
  accountNumber: '22233300000000009',
  ifsc: 'MOCK0000001',
  beneficiaryName: 'Brand Escrow (mock)',
  upiId: 'brand.0000000009@mock',
  upiQr: 'upi://pay?pa=brand.0000000009@mock&pn=Brand&cu=INR',
  amountPaise: String(
    shares.reduce((sum, s) => sum + s.amountPaise - (s.contributionPaise ?? 0n), 0n),
  ),
  ...(closes ? { closesAt: closes.toISOString() } : {}),
});

export function fakeCheckoutPayments(payments: ReturnType<typeof fakeMilestonePayments>) {
  const unavailable = () => new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments is down.');
  /** The split intents opened, by idempotency key: their shares in order. */
  const opened = new Map<
    string,
    { intentId: string; holds: { holdId: string; purposeRef: string }[] }
  >();
  /** {Brand}'s contribution to each share's hold, by seller order (promotions.md §5). */
  const contributions = new Map<string, bigint>();
  /** {Brand}'s refunds of sample fees (samples.md S6), by idempotency key: one refund a key. */
  const platformRefunds = new Map<
    string,
    { refundId: string; holdId: string; amountPaise: bigint; reason: string; status: string }
  >();
  /** What is left of what the customer paid into a hold, where a test says (samples.md S7). */
  const refundable = new Map<string, bigint>();
  const answer = (r: { refundId: string; status: string; amountPaise: bigint }) => ({
    refundId: r.refundId,
    status: r.status,
    amountPaise: r.amountPaise,
  });
  /** The EMI plan each split intent was restricted to, by its idempotency key (F3). */
  const emiOf = new Map<string, { tenureMonths: number; issuer: string }>();
  /** The split intents a lender pays, by idempotency key (trade-credit.md TC4). */
  const lenderPaid = new Set<string>();
  /**
   * TD-13 (material-bank-transfer.md T1): the split intents the buyer pays by bank transfer, by
   * key, with when each account closes (the checkout's own window, as Payments keeps it).
   */
  const transfers = new Map<string, Date>();
  /** TD-17 (supplier-credit.md D1): the split intents on a supplier's credit, by idempotency key. */
  const onCredit = new Set<string>();
  /** TD-13: what Payments lists of an intent's credits, by intent; tests set them. */
  const credits = new Map<string, TransferCredit[]>();
  /** TD-13: a test's change to Payments' intent as its transfer page reads it. */
  const tampered = new Map<string, Partial<TransferIntent>>();
  /**
   * TD-16 (partial-payments.md D4, D5): the top-ups opened, by idempotency key: a second payment
   * into a held hold. Tests settle one with `settleTopUp` and deliver its event themselves.
   */
  const topUps = new Map<
    string,
    {
      intentId: string;
      holdId: string;
      amountPaise: bigint;
      expiresAt: Date;
      status: 'created' | 'captured' | 'expired';
    }
  >();
  const topUpOf = (intentId: string) => [...topUps.values()].find((t) => t.intentId === intentId);
  /** FG-12 (money-edges.md M1, M2): part releases by key; set-offs by key. */
  const partReleases = new Map<
    string,
    {
      holdId: string;
      breakdown: Record<string, unknown>;
      disputeRef: string;
      part: number;
      releasedPaise: bigint;
    }
  >();
  const setOffs = new Map<
    string,
    {
      input: {
        holdId: string;
        payeeRef: string;
        amountPaise: bigint;
        reason: string;
        sourceRef: string;
      };
      answer: { setOffId: string; refundId: string; status: string };
    }
  >();
  const fake = {
    /** FG-12: part releases by key; set-offs by key. */
    partReleases,
    setOffs,
    opened,
    emiOf,
    lenderPaid,
    onCredit,
    transfers,
    credits,
    tampered,
    topUps,
    async topUp(holdId, input, key) {
      if (fake.down || payments.down) throw unavailable();
      const known = topUps.get(key);
      if (known) {
        if (known.holdId !== holdId || known.amountPaise !== input.amountPaise) {
          throw new AppError('IDEMPOTENCY_MISMATCH', 409, 'This key was used for another request.');
        }
      } else {
        const state = await payments.holdState(holdId);
        if (state.status !== 'held') {
          throw new AppError('HOLD_INVALID_TRANSITION', 409, 'Only a held hold is topped up.');
        }
        // As Payments: one open top-up per hold at a time (D5), open until it is expired there
        // (`settleTopUp`) or given up (`cancelIntent`), whatever its time.
        const open = [...topUps.values()].some(
          (t) => t.holdId === holdId && t.status === 'created',
        );
        if (open) throw new AppError('TOP_UP_OPEN', 409, 'A payment of this is already open.');
        topUps.set(key, {
          intentId: `pi_TU${String(topUps.size + 1).padStart(24, '0')}`,
          holdId,
          amountPaise: input.amountPaise,
          expiresAt: input.expiresAt,
          status: 'created',
        });
      }
      const made = topUps.get(key)!;
      return {
        intentId: made.intentId,
        status: made.status,
        expiresAt: made.expiresAt,
        checkout: { provider: 'mock', orderRef: `order_${made.intentId}` },
      };
    },
    /**
     * Payments captured (or lapsed) a top-up: a captured one adds to its hold, as Payments does;
     * the test then delivers `payments.hold.topped_up.v1`, or leaves it lost for the sweep.
     */
    settleTopUp(intentId: string, status: 'captured' | 'expired', capturedPaise?: bigint) {
      const found = topUpOf(intentId);
      if (!found) throw new Error(`No top-up ${intentId}`);
      if (status === 'captured' && found.status !== 'captured') {
        const share = [...payments.intents.values()].find((i) => i.holdId === found.holdId)!;
        share.amountPaise += capturedPaise ?? found.amountPaise;
      }
      found.status = status;
    },
    options: FAKE_CHECKOUT_OPTIONS,
    async checkoutOptions(): Promise<CheckoutOptions> {
      if (fake.down || payments.down) throw unavailable();
      return fake.options;
    },
    contributions,
    platformRefunds,
    refundable,
    down: false,
    async createSplitIntent(input, key) {
      if (fake.down || payments.down) throw unavailable();
      const known = opened.get(key);
      const n = String(payments.intents.size + 1).padStart(24, '0');
      const intentId = known?.intentId ?? `pi_SP${n}`;
      // A lender pays a bank transfer's account (TC4), or the buyer does (TD-13); Payments
      // replays only the same request.
      const method =
        input.lender || input.bankTransfer ? ('bank_transfer' as const) : ('checkout' as const);
      const wasTransfer = lenderPaid.has(key) || transfers.has(key);
      if (known && wasTransfer !== (method === 'bank_transfer')) {
        throw new AppError('IDEMPOTENCY_MISMATCH', 409, 'This key was used for another request.');
      }
      // Payments hashes an EMI plan with the request (intents.ts), so it replays only the same one.
      const plan = (e?: { tenureMonths: number; issuer: string }) =>
        e ? `${e.tenureMonths}|${e.issuer}` : null;
      if (known && plan(emiOf.get(key)) !== plan(input.emi)) {
        throw new AppError('IDEMPOTENCY_MISMATCH', 409, 'This key was used for another request.');
      }
      const holds =
        known?.holds ??
        input.shares.map((share, i) => ({
          holdId: `hold_S${String(payments.intents.size + i + 1).padStart(25, '0')}`,
          purposeRef: share.purposeRef,
        }));
      if (!known) {
        input.shares.forEach((share, i) =>
          payments.intents.set(`${key}:${share.purposeRef}`, {
            intentId,
            holdId: holds[i]!.holdId,
            purpose: share.purpose ?? 'order',
            method,
            paidPaise: 0n,
            purposeRef: share.purposeRef,
            customerRef: input.customerRef,
            amountPaise: share.amountPaise,
            status: 'created',
          }),
        );
        opened.set(key, { intentId, holds });
        if (input.emi) emiOf.set(key, input.emi);
        if (input.supplierCredit) onCredit.add(key);
        if (input.lender) lenderPaid.add(key);
        else if (input.bankTransfer) {
          transfers.set(key, input.expiresAt ?? new Date('2100-01-01T00:00:00.000Z'));
        }
        for (const share of input.shares) {
          if (share.contributionPaise) contributions.set(share.purposeRef, share.contributionPaise);
        }
      }
      return {
        intentId,
        status: 'created' as const,
        // Payments' 30 minutes, never reached in these tests unless the window is lapsed by event;
        // a buyer's transfer closes when the checkout asked (TD-13).
        expiresAt: transfers.get(key) ?? new Date('2100-01-01T00:00:00.000Z'),
        checkout:
          method === 'bank_transfer'
            ? transferDetails(intentId, input.shares, transfers.get(key))
            : input.supplierCredit || onCredit.has(key)
              ? { kind: 'supplier_credit' }
              : { provider: 'mock', orderRef: `order_${intentId}` },
        holds,
      };
    },
    /**
     * TD-17 (supplier-credit.md D1): Payments holds the intent's shares in the supplier's custody:
     * captured at once, nothing posted. The same call again changes nothing; an expired intent is
     * refused, as Payments does.
     */
    async settleSupplierCredit(intentId: string) {
      if (fake.down || payments.down) throw unavailable();
      const share = [...payments.intents.values()].find((i) => i.intentId === intentId);
      if (!share) throw new AppError('NOT_FOUND', 404, 'Payment intent not found.');
      if (share.status === 'expired') {
        throw new AppError(
          'INTENT_EXPIRED',
          409,
          'The time to place this order on credit ran out.',
        );
      }
      fake.settle(intentId, 'captured');
    },
    /** TD-13: the intent at Payments and its credits, as a buyer's transfer page reads them. */
    async transferOf(intentId: string) {
      if (fake.down || payments.down) throw unavailable();
      const entry = [...opened.entries()].find(([, o]) => o.intentId === intentId);
      const shares = [...payments.intents.values()].filter((i) => i.intentId === intentId);
      if (!entry || shares.length === 0) {
        throw new AppError('NOT_FOUND', 404, 'Payment intent not found.');
      }
      const [key] = entry;
      const closes = transfers.get(key) ?? new Date('2100-01-01T00:00:00.000Z');
      const amountPaise = shares.reduce(
        (sum, s) => sum + s.amountPaise - (contributions.get(s.purposeRef) ?? 0n),
        0n,
      );
      const intent: TransferIntent = {
        id: intentId,
        status: shares[0]!.status,
        methodRequested: lenderPaid.has(key) || transfers.has(key) ? 'bank_transfer' : 'checkout',
        amountPaise,
        providerOrderRef: `va_${intentId}`,
        expiresAt: closes,
        checkout: transferDetails(
          intentId,
          shares.map((s) => ({
            amountPaise: s.amountPaise,
            contributionPaise: contributions.get(s.purposeRef),
          })),
          closes,
        ),
      };
      return {
        intent: { ...intent, ...(tampered.get(intentId) ?? {}) },
        credits: credits.get(intentId) ?? [],
      };
    },
    async refundOwnDispute(holdId, amountPaise, reason, key, disputeRef, contributionPaise = 0n) {
      if (fake.down || payments.down) throw unavailable();
      // As Payments: another dispute still open (another party's, or core-api's under another
      // reference, e.g. receiving's) refuses it; only its own reference is cleared with it.
      const newest = payments.disputed.get(holdId);
      const refs = newest
        ? new Set<string>([...(payments.disputeRefs.get(holdId) ?? []), newest])
        : new Set<string>();
      if (payments.othersDisputes.has(holdId) || [...refs].some((ref) => ref !== disputeRef)) {
        throw new AppError(
          'HOLD_DISPUTED',
          409,
          'This hold is disputed; only Finance can refund it.',
        );
      }
      if (payments.disputed.has(holdId)) await payments.clearDispute(holdId, disputeRef);
      if (!payments.refunds.has(key)) {
        payments.refunds.set(key, {
          holdId,
          amountPaise,
          reason,
          // Only with one, as Payments takes it (promotions.md P5).
          ...(contributionPaise > 0n ? { contributionPaise } : {}),
        });
      }
      // The same key replays the same refund (TD-12: its id kept on the return).
      return { refundId: fakeRefundId(key) };
    },
    async refundWithContribution(holdId, amountPaise, contributionPaise, reason, key) {
      if (fake.down || payments.down) throw unavailable();
      if (!payments.refunds.has(key)) {
        payments.refunds.set(key, {
          holdId,
          amountPaise,
          reason,
          // Only with one, as Payments takes it (promotions.md P5).
          ...(contributionPaise > 0n ? { contributionPaise } : {}),
        });
      }
      return { refundId: fakeRefundId(key) };
    },
    /**
     * FG-12 (money-edges.md M1): a part of a hold released under the caller's own dispute, as
     * Payments does: by key (another body refused), never while another party freezes it, and
     * never all that is left. What it took comes off `heldPaise`.
     */
    async releasePart(holdId, breakdown, disputeRef, key) {
      if (fake.down || payments.down) throw unavailable();
      const known = partReleases.get(key);
      if (known) {
        if (
          known.holdId !== holdId ||
          JSON.stringify(known.breakdown) !== JSON.stringify(breakdown)
        ) {
          throw new AppError('IDEMPOTENCY_MISMATCH', 409, 'This key was used for another request.');
        }
        return { part: known.part, releasedPaise: known.releasedPaise };
      }
      if (payments.othersDisputes.has(holdId)) {
        throw new AppError('HOLD_DISPUTED', 409, 'This hold is disputed and cannot be released.');
      }
      const b = breakdown as Record<string, string>;
      const releasedPaise =
        BigInt(b.supplyPaise ?? '0') +
        BigInt(b.platformFeePaise ?? '0') +
        BigInt(b.platformFeeGstPaise ?? '0');
      if (releasedPaise >= (await payments.heldPaise(holdId))) {
        throw new AppError('PART_RELEASE_INVALID', 422, 'Something must stay held.');
      }
      const part = [...partReleases.values()].filter((p) => p.holdId === holdId).length + 1;
      partReleases.set(key, { holdId, breakdown, disputeRef, part, releasedPaise });
      payments.releasedInParts.set(
        holdId,
        (payments.releasedInParts.get(holdId) ?? 0n) + releasedPaise,
      );
      return { part, releasedPaise };
    },
    /** FG-12 (M2): a set-off opened by key: the platform refund and the supplier's debt. */
    async openSetOff(input, key) {
      if (fake.down || payments.down) throw unavailable();
      const known = setOffs.get(key);
      if (known) return known.answer;
      const n = setOffs.size + 1;
      const answer = {
        setOffId: `sof_${String(n).padStart(26, '0')}`,
        refundId: `rf_SO${String(n).padStart(24, '0')}`,
        status: 'open',
      };
      setOffs.set(key, { input, answer });
      return answer;
    },
    async setOffsOf(payeeRef) {
      if (fake.down || payments.down) throw unavailable();
      const mine = [...setOffs.values()].filter((s) => s.input.payeeRef === payeeRef);
      return {
        setOffs: mine.map((s) => ({
          id: s.answer.setOffId,
          holdId: s.input.holdId,
          reason: s.input.reason,
          amountPaise: s.input.amountPaise,
          recoveredPaise: 0n,
          writtenOffPaise: 0n,
          outstandingPaise: s.input.amountPaise,
          status: 'open' as const,
          createdAt: new Date('2026-10-20T00:00:00.000Z'),
        })),
        outstandingPaise: mine.reduce((sum, s) => sum + s.input.amountPaise, 0n),
      };
    },
    async platformRefund(holdId, amountPaise, reason, key) {
      if (fake.down || payments.down) throw unavailable();
      // As Payments' route: the idempotency key is a UUID, or the request is refused (400).
      if (!UUID.test(key))
        throw new AppError('VALIDATION_FAILED', 400, 'The request is not valid.');
      const known = platformRefunds.get(key);
      if (known) return answer(known);
      // As Payments with `upToPaid`: at most what is left, and nothing left refused.
      const left = refundable.get(holdId);
      if (left !== undefined && left <= 0n) {
        throw new AppError('REFUND_NOTHING_LEFT', 422, 'Nothing the customer paid is left.');
      }
      const taken = left !== undefined && left < amountPaise ? left : amountPaise;
      if (left !== undefined) refundable.set(holdId, left - taken);
      const refundId = `rf_PL${String(platformRefunds.size + 1).padStart(24, '0')}`;
      const made = { refundId, holdId, amountPaise: taken, reason, status: 'instructed' };
      platformRefunds.set(key, made);
      return answer(made);
    },
    async refundOf(refundId) {
      if (fake.down || payments.down) throw unavailable();
      const found = [...platformRefunds.values()].find((r) => r.refundId === refundId);
      if (!found) throw new AppError('NOT_FOUND', 404, 'Refund not found.');
      return answer(found);
    },
    release: (holdId, breakdown) => payments.release(holdId, breakdown),
    scheduleAutoRelease: (holdId, at, breakdown) =>
      payments.scheduleAutoRelease(holdId, at, breakdown),
    /** Sets what Payments says of a split intent (marketplace-orders.md §11): every share's. */
    settle(intentId: string, status: 'created' | 'captured' | 'expired') {
      for (const share of payments.intents.values()) {
        if (share.intentId === intentId) share.status = status;
      }
    },
    /** A payment for the intent has arrived and waits to be processed: a cancel is refused. */
    processing: new Set<string>(),
    async intentState(intentId) {
      if (fake.down || payments.down) throw unavailable();
      const topUp = topUpOf(intentId);
      // As Payments: unpaid past its time is still `created` until its sweep expires it.
      if (topUp) return topUp.status;
      const share = [...payments.intents.values()].find((i) => i.intentId === intentId);
      if (!share) throw new AppError('NOT_FOUND', 404, 'Payment intent not found.');
      return share.status;
    },
    async cancelIntent(intentId) {
      if (fake.down || payments.down) throw unavailable();
      const topUp = topUpOf(intentId);
      if (topUp) {
        if (fake.processing.has(intentId)) {
          throw new AppError('PAYMENT_PROCESSING', 409, 'A payment for this has just arrived.');
        }
        if (topUp.status === 'captured') {
          throw new AppError('INTENT_PAID', 409, 'This payment has just been made.');
        }
        topUp.status = 'expired';
        return;
      }
      const share = [...payments.intents.values()].find((i) => i.intentId === intentId);
      if (!share) throw new AppError('NOT_FOUND', 404, 'Payment intent not found.');
      if (fake.processing.has(intentId)) {
        throw new AppError('PAYMENT_PROCESSING', 409, 'A payment for this has just arrived.');
      }
      if (share.status === 'captured') {
        throw new AppError('INTENT_PAID', 409, 'This payment has just been made.');
      }
      fake.settle(intentId, 'expired');
    },
  } satisfies CheckoutPayments & Record<string, unknown>;
  return fake;
}
