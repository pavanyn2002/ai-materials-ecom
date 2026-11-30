// A deposit at checkout and the balance later (docs/design/partial-payments.md D1 to D3, D11;
// plan TD-16): who may take it, each supplier order's deposit and balance, when the balance
// falls due, what state it is in, and the buyer's separate figures. Pure: unit-tested; the service
// reads the settings, the order and Payments' hold.
import { AppError } from '@platform/kernel';

export const DEPOSIT_BUYERS = ['businesses', 'everyone'] as const;
export type DepositBuyers = (typeof DEPOSIT_BUYERS)[number];

export const BALANCE_DUE_RULES = ['before_dispatch', 'on_delivery'] as const;
export type BalanceDueRule = (typeof BALANCE_DUE_RULES)[number];

/** As kept: owed, paid, or never to be asked (its order ended first). */
export const BALANCE_STATUSES = ['due', 'paid', 'cancelled'] as const;
export type BalanceStatus = (typeof BALANCE_STATUSES)[number];

/** As shown: `waiting` until the deposit is paid; `overdue` past its day. */
export const BALANCE_STATES = ['waiting', 'due', 'overdue', 'paid', 'cancelled'] as const;
export type BalanceState = (typeof BALANCE_STATES)[number];

const DAY_MS = 86_400_000;
const RUPEE = 100n;
const BPS = 10_000n;

/** The settings in force for a buyer (§5). */
export interface DepositTerms {
  enabled: boolean;
  buyers: DepositBuyers;
  percentBps: number;
  minPercentBps: number;
  maxPercentBps: number;
  minOrderPaise: bigint;
  dueRule: BalanceDueRule;
  balanceDays: number;
  deliveryBalanceDays: number;
}

const refused = (code: string, message: string, details?: Record<string, unknown>) =>
  new AppError(code, 422, message, details);

/** D1: whether a deposit is offered to this buyer at all. */
export const depositOffered = (terms: DepositTerms, business: boolean): boolean =>
  terms.enabled && (terms.buyers === 'everyone' || business);

/** The rule's days to pay, as frozen on the order (D3). */
export const payDaysOf = (terms: DepositTerms): number =>
  terms.dueRule === 'on_delivery' ? terms.deliveryBalanceDays : terms.balanceDays;

/**
 * D1: the percentage a checkout's deposit takes, or the refusal, asked before anything is priced
 * or held.
 */
export function depositPercent(input: {
  terms: DepositTerms;
  business: boolean;
  /** The buyer's own choice; the default without one. */
  percentBps?: number | undefined;
  emi: boolean;
  tradeCredit: boolean;
  bankTransfer: boolean;
}): number {
  const { terms } = input;
  if (!depositOffered(terms, input.business)) {
    throw refused('DEPOSIT_UNAVAILABLE', 'Paying a deposit is not on offer for this order.');
  }
  if (input.emi) {
    throw refused('DEPOSIT_EMI', 'A no-cost EMI plan pays the whole order, not a deposit.');
  }
  if (input.tradeCredit) {
    throw refused('DEPOSIT_TRADE_CREDIT', 'Trade credit pays the whole order, not a deposit.');
  }
  if (input.bankTransfer) {
    throw refused(
      'DEPOSIT_BANK_TRANSFER',
      'A deposit is paid at checkout, not by bank transfer; choose one of the two.',
    );
  }
  const percent = input.percentBps ?? terms.percentBps;
  if (
    input.percentBps !== undefined &&
    (percent < terms.minPercentBps || percent > terms.maxPercentBps)
  ) {
    throw refused('DEPOSIT_PERCENT', 'Choose a deposit within the range on offer.', {
      minPercentBps: terms.minPercentBps,
      maxPercentBps: terms.maxPercentBps,
    });
  }
  return percent;
}

export interface OrderDeposit {
  depositPaise: bigint;
  balancePaise: bigint;
}

