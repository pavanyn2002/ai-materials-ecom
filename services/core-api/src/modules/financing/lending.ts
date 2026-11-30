// The lending partner (docs/design/financing.md §6, U6, D29) behind an interface like every third
// party: {Brand} is its lending service provider. It sends an application with what the customer
// consented to share, shows the lender's decision and key fact statement, and asks the lender to
// pay an intent's virtual account on the borrower's behalf. The loan and its repayments are
// between the borrower and the lender. The mock stands in until procurement; it is refused in
// production.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { TENURE_CEILING } from './rules';

type Headers = Record<string, string | string[] | undefined>;

/** The lender's key fact statement (RBI Digital Lending Directions), as it sends it. */
export const KeyFactStatement = z.object({
  /** The statement's own version: acceptance names it, so a changed one is accepted again. */
  version: z.string().min(1).max(40),
  lender: z.string().min(1).max(120),
  sanctionedPaise: z.string().regex(/^[1-9]\d{0,13}$/),
  tenureMonths: z.number().int().min(1).max(TENURE_CEILING),
  annualRateBps: z.number().int().min(0).max(10_000),
  /** The annual percentage rate, fees included. */
  aprBps: z.number().int().min(0).max(20_000),
  instalmentPaise: z.string().regex(/^[1-9]\d{0,13}$/),
  processingFeePaise: z.string().regex(/^(0|[1-9]\d{0,13})$/),
  processingFeeGstPaise: z.string().regex(/^(0|[1-9]\d{0,13})$/),
  totalRepayablePaise: z.string().regex(/^[1-9]\d{0,13}$/),
  coolingOffDays: z.number().int().min(0).max(60),
  grievanceOfficer: z.string().min(1).max(200),
  /** A credit line's days without interest on each drawdown (trade-credit.md §4); else absent. */
  interestFreeDays: z.number().int().min(0).max(180).optional(),
});
export type KeyFactStatement = z.infer<typeof KeyFactStatement>;

/** The lender's decision on an application. */
export const Decision = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  z.object({
    status: z.literal('approved'),
    kfs: KeyFactStatement,
    offerExpiresAt: z.iso.datetime(),
  }),
  z.object({ status: z.literal('declined'), reason: z.string().min(1).max(300) }),
]);
export type Decision = z.infer<typeof Decision>;

/** What the lender reports later: a decision, or a disbursal it could not make. */
export const LendingEvent = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('decision'),
    partnerRef: z.string().min(1).max(100),
    /** Our application id, as the lender echoes it (M2: a decision before its reference). */
    applicationId: z.string().min(1).max(40).optional(),
    decision: Decision,
  }),
  z.object({
    kind: z.literal('disbursal_failed'),
    disbursalRef: z.string().min(1).max(100),
    reason: z.string().min(1).max(300),
  }),
]);
export type LendingEvent = z.infer<typeof LendingEvent>;

/**
 * A trade account's purchases on {Brand} over the history window (trade-credit.md TC1): the
 * goods with GST its paid checkouts bought, and what of them was delivered and paid out.
 */
export interface TradeHistory {
  windowMonths: number;
  purchasesPaise: bigint;
  completedPaise: bigint;
}

/**
 * A contractor's record on {Brand} (working-capital-credit.md WC1): counts and totals only, never
 * a name, client, site, single job or payout.
 */
export interface ContractorHistory {
  windowMonths: number;
  /** Projects it completed through {Brand}, all time. */
  projectsCompleted: number;
  /** Quick jobs it did that were released to it, all time. */
  quickJobsCompleted: number;
  /** What Payments settled to its bank over the window. */
  payoutsPaise: bigint;
  /** Its published reviews: how many, and their average to one decimal (null without any). */
  ratingCount: number;
  ratingAverage: number | null;
  /** Whole months since Network verified the business. */
  tenureMonths: number;
}

/** What a lender is asked for: a project loan, a credit line (R2-20) or working capital (R3-08). */
export type LendingProduct = 'project_loan' | 'credit_line' | 'working_capital';

