// A deposit at checkout and the balance later, the pure rules (docs/design/partial-payments.md D1
// to D3, D6, D11; plan TD-16): who may take it and at what percentage, each supplier order's
// deposit and balance, the balance's day and state, and the buyer's separate figures.
import { describe, expect, it } from 'vitest';
import { depositRules } from '../src/modules/commerce';

type BalanceFacts = depositRules.BalanceFacts;
type DepositTerms = depositRules.DepositTerms;
const {
  balanceDueAt,
  dispatchCanWait,
  balanceLapsed,
  balanceMismatch,
  balanceOwed,
  balancePayable,
  balanceState,
  depositOffered,
  depositPercent,
  moneyFigures,
  orderDeposit,
  payDaysOf,
  planDeposits,
} = depositRules;

const TERMS: DepositTerms = {
  enabled: true,
  buyers: 'businesses',
  percentBps: 2_000,
  minPercentBps: 1_000,
  maxPercentBps: 5_000,
  minOrderPaise: 2_500_000n,
  dueRule: 'before_dispatch',
  balanceDays: 7,
  deliveryBalanceDays: 3,
};
const ASK = { terms: TERMS, business: true, emi: false, tradeCredit: false, bankTransfer: false };
const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return null;
};
const at = (iso: string) => new Date(iso);

describe('who may pay a deposit (D1)', () => {
  it('is offered only when switched on, and to individuals only when the audience says so', () => {
    expect(depositOffered(TERMS, true)).toBe(true);
    expect(depositOffered(TERMS, false)).toBe(false);
    expect(depositOffered({ ...TERMS, buyers: 'everyone' }, false)).toBe(true);
    expect(depositOffered({ ...TERMS, enabled: false }, true)).toBe(false);
  });

  it('takes the default percentage, or the buyer’s own within the floor and ceiling', () => {
    expect(depositPercent(ASK)).toBe(2_000);
    expect(depositPercent({ ...ASK, percentBps: 1_000 })).toBe(1_000);
    expect(depositPercent({ ...ASK, percentBps: 5_000 })).toBe(5_000);
    expect(codeOf(() => depositPercent({ ...ASK, percentBps: 999 }))).toBe('DEPOSIT_PERCENT');
    expect(codeOf(() => depositPercent({ ...ASK, percentBps: 5_001 }))).toBe('DEPOSIT_PERCENT');
  });

  it('refuses each way to pay it does not go with, and a buyer it is not for', () => {
    expect(codeOf(() => depositPercent({ ...ASK, business: false }))).toBe('DEPOSIT_UNAVAILABLE');
    expect(codeOf(() => depositPercent({ ...ASK, terms: { ...TERMS, enabled: false } }))).toBe(
      'DEPOSIT_UNAVAILABLE',
    );
    expect(codeOf(() => depositPercent({ ...ASK, emi: true }))).toBe('DEPOSIT_EMI');
    expect(codeOf(() => depositPercent({ ...ASK, tradeCredit: true }))).toBe(
      'DEPOSIT_TRADE_CREDIT',
    );
    expect(codeOf(() => depositPercent({ ...ASK, bankTransfer: true }))).toBe(
      'DEPOSIT_BANK_TRANSFER',
    );
  });
});

