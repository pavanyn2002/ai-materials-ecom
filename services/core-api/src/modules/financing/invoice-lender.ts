// The invoice discounting lender (docs/design/lender-financing.md §5, §6, TX-05) behind a port, as
// every third party: {Brand} is its lending service provider. It sends a request with what the
// business consented to share, shows the lender's decision and key fact statement, tells it of an
// acceptance, a withdrawal, a revocation and the invoice's status while the consent stands. The
// advance and its repayment move between the supplier's and the lender's own bank accounts (L6).
// The partner lenders are the owner's (Q1): only this port and its mock are built; the mock is
// refused in production as R2-18's is.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { LenderUnavailableError } from './lending';
import type { InvoiceKfsTerms, ReceivableState } from './invoice-rules';

type Headers = Record<string, string | string[] | undefined>;

const Paise = z.string().regex(/^(0|[1-9]\d{0,13})$/);
const PositivePaise = z.string().regex(/^[1-9]\d{0,13}$/);

/** §5: the lender's key fact statement for one invoice, as it sends it. */
export const InvoiceKfs = z.object({
  version: z.string().min(1).max(40),
  lender: z.string().min(1).max(120),
  invoicePaise: PositivePaise,
  advancePaise: PositivePaise,
  discountChargePaise: Paise,
  processingFeePaise: Paise,
  processingFeeGstPaise: Paise,
  aprBps: z.number().int().min(0).max(20_000),
  repayOn: z.iso.date(),
  withRecourse: z.boolean(),
  coolingOffDays: z.number().int().min(0).max(60),
  grievanceOfficer: z.string().min(1).max(200),
}) satisfies z.ZodType<InvoiceKfsTerms>;
export type InvoiceKfs = z.infer<typeof InvoiceKfs>;

export const InvoiceDecision = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('approved'), kfs: InvoiceKfs, offerExpiresAt: z.iso.datetime() }),
  z.object({ status: z.literal('declined'), reason: z.string().min(1).max(300) }),
]);
export type InvoiceDecision = z.infer<typeof InvoiceDecision>;

const Ref = z.string().min(1).max(100);
/** What the lender reports later (L7: each applied once, by state). */
export const InvoiceLenderEvent = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('decision'),
    partnerRef: Ref,
    /** Our request id, as the lender echoes it: a decision before its reference was stored. */
    requestId: z.string().min(1).max(40).optional(),
    decision: InvoiceDecision,
  }),
  /** It paid the advance into the supplier's own account. */
  z.object({ kind: z.literal('disbursed'), partnerRef: Ref, disbursalRef: Ref }),
  /** The advance is settled: nothing more is owed to it on this invoice. */
  z.object({ kind: z.literal('closed'), partnerRef: Ref }),
  /** It withdrew its offer, or cancelled before paying. */
  z.object({ kind: z.literal('cancelled'), partnerRef: Ref, reason: z.string().min(1).max(300) }),
]);
export type InvoiceLenderEvent = z.infer<typeof InvoiceLenderEvent>;

/** Only the consented fields (§4, L2): no buyer, no lines, no address. */
export interface InvoiceOffer {
  requestId: string;
  /**
   * TP-09 (milestone-discounting.md §5): an escrow-held invoice of a supplier, or a contractor's
   * completed, funded milestone awaiting approval; the `invoice` part then describes the milestone.
   */
  subject?: 'invoice' | 'milestone' | undefined;
  /** The business, as the lender's own journey will identify it. */
  business: { ref: string; phone: string | null; tenureMonths: number };
  invoice: {
    ref: string;
    number: string;
    invoicedOn: string;
    amountPaise: bigint;
    /** YYYY-MM-DD: when its escrowed payment is due to be paid out. */
    releaseOn: string;
  };
}