/**
 * D2: one supplier order's deposit and balance, of what it costs the buyer (its hold less
 * {Brand}'s promotion): the percentage rounded up to a whole rupee. Null when it is paid whole: a
 * sample order, one below the minimum, or one whose deposit would leave nothing to owe.
 */
export function orderDeposit(input: {
  pricePaise: bigint;
  percentBps: number;
  minOrderPaise: bigint;
  sample: boolean;
}): OrderDeposit | null {
  const { pricePaise } = input;
  if (input.sample || pricePaise < input.minOrderPaise || pricePaise <= 0n) return null;
  const exact = (pricePaise * BigInt(input.percentBps) + BPS - 1n) / BPS;
  const depositPaise = ((exact + RUPEE - 1n) / RUPEE) * RUPEE;
  if (depositPaise <= 0n || depositPaise >= pricePaise) return null;
  return { depositPaise, balancePaise: pricePaise - depositPaise };
}

/**
 * P-I3: an order a carrier collects is booked when its supplier accepts it, so its dispatch
 * cannot wait for a payment: under `before_dispatch` it is paid whole (D2).
 */
export const dispatchCanWait = (deliveryMode: string, dueRule: BalanceDueRule): boolean =>
  dueRule === 'on_delivery' || deliveryMode !== 'platform';

/**
 * D2: the checkout's allocation, per supplier order by its key. `DEPOSIT_NOTHING` when no order
 * takes one: the buyer asked for a deposit and would pay everything now.
 */
export function planDeposits<K>(
  orders: readonly {
    key: K;
    holdPaise: bigint;
    contributionPaise: bigint;
    sample: boolean;
    deliveryMode: string;
  }[],
  terms: Pick<DepositTerms, 'minOrderPaise' | 'dueRule'>,
  percentBps: number,
): Map<K, OrderDeposit> {
  const plan = new Map<K, OrderDeposit>();
  for (const o of orders) {
    if (!dispatchCanWait(o.deliveryMode, terms.dueRule)) continue;
    const split = orderDeposit({
      pricePaise: o.holdPaise - o.contributionPaise,
      percentBps,
      minOrderPaise: terms.minOrderPaise,
      sample: o.sample,
    });
    if (split) plan.set(o.key, split);
  }
  if (plan.size === 0) {
    throw refused(
      'DEPOSIT_NOTHING',
      'No supplier order here is large enough for a deposit; pay it whole.',
      { minOrderPaise: String(terms.minOrderPaise) },
    );
  }
  return plan;
}

/** The order's states in which its money is live: a balance may be owed and paid. */
const LIVE = ['paid', 'confirmed', 'dispatched', 'delivered', 'claimed', 'returning'];
/** The order ended: a balance still owed is never asked for (D8). */
const ENDED = ['cancelled', 'refunding', 'refunded', 'released'];

export interface BalanceFacts {
  status: BalanceStatus;
  dueRule: BalanceDueRule;
  payDays: number;
  orderStatus: string;
  /** When the deposit was paid (the checkout's payment); null before it. */
  depositPaidAt: Date | null;
  deliveredAt: Date | null;
}

/** D3: the day the balance is owed by; null while what it counts from has not happened. */
export function balanceDueAt(
  f: Pick<BalanceFacts, 'dueRule' | 'payDays' | 'depositPaidAt' | 'deliveredAt'>,
): Date | null {
  const from = f.dueRule === 'on_delivery' ? f.deliveredAt : f.depositPaidAt;
  return from ? new Date(from.getTime() + f.payDays * DAY_MS) : null;
}

/** The balance as shown (D11). */
export function balanceState(f: BalanceFacts, now: Date): BalanceState {
  if (f.status === 'paid') return 'paid';
  if (f.status === 'cancelled' || ENDED.includes(f.orderStatus)) return 'cancelled';
  if (!LIVE.includes(f.orderStatus)) return 'waiting';
  const dueAt = balanceDueAt(f);
  return dueAt && now.getTime() > dueAt.getTime() ? 'overdue' : 'due';
}