describe('each supplier order’s deposit and balance (D2)', () => {
  const split = (pricePaise: bigint, percentBps = 2_000, sample = false) =>
    orderDeposit({ pricePaise, percentBps, minOrderPaise: 2_500_000n, sample });

  it('is the percentage rounded up to a whole rupee, the rest owed', () => {
    expect(split(18_000_000n)).toEqual({ depositPaise: 3_600_000n, balancePaise: 14_400_000n });
    // 20% of ₹25,000.55 is ₹5,000.11: ₹5,001.
    expect(split(2_500_055n)).toEqual({ depositPaise: 500_100n, balancePaise: 1_999_955n });
  });

  it('pays a small order, a sample order and one with nothing left to owe whole', () => {
    expect(split(2_499_999n)).toBeNull();
    expect(split(18_000_000n, 2_000, true)).toBeNull();
    expect(
      orderDeposit({ pricePaise: 150n, percentBps: 9_900, minOrderPaise: 100n, sample: false }),
    ).toBeNull();
  });

  it('adds up to the price for any price and percentage', () => {
    for (let i = 0; i < 300; i += 1) {
      const pricePaise = BigInt(2_500_000 + Math.floor(Math.random() * 90_000_000));
      const percentBps = 100 + Math.floor(Math.random() * 9_800);
      const made = split(pricePaise, percentBps);
      if (!made) continue;
      expect(made.depositPaise + made.balancePaise).toBe(pricePaise);
      expect(made.depositPaise % 100n).toBe(0n);
      expect(made.depositPaise > 0n && made.balancePaise > 0n).toBe(true);
    }
  });

  const OWN = { contributionPaise: 0n, sample: false, deliveryMode: 'seller' };

  it('pays an order a carrier collects whole before dispatch, never on delivery', () => {
    const carried = [{ ...OWN, key: 'tiles', holdPaise: 18_000_000n, deliveryMode: 'platform' }];
    expect(codeOf(() => planDeposits(carried, TERMS, 2_000))).toBe('DEPOSIT_NOTHING');
    expect(planDeposits(carried, { ...TERMS, dueRule: 'on_delivery' }, 2_000).size).toBe(1);
    const collected = [{ ...OWN, key: 'tiles', holdPaise: 18_000_000n, deliveryMode: 'pickup' }];
    expect(planDeposits(collected, TERMS, 2_000).size).toBe(1);
  });

  it('allocates per supplier order, on what each costs the buyer after the promotion', () => {
    const plan = planDeposits(
      [
        { ...OWN, key: 'steel', holdPaise: 18_000_000n, contributionPaise: 1_000_000n },
        { ...OWN, key: 'fittings', holdPaise: 1_200_000n },
      ],
      TERMS,
      2_000,
    );
    expect([...plan.keys()]).toEqual(['steel']);
    expect(plan.get('steel')).toEqual({ depositPaise: 3_400_000n, balancePaise: 13_600_000n });
  });

  it('knows whose dispatch can wait for a payment', () => {
    expect(dispatchCanWait('seller', 'before_dispatch')).toBe(true);
    expect(dispatchCanWait('platform', 'before_dispatch')).toBe(false);
    expect(dispatchCanWait('platform', 'on_delivery')).toBe(true);
  });

  it('refuses when no order would take one', () => {
    expect(
      codeOf(() => planDeposits([{ ...OWN, key: 'a', holdPaise: 1_200_000n }], TERMS, 2_000)),
    ).toBe('DEPOSIT_NOTHING');
  });
});

describe('the balance’s day and state (D3, D8)', () => {
  const facts = (over: Partial<BalanceFacts> = {}): BalanceFacts => ({
    status: 'due',
    dueRule: 'before_dispatch',
    payDays: 7,
    orderStatus: 'confirmed',
    depositPaidAt: at('2026-11-01T06:00:00.000Z'),
    deliveredAt: null,
    ...over,
  });

  it('freezes the rule’s own days', () => {
    expect(payDaysOf(TERMS)).toBe(7);
    expect(payDaysOf({ ...TERMS, dueRule: 'on_delivery' })).toBe(3);
  });

  it('counts from the deposit before dispatch, from delivery on delivery', () => {
    expect(balanceDueAt(facts())).toEqual(at('2026-11-08T06:00:00.000Z'));
    expect(balanceDueAt(facts({ dueRule: 'on_delivery', payDays: 3 }))).toBeNull();
    expect(
      balanceDueAt(
        facts({ dueRule: 'on_delivery', payDays: 3, deliveredAt: at('2026-11-05T06:00:00.000Z') }),
      ),
    ).toEqual(at('2026-11-08T06:00:00.000Z'));
  });

  it('waits for the deposit, is due, then overdue, and ends with the order', () => {
    const now = at('2026-11-02T00:00:00.000Z');
    expect(balanceState(facts({ orderStatus: 'pending_payment', depositPaidAt: null }), now)).toBe(
      'waiting',
    );
    expect(balanceState(facts(), now)).toBe('due');
    expect(balanceState(facts(), at('2026-11-08T06:00:00.001Z'))).toBe('overdue');
    expect(balanceState(facts({ status: 'paid' }), now)).toBe('paid');
    for (const orderStatus of ['cancelled', 'refunding', 'refunded', 'released']) {
      expect(balanceState(facts({ orderStatus }), now)).toBe('cancelled');
      expect(balanceLapsed(facts({ orderStatus }))).toBe(true);
      expect(balanceOwed(facts({ orderStatus }))).toBe(false);
    }
    expect(balanceState(facts({ status: 'cancelled' }), now)).toBe('cancelled');
  });

  it('may be paid while due or overdue, early too under on delivery, and never twice', () => {
    const now = at('2026-11-02T00:00:00.000Z');
    expect(balancePayable(facts(), now)).toBe(true);
    expect(balancePayable(facts(), at('2026-12-01T00:00:00.000Z'))).toBe(true);
    expect(balancePayable(facts({ dueRule: 'on_delivery', orderStatus: 'dispatched' }), now)).toBe(
      true,
    );
    expect(balancePayable(facts({ status: 'paid' }), now)).toBe(false);
    expect(balancePayable(facts({ orderStatus: 'pending_payment' }), now)).toBe(false);
    expect(balancePayable(facts({ orderStatus: 'cancelled' }), now)).toBe(false);
  });

  it('is owed while its order lives, whatever its day', () => {
    expect(balanceOwed(facts())).toBe(true);
    expect(balanceOwed(facts({ orderStatus: 'delivered' }))).toBe(true);
    expect(balanceOwed(facts({ status: 'paid' }))).toBe(false);
    expect(balanceLapsed(facts())).toBe(false);
  });
});