export interface InvoiceFinancePartner {
  /** The adapter's key (`mock`), in webhook paths and on requests and consents. */
  name: string;
  /** The regulated lender's name as owners read it in the consent. */
  displayName: string;
  /** Idempotent on `requestId`: asking again returns the same request. */
  offer(input: InvoiceOffer): Promise<{
    partnerRef: string;
    decision: InvoiceDecision;
    /** The lender's own journey (KYC, bank account, its agreement), when it has one. */
    continueUrl?: string | undefined;
  }>;
  /** The owner accepted this KFS version; the lender pays the supplier's account. Idempotent. */
  accepted(input: { partnerRef: string; kfsVersion: string }): Promise<void>;
  /** The owner withdrew before anything was paid; repeats are fine. */
  withdraw(partnerRef: string): Promise<void>;
  /** The invoice's payment as it now stands, while the consent stands (§4). Idempotent. */
  update(input: { partnerRef: string; state: ReceivableState; at: string }): Promise<void>;
  /** The consent was revoked or ended: nothing more comes (L3). Repeats are fine. */
  consentEnded(partnerRef: string): Promise<void>;
  verify(rawBody: string, headers: Headers): boolean;
  /** Throws when the body is not valid. */
  parse(rawBody: string): InvoiceLenderEvent[];
}

const DAY_MS = 86_400_000;
type MockOperation = 'offer' | 'accepted' | 'update' | 'consent';

/**
 * Decides at once and deterministically: advances 80% of an invoice up to ₹25 lakh at 18% APR,
 * a discount charge for the days to repayment (the release day plus 7), a ₹500 fee plus GST,
 * with recourse, one day's cooling-off and two days to accept; declines a larger invoice. Records
 * what each call carried, so tests can check the consented fields (L2). Signs its webhooks with
 * `x-mock-signature`, like the other mocks.
 */