/** An application, holding only what the borrower consented to share (F4). */
export interface LendingApplication {
  applicationId: string;
  /** A project loan; R2-20 applies for a `credit_line`, R3-08 for `working_capital`. */
  product: LendingProduct;
  amountPaise: bigint;
  tenureMonths: number;
  /** The verified phone, when the account has one; the lender's journey asks for it otherwise. */
  borrower: { ref: string; phone: string | null };
  purpose:
    | { kind: 'project'; ref: string; city: string; valuePaise: bigint }
    /** A trade credit line (R2-20): the business and its purchase history, nothing else. */
    | { kind: 'trade'; ref: string; history: TradeHistory }
    /** A contractor's working-capital line (R3-08): the business and its record, nothing else. */
    | { kind: 'working_capital'; ref: string; history: ContractorHistory };
}

/** A credit line as the lender reports it (trade-credit.md §4): its own figures, never ours. */
export interface CreditLine {
  limitPaise: bigint;
  /** What the borrower owes the lender now (drawn less repaid). */
  outstandingPaise: bigint;
  /** What the lender will still pay out: the limit less what is outstanding. */
  availablePaise: bigint;
  /** The next repayment the lender asks for, when it asks for one. */
  nextDue: { amountPaise: bigint; dueOn: string } | null;
  /** Repayments the lender has received, newest first. */
  repayments: { ref: string; amountPaise: bigint; paidOn: string }[];
}

/** One of the lender's statements of a credit line (trade-credit.md §4). */
export interface CreditStatement {
  ref: string;
  /** The period, as YYYY-MM-DD dates (inclusive). */
  from: string;
  to: string;
  openingPaise: bigint;
  drawnPaise: bigint;
  repaidPaise: bigint;
  closingPaise: bigint;
  dueOn: string | null;
  /** The lender's own copy, when it publishes one (an https link). */
  documentUrl: string | null;
}

export interface LendingPartner {
  /** The adapter's key (`mock`), in webhook paths and on applications. */
  name: string;
  /** The regulated lender's name as customers read it in the consent (§10). */
  displayName: string;
  /** Idempotent on `applicationId`: asking again returns the same application. */
  apply(input: LendingApplication): Promise<{
    partnerRef: string;
    decision: Decision;
    /** The lender's own journey (its KYC and terms), when it has one. */
    continueUrl?: string | undefined;
  }>;
  /** The borrower withdrew before anything was disbursed; withdrawing twice is fine. */
  withdraw(partnerRef: string): Promise<void>;
  /** The application's decision as it stands, for a decision whose webhook never came (M2). */
  status(partnerRef: string): Promise<Decision>;
  /** A credit line's limit, what is owed and available, and the repayments received (R2-20). */
  creditLine(partnerRef: string): Promise<CreditLine>;
  /** A credit line's statements, newest first (R2-20). */
  statements(partnerRef: string): Promise<CreditStatement[]>;
  /**
   * A working-capital line's consented summary again, while its consent stands (R3-08 WC2), so
   * the lender can review the limit; idempotent for the same summary. It is called under the
   * application's row lock with a deadline: the adapter aborts its request when `signal` does.
   */
  updateHistory(input: {
    partnerRef: string;
    applicationId: string;
    history: ContractorHistory;
    signal?: AbortSignal | undefined;
  }): Promise<void>;
  /** The borrower withdrew its consent to share: nothing more comes (R3-08); repeats are fine. */
  consentWithdrawn(partnerRef: string): Promise<void>;
  /**
   * Pays an intent's virtual account on the borrower's behalf; idempotent on `disbursalId`. The
   * money goes to the account (the aggregator's escrow), never to {Brand} (no pooling).
   */
  disburse(input: {
    disbursalId: string;
    partnerRef: string;
    amountPaise: bigint;
    payee: { accountNumber: string; ifsc: string; beneficiaryName: string; reference: string };
  }): Promise<{ disbursalRef: string }>;
  verify(rawBody: string, headers: Headers): boolean;
  /** Throws when the body is not valid. */
  parse(rawBody: string): LendingEvent[];
}

/** The lender could not be reached; safe to ask again. */
export class LenderUnavailableError extends Error {
  constructor(operation: string, cause?: unknown) {
    super(`Lending partner unavailable during ${operation}`, { cause });
    this.name = 'LenderUnavailableError';
  }
}

/**
 * The most a lender call made under an application's row lock may take (working-capital-credit.md
 * §7): past it the call is abandoned as the lender being unavailable and the transaction rolls
 * back, so a hung lender never holds up the business's checkouts for longer.
 */