describe('the buyer’s separate figures (D11)', () => {
  const hold = (
    amountPaise: bigint,
    refunds: {
      kind: 'hold' | 'excess_payment' | 'platform';
      amountPaise: bigint;
      status: string;
    }[] = [],
    status = 'held',
  ) => ({ status, amountPaise, refunds });

  it('shows the balance as outstanding before anything is paid', () => {
    expect(moneyFigures({ hold: null, contributionPaise: 0n, balanceOwedPaise: 800n })).toEqual({
      allocatedPaise: 0n,
      unappliedPaise: 0n,
      refundablePaise: 0n,
      outstandingPaise: 800n,
    });
  });

  it('counts the deposit as allocated and refundable, never {Brand}’s promotion', () => {
    expect(
      moneyFigures({ hold: hold(300n), contributionPaise: 100n, balanceOwedPaise: 800n }),
    ).toEqual({
      allocatedPaise: 200n,
      unappliedPaise: 0n,
      refundablePaise: 200n,
      outstandingPaise: 800n,
    });
  });

  it('takes refunds asked or settled off what is allocated, not failed ones', () => {
    const figures = moneyFigures({
      hold: hold(1_000n, [
        { kind: 'hold', amountPaise: 300n, status: 'instructed' },
        { kind: 'hold', amountPaise: 100n, status: 'completed' },
        { kind: 'hold', amountPaise: 50n, status: 'failed' },
      ]),
      contributionPaise: 0n,
      balanceOwedPaise: 0n,
    });
    expect(figures.allocatedPaise).toBe(600n);
    expect(figures.refundablePaise).toBe(600n);
  });

  it('shows a returned payment as unapplied until it is back, never as allocated', () => {
    const figures = moneyFigures({
      hold: hold(1_000n, [
        { kind: 'excess_payment', amountPaise: 800n, status: 'instructed' },
        { kind: 'excess_payment', amountPaise: 800n, status: 'failed' },
        { kind: 'excess_payment', amountPaise: 500n, status: 'completed' },
      ]),
      contributionPaise: 0n,
      balanceOwedPaise: 0n,
    });
    expect(figures.unappliedPaise).toBe(1_600n);
    expect(figures.allocatedPaise).toBe(1_000n);
  });

  it('has nothing refundable once the supplier is paid, and nothing allocated once refunded', () => {
    const paid = moneyFigures({
      hold: hold(1_000n, [], 'released'),
      contributionPaise: 0n,
      balanceOwedPaise: 0n,
    });
    expect(paid).toMatchObject({ allocatedPaise: 1_000n, refundablePaise: 0n });
    const back = moneyFigures({
      hold: hold(1_000n, [{ kind: 'hold', amountPaise: 1_000n, status: 'completed' }], 'refunded'),
      contributionPaise: 0n,
      balanceOwedPaise: 0n,
    });
    expect(back).toMatchObject({ allocatedPaise: 0n, refundablePaise: 0n });
  });

  it('is never negative', () => {
    for (let i = 0; i < 200; i += 1) {
      const amount = BigInt(1 + Math.floor(Math.random() * 10_000));
      const figures = moneyFigures({
        hold: hold(amount, [
          {
            kind: 'hold',
            amountPaise: BigInt(Math.floor(Math.random() * 12_000)),
            status: 'instructed',
          },
        ]),
        contributionPaise: BigInt(Math.floor(Math.random() * 12_000)),
        balanceOwedPaise: 0n,
      });
      expect(figures.allocatedPaise >= 0n && figures.refundablePaise >= 0n).toBe(true);
    }
  });
});

describe('the hold against the balance (D6)', () => {
  const check = (status: 'due' | 'paid' | 'cancelled', amountPaise: bigint, holdStatus = 'held') =>
    balanceMismatch({
      status,
      fullPaise: 1_000n,
      balancePaise: 800n,
      hold: { status: holdStatus, amountPaise },
    });

  it('agrees for a deposit held with the balance owed, and the whole held once paid', () => {
    expect(check('due', 200n)).toBeNull();
    expect(check('paid', 1_000n)).toBeNull();
  });

  it('finds a balance at Payments that Commerce still shows as owed', () => {
    expect(check('due', 1_000n)).toBe('unapplied');
  });

  it('finds a balance shown as paid that the hold lacks, and a hold above the price', () => {
    expect(check('paid', 200n)).toBe('short');
    expect(check('paid', 1_200n)).toBe('over');
    expect(check('due', 1_200n)).toBe('over');
  });

  it('says nothing of a hold released, being refunded or void, or a cancelled balance', () => {
    expect(check('due', 1_000n, 'released')).toBeNull();
    expect(check('paid', 200n, 'refunding')).toBeNull();
    expect(check('cancelled', 1_200n)).toBeNull();
  });
});