export function mockInvoiceFinancePartner(secret: string, options: { now: () => Date }) {
  const sign = (body: string) => createHmac('sha256', secret).update(body).digest('hex');
  const offers = new Map<string, { partnerRef: string; decision: InvoiceDecision }>();
  const received = new Map<string, InvoiceOffer>();
  const failures = new Map<MockOperation, number>();
  const fail = (operation: MockOperation) => {
    const left = failures.get(operation) ?? 0;
    if (left > 0) {
      failures.set(operation, left - 1);
      throw new LenderUnavailableError(`invoice ${operation}`);
    }
  };

  function decide(input: InvoiceOffer): InvoiceDecision {
    const amount = input.invoice.amountPaise;
    if (amount > mock.limitPaise) {
      return {
        status: 'declined',
        reason: 'The invoice is above what the lender advances against.',
      };
    }
    const advance = (amount * 80n) / 100n;
    const repay = new Date(Date.parse(`${input.invoice.releaseOn}T00:00:00.000Z`) + 7 * DAY_MS);
    const days = BigInt(
      Math.max(1, Math.ceil((repay.getTime() - options.now().getTime()) / DAY_MS)),
    );
    const charge = (advance * 1_800n * days) / (10_000n * 365n);
    const kfs: InvoiceKfs = {
      version: mock.kfsVersion,
      lender: mock.displayName,
      invoicePaise: (mock.invoiceOverride ?? amount).toString(),
      advancePaise: advance.toString(),
      discountChargePaise: charge.toString(),
      processingFeePaise: '50000',
      processingFeeGstPaise: '9000',
      aprBps: 1_800,
      repayOn: repay.toISOString().slice(0, 10),
      withRecourse: true,
      coolingOffDays: mock.coolingOffDays,
      grievanceOfficer: 'Grievance Officer, Sahyadri Capital, grievance@sahyadricapital.example',
    };
    return {
      status: 'approved',
      kfs,
      offerExpiresAt: new Date(options.now().getTime() + 2 * DAY_MS).toISOString(),
    };
  }

  const mock = {
    name: 'mock',
    displayName: 'Sahyadri Capital (test lender)',
    /** The largest invoice it advances against; tests lower it to see a decline. */
    limitPaise: 25_00_000_00n,
    /** Tests: a KFS version, cooling-off or invoice amount the next decisions carry. */
    kfsVersion: 'mock-invoice-kfs-1',
    coolingOffDays: 1,
    invoiceOverride: null as bigint | null,
    /** Tests: answer `pending` and decide later by webhook. */
    deferDecisions: false,
    /** Tests: the journey link the next answers carry. */
    continueUrl: null as string | null,
    offers,
    received,
    acceptances: [] as { partnerRef: string; kfsVersion: string }[],
    withdrawals: [] as string[],
    updates: [] as { partnerRef: string; state: ReceivableState; at: string }[],
    consentsEnded: [] as string[],
    /** Tests: called as an offer arrives, before anything is decided (L1's order). */
    onOffer: null as ((input: InvoiceOffer) => Promise<void>) | null,
    /** The next `times` calls to `operation` fail as if the lender were down. */
    failNext(operation: MockOperation, times = 1) {
      failures.set(operation, times);
    },
    /** Tests: forget everything and take the default terms again. */
    reset() {
      offers.clear();
      received.clear();
      failures.clear();
      mock.acceptances.length = 0;
      mock.withdrawals.length = 0;
      mock.updates.length = 0;
      mock.consentsEnded.length = 0;
      mock.limitPaise = 25_00_000_00n;
      mock.kfsVersion = 'mock-invoice-kfs-1';
      mock.coolingOffDays = 1;
      mock.invoiceOverride = null;
      mock.deferDecisions = false;
      mock.continueUrl = null;
      mock.onOffer = null;
    },
    async offer(input: InvoiceOffer) {
      fail('offer');
      await mock.onOffer?.(input);
      const known = offers.get(input.requestId);
      if (known) return known;
      received.set(input.requestId, input);
      const made = {
        partnerRef: `inv_${input.requestId}`,
        decision: mock.deferDecisions ? ({ status: 'pending' } as const) : decide(input),
      };
      offers.set(input.requestId, made);
      return mock.continueUrl ? { ...made, continueUrl: mock.continueUrl } : made;
    },
    /** Tests: the decision it would send later for a deferred request. */
    decisionFor(requestId: string): InvoiceDecision {
      const input = received.get(requestId);
      if (!input) throw new Error(`The mock lender has no request ${requestId}.`);
      return decide(input);
    },
    async accepted(input: { partnerRef: string; kfsVersion: string }) {
      fail('accepted');
      if (!mock.acceptances.some((a) => a.partnerRef === input.partnerRef)) {
        mock.acceptances.push(input);
      }
    },
    async withdraw(partnerRef: string) {
      mock.withdrawals.push(partnerRef);
    },
    async update(input: { partnerRef: string; state: ReceivableState; at: string }) {
      fail('update');
      mock.updates.push(input);
    },
    async consentEnded(partnerRef: string) {
      fail('consent');
      if (!mock.consentsEnded.includes(partnerRef)) mock.consentsEnded.push(partnerRef);
    },
    verify(rawBody: string, headers: Headers) {
      const given = headers['x-mock-signature'];
      if (typeof given !== 'string' || !/^[0-9a-f]{64}$/.test(given)) return false;
      const expected = Buffer.from(sign(rawBody), 'hex');
      const actual = Buffer.from(given, 'hex');
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    },
    parse(rawBody: string): InvoiceLenderEvent[] {
      return z
        .object({ items: z.array(InvoiceLenderEvent).min(1).max(20) })
        .parse(JSON.parse(rawBody)).items;
    },
    /** A signed webhook body and its headers, as the lender would post them. */
    webhook(items: InvoiceLenderEvent[]) {
      const body = JSON.stringify({ items });
      return {
        body,
        headers: { 'content-type': 'application/json', 'x-mock-signature': sign(body) },
      };
    },
  };
  return mock satisfies InvoiceFinancePartner;
}

export type MockInvoiceFinancePartner = ReturnType<typeof mockInvoiceFinancePartner>;