export const LENDER_DEADLINE_MS = 10_000;

/**
 * How long a checkout's drawdown or a withdrawal waits for an application's row lock before it
 * fails cleanly (`FINANCING_UNAVAILABLE`): longer than any lender call made under the lock.
 */
export const LINE_LOCK_WAIT_MS = LENDER_DEADLINE_MS + 5_000;

/**
 * `call`, abandoned after `ms` as the lender being unavailable: its signal aborts, so an adapter
 * stops its request, and the caller sees a `LenderUnavailableError`.
 */
export async function withDeadline<T>(
  ms: number,
  operation: string,
  call: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new LenderUnavailableError(`${operation} (no answer within ${ms} ms)`));
    }, ms);
  });
  try {
    return await Promise.race([call(controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** The mock approves up to this amount and declines above it (financing.md §6). */
export const MOCK_APPROVE_UP_TO_PAISE = 2_000_000_00n;
const MOCK_RATE_BPS = 1_350;
const MOCK_APR_BPS = 1_520;
const MOCK_FEE_CAP_PAISE = 1_000_000n;
const MOCK_OFFER_DAYS = 7;
/** A credit line's interest-free days on each drawdown, in the mock's terms. */
const MOCK_INTEREST_FREE_DAYS = 30;

/** The mock's calls a test can make fail as if the lender were down. */
type MockOperation = 'apply' | 'disburse' | 'read' | 'share';
const DAY_MS = 86_400_000;

/** The mock's instalment, from the same arithmetic customers' estimates use. */
type Instalment = (
  principalPaise: bigint,
  plan: { tenureMonths: number; annualRateBps: number },
) => bigint;

/**
 * Decides at once and deterministically: approves up to ₹20 lakh at 13.5% a year with a 1% fee
 * (at most ₹10,000) plus GST, three days' cooling-off and seven days to accept; declines more. A
 * credit line (R2-20) and a working-capital line (R3-08) have 30 interest-free days per drawdown;
 * what is owed is what it paid out less the repayments recorded with `repay`, and it states each
 * month with activity. Records the working-capital summaries and consent withdrawals it is sent.
 * Records every disbursal asked for (tests and the local stack then post the transfer to Payments'
 * mock webhook). Signs its webhooks with `x-mock-signature`, like the other mocks.
 */
export function mockLendingPartner(
  secret: string,
  options: { now: () => Date; instalment: Instalment; continueBase?: string | undefined },
) {
  const sign = (body: string) => createHmac('sha256', secret).update(body).digest('hex');
  const applications = new Map<string, { partnerRef: string; decision: Decision }>();
  /** What each application carried, as the lender received it (tests check F4's fields). */
  const received = new Map<string, LendingApplication>();
  const disbursals = new Map<
    string,
    { disbursalRef: string; partnerRef: string; amountPaise: bigint; payee: unknown; at: Date }
  >();
  const failures = new Map<MockOperation, number>();
  const withdrawn = new Set<string>();
  /** What the borrower repaid the lender, by credit line (tests and the stand-in add them). */
  const repayments = new Map<string, { ref: string; amountPaise: bigint; at: Date }[]>();
  /** Working-capital summaries received after the application, oldest first (R3-08 WC2). */
  const shared: { partnerRef: string; history: ContractorHistory; at: Date }[] = [];
  /** Lines whose borrower withdrew the consent to share (R3-08). */
  const consentWithdrawals = new Set<string>();
  const fail = (operation: MockOperation) => {
    const left = failures.get(operation) ?? 0;
    if (left > 0) {
      failures.set(operation, left - 1);
      throw new LenderUnavailableError(operation);
    }
  };

  function decide(input: LendingApplication): Decision {
    if (input.amountPaise > mock.limitPaise) {
      return { status: 'declined', reason: "The amount is above the lender's limit for you." };
    }
    const plan = { tenureMonths: input.tenureMonths, annualRateBps: MOCK_RATE_BPS };
    const instalment = options.instalment(input.amountPaise, plan);
    const fee = (() => {
      const onePercent = input.amountPaise / 100n;
      return onePercent < MOCK_FEE_CAP_PAISE ? onePercent : MOCK_FEE_CAP_PAISE;
    })();
    const feeGst = (fee * 18n) / 100n;
    // Both kinds of line (R2-20, R3-08) have interest-free days on each drawdown.
    const line = input.product !== 'project_loan';
    return {
      status: 'approved',
      offerExpiresAt: new Date(options.now().getTime() + MOCK_OFFER_DAYS * DAY_MS).toISOString(),
      kfs: {
        version: 'mock-kfs-1',
        lender: 'Sahyadri Capital (test lender)',
        sanctionedPaise: input.amountPaise.toString(),
        tenureMonths: input.tenureMonths,
        annualRateBps: MOCK_RATE_BPS,
        aprBps: MOCK_APR_BPS,
        instalmentPaise: instalment.toString(),
        processingFeePaise: fee.toString(),
        processingFeeGstPaise: feeGst.toString(),
        totalRepayablePaise: (instalment * BigInt(input.tenureMonths) + fee + feeGst).toString(),
        coolingOffDays: 3,
        grievanceOfficer: 'Grievance Officer, Sahyadri Capital, grievance@sahyadricapital.example',
        ...(line ? { interestFreeDays: MOCK_INTEREST_FREE_DAYS } : {}),
      },
    };
  }

  /** A line's sanction, drawdowns and repayments, as the mock lender keeps them. */
  function lineOf(partnerRef: string) {
    const app = [...applications.values()].find((a) => a.partnerRef === partnerRef);
    const decision = mock.decisions.get(partnerRef) ?? app?.decision;
    if (!app || decision?.status !== 'approved') {
      throw new Error(`The mock lender has no credit line ${partnerRef}.`);
    }
    const drawn = [...disbursals.values()].filter((d) => d.partnerRef === partnerRef);
    const repaid = repayments.get(partnerRef) ?? [];
    return { limit: BigInt(decision.kfs.sanctionedPaise), drawn, repaid };
  }
  const day = (at: Date) => at.toISOString().slice(0, 10);
  const sum = (rows: readonly { amountPaise: bigint }[]) =>
    rows.reduce((total, r) => total + r.amountPaise, 0n);

  const mock = {
    name: 'mock',
    displayName: 'Sahyadri Capital (test lender)',
    /** What it approves up to; tests lower it to see a decline. */
    limitPaise: MOCK_APPROVE_UP_TO_PAISE,
    applications,
    received,
    disbursals,
    withdrawn,
    repayments,
    shared,
    consentWithdrawals,
    /** Tests: called as an application arrives, before anything is decided (WC1's order). */
    onApply: null as ((input: LendingApplication) => Promise<void>) | null,
    /** Tests: awaited as a summary arrives, to hold it in flight (WC2's race, the deadline). */
    beforeShare: null as ((input: { partnerRef: string }) => Promise<void>) | null,
    /** Tests: called as a consent withdrawal arrives, before it is recorded. */
    onConsentWithdrawn: null as ((partnerRef: string) => Promise<void>) | null,
    /** The next `times` calls to `operation` fail as if the lender were down. */
    failNext(operation: MockOperation, times = 1) {
      failures.set(operation, times);
    },
    /** The borrower repays the lender (outside {Brand}: tests and the stand-in record it here). */
    repay(partnerRef: string, amountPaise: bigint) {
      const rows = repayments.get(partnerRef) ?? [];
      rows.push({ ref: `rpy_${partnerRef}_${rows.length + 1}`, amountPaise, at: options.now() });
      repayments.set(partnerRef, rows);
    },
    async creditLine(partnerRef: string): Promise<CreditLine> {
      fail('read');
      const { limit, drawn, repaid } = lineOf(partnerRef);
      const owed = sum(drawn) - sum(repaid);
      const outstanding = owed > 0n ? owed : 0n;
      const last = drawn.at(-1);
      return {
        limitPaise: limit,
        outstandingPaise: outstanding,
        availablePaise: limit > outstanding ? limit - outstanding : 0n,
        nextDue:
          outstanding > 0n && last
            ? {
                amountPaise: outstanding,
                dueOn: day(new Date(last.at.getTime() + MOCK_INTEREST_FREE_DAYS * DAY_MS)),
              }
            : null,
        repayments: [...repaid]
          .reverse()
          .map((r) => ({ ref: r.ref, amountPaise: r.amountPaise, paidOn: day(r.at) })),
      };
    },
    /** One statement per calendar month with activity; newest first. */
    async statements(partnerRef: string): Promise<CreditStatement[]> {
      fail('read');
      const { drawn, repaid } = lineOf(partnerRef);
      const months = [...new Set([...drawn, ...repaid].map((r) => day(r.at).slice(0, 7)))].sort();
      let opening = 0n;
      const out: CreditStatement[] = [];
      for (const month of months) {
        const inMonth = (r: { at: Date }) => day(r.at).startsWith(month);
        const drawnIn = sum(drawn.filter(inMonth));
        const repaidIn = sum(repaid.filter(inMonth));
        const closing = opening + drawnIn - repaidIn;
        const [year, monthNo] = month.split('-').map(Number) as [number, number];
        const end = new Date(Date.UTC(year, monthNo, 0));
        out.push({
          ref: `stm_${partnerRef}_${month}`,
          from: `${month}-01`,
          to: day(end),
          openingPaise: opening,
          drawnPaise: drawnIn,
          repaidPaise: repaidIn,
          closingPaise: closing,
          dueOn: closing > 0n ? day(new Date(end.getTime() + 15 * DAY_MS)) : null,
          documentUrl: null,
        });
        opening = closing;
      }
      return out.reverse();
    },
    async apply(input: LendingApplication) {
      fail('apply');
      await mock.onApply?.(input);
      const known = applications.get(input.applicationId);
      if (known) return known;
      received.set(input.applicationId, input);
      const made = { partnerRef: `lnd_${input.applicationId}`, decision: decide(input) };
      applications.set(input.applicationId, made);
      return {
        ...made,
        ...(options.continueBase
          ? { continueUrl: `${options.continueBase.replace(/\/$/, '')}/${made.partnerRef}` }
          : {}),
      };
    },
    async withdraw(partnerRef: string) {
      withdrawn.add(partnerRef);
    },
    async updateHistory(input: {
      partnerRef: string;
      applicationId: string;
      history: ContractorHistory;
      signal?: AbortSignal | undefined;
    }) {
      fail('share');
      await mock.beforeShare?.(input);
      // Abandoned by the caller's deadline: the request never arrived.
      if (input.signal?.aborted) throw new LenderUnavailableError('share');
      shared.push({ partnerRef: input.partnerRef, history: input.history, at: options.now() });
    },
    async consentWithdrawn(partnerRef: string) {
      fail('share');
      await mock.onConsentWithdrawn?.(partnerRef);
      consentWithdrawals.add(partnerRef);
    },
    async status(partnerRef: string): Promise<Decision> {
      const found = [...applications.values()].find((a) => a.partnerRef === partnerRef);
      return mock.decisions.get(partnerRef) ?? found?.decision ?? { status: 'pending' };
    },
    /** Decisions tests set as the lender's current answer to a status read. */
    decisions: new Map<string, Decision>(),
    async disburse(input: {
      disbursalId: string;
      partnerRef: string;
      amountPaise: bigint;
      payee: { accountNumber: string; ifsc: string; beneficiaryName: string; reference: string };
    }) {
      fail('disburse');
      const known = disbursals.get(input.disbursalId);
      if (known) return { disbursalRef: known.disbursalRef };
      const disbursalRef = `dsb_${input.disbursalId}`;
      disbursals.set(input.disbursalId, {
        disbursalRef,
        partnerRef: input.partnerRef,
        amountPaise: input.amountPaise,
        payee: input.payee,
        at: options.now(),
      });
      return { disbursalRef };
    },
    verify(rawBody: string, headers: Headers) {
      const given = headers['x-mock-signature'];
      if (typeof given !== 'string') return false;
      const expected = Buffer.from(sign(rawBody), 'hex');
      const actual = Buffer.from(given, 'hex');
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    },
    parse(rawBody: string): LendingEvent[] {
      return z.object({ items: z.array(LendingEvent).max(20) }).parse(JSON.parse(rawBody)).items;
    },
    /** A signed webhook body and its headers, as the lender would post them. */
    webhook(items: LendingEvent[]) {
      const body = JSON.stringify({ items });
      return {
        body,
        headers: { 'content-type': 'application/json', 'x-mock-signature': sign(body) },
      };
    },
  };
  return mock satisfies LendingPartner;
}

export type MockLendingPartner = ReturnType<typeof mockLendingPartner>;