/** P-I2, D4: it may be paid now: owed on a live order (before its day too, under either rule). */
export const balancePayable = (f: BalanceFacts, now: Date): boolean => {
  const state = balanceState(f, now);
  return state === 'due' || state === 'overdue';
};

/** P-I3, D10: the order's balance is still owed, so what waits for it waits. */
export const balanceOwed = (f: Pick<BalanceFacts, 'status' | 'orderStatus'>): boolean =>
  f.status === 'due' && !ENDED.includes(f.orderStatus);

/** D8: a balance kept as owed whose order ended: the sweep cancels it. */
export const balanceLapsed = (f: Pick<BalanceFacts, 'status' | 'orderStatus'>): boolean =>
  f.status === 'due' && ENDED.includes(f.orderStatus);

// ---------------------------------------------------------------------------------------------
// The buyer's separate figures (D11, P-I5)

export interface MoneyFacts {
  /** Payments' hold; null before the checkout is paid. */
  hold: {
    status: string;
    amountPaise: bigint;
    refunds: readonly {
      kind: 'hold' | 'excess_payment' | 'platform';
      amountPaise: bigint;
      status: string;
    }[];
  } | null;
  /** {Brand}'s promotion in the hold: never the buyer's money. */
  contributionPaise: bigint;
  /** The balance still owed; nothing without one. */
  balanceOwedPaise: bigint;
}

export interface MoneyFigures {
  /** The buyer's money applied to this order and not returned or being returned. */
  allocatedPaise: bigint;
  /** Received and not applied to the order, and not yet back with the buyer. */
  unappliedPaise: bigint;
  /** What could still go back to the buyer's sources: nothing once the supplier is paid. */
  refundablePaise: bigint;
  outstandingPaise: bigint;
}

const APPLIED = ['held', 'releasing', 'released', 'refunding'];
const GONE = ['failed', 'rejected'];

export function moneyFigures(f: MoneyFacts): MoneyFigures {
  const hold = f.hold;
  if (!hold) {
    return {
      allocatedPaise: 0n,
      unappliedPaise: 0n,
      refundablePaise: 0n,
      outstandingPaise: f.balanceOwedPaise,
    };
  }
  const returned = hold.refunds
    .filter((r) => r.kind === 'hold' && !GONE.includes(r.status))
    .reduce((sum, r) => sum + r.amountPaise, 0n);
  const left = hold.amountPaise - f.contributionPaise - returned;
  const allocatedPaise = APPLIED.includes(hold.status) && left > 0n ? left : 0n;
  const unappliedPaise = hold.refunds
    .filter(
      (r) => r.kind === 'excess_payment' && r.status !== 'completed' && r.status !== 'rejected',
    )
    .reduce((sum, r) => sum + r.amountPaise, 0n);
  return {
    allocatedPaise,
    unappliedPaise,
    refundablePaise: hold.status === 'held' ? allocatedPaise : 0n,
    outstandingPaise: f.balanceOwedPaise,
  };
}

/**
 * D6: Payments' hold against Commerce's order and balance, while the hold has its money (`held`;
 * a refund in progress or a release moves it by their own rules). `over`: it holds more than the
 * order costs; `unapplied`: it holds the whole price while the balance is still shown as owed;
 * `short`: the balance is shown as paid and the hold lacks it. Refunds are taken off both sides.
 * Null when they agree.
 */
export function balanceMismatch(input: {
  status: BalanceStatus;
  /** The order's whole hold when fully paid: its price to the buyer plus {Brand}'s promotion. */
  fullPaise: bigint;
  balancePaise: bigint;
  hold: { status: string; amountPaise: bigint };
}): 'over' | 'unapplied' | 'short' | null {
  const { hold, status } = input;
  if (hold.status !== 'held' || status === 'cancelled') return null;
  if (hold.amountPaise > input.fullPaise) return 'over';
  if (status === 'due') return hold.amountPaise >= input.fullPaise ? 'unapplied' : null;
  return hold.amountPaise < input.fullPaise ? 'short' : null;
}
