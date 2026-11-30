// A supplier's credit for its business buyers in Seller Hub (docs/design/supplier-credit.md §6, D2,
// D7, D10; TD-17): every state has its words, what buyers owe is split by age, the forms are read
// into core-api's bodies only as it takes them (rupees as paise, days within bounds, a payment
// never dated ahead), the notices and errors say only what we wrote, and an order on credit says
// what the buyer owes in place of a payout (TD-12); the credit book's words, its balance either
// side of zero and the sum a reader can check (§12).
import { describe, expect, it } from 'vitest';
import {
  balanceText,
  BOOK_KIND_TEXT,
  BOOK_KINDS,
  BOOK_LINE_TEXT,
  bookHasAnything,
  bookReconciles,
} from '../src/lib/credit-book';
import { creditSentence } from '../src/lib/payout';
import {
  ACCOUNT_STATE,
  daysPast,
  errorOf,
  istToday,
  METHOD_TEXT,
  MSME_DUES_HREF,
  msmeDueLine,
  msmeHint,
  noticeOf,
  OVER_LIMIT_TEXT,
  owedByAge,
  parseBuyer,
  parsePayment,
  parseReason,
  parseTerms,
  parseWritten,
  STANDING,
  type CreditEntry,
} from '../src/lib/supplier-credit';

const ID = (prefix: string, n = 1) => `${prefix}_${String(n).padStart(26, '0')}`;
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const entry = (standing: CreditEntry['standing'], owedPaise: string): CreditEntry => ({
  id: ID('cce'),
  orderId: ID('mto'),
  amountPaise: owedPaise,
  reversedPaise: '0',
  paidPaise: '0',
  owedPaise,
  status: standing === 'paid' ? 'paid' : standing === 'reversed' ? 'reversed' : 'open',
  standing,
  deliveredOn: null,
  dueOn: null,
  termsDays: 30,
  msme: false,
  createdAt: '2026-11-01T00:00:00.000Z',
});

describe('the words of each state', () => {
  it('names every account state, standing, method and request', () => {
    expect(Object.keys(ACCOUNT_STATE).sort()).toEqual(['active', 'closed', 'paused']);
    expect(Object.keys(STANDING).sort()).toEqual(
      ['disputed', 'due', 'not_due', 'overdue', 'paid', 'reversed'].sort(),
    );
    expect(Object.keys(METHOD_TEXT)).toHaveLength(5);
    expect(Object.keys(OVER_LIMIT_TEXT)).toHaveLength(6);
  });
});

describe('what buyers owe, by age', () => {
  it('splits what is owed into not due, due, overdue and disputed; paid entries count nothing', () => {
    expect(
      owedByAge([
        entry('not_due', '100'),
        entry('due', '200'),
        entry('overdue', '300'),
        entry('overdue', '50'),
        entry('disputed', '400'),
        entry('paid', '0'),
      ]),
    ).toEqual({ notDuePaise: 100n, duePaise: 200n, overduePaise: 350n, disputedPaise: 400n });
  });

  it('counts the days past a due day, none before it', () => {
    expect(daysPast('2026-11-19', '2026-11-25')).toBe(6);
    expect(daysPast('2026-11-30', '2026-11-25')).toBe(0);
    expect(daysPast(null, '2026-11-25')).toBe(0);
  });
});

describe('the forms (D2, D10)', () => {
  it('opens an account only with a limit in rupees and days within bounds', () => {
    expect(parseTerms(form({ limit: '5,00,000', days: '30' }), true)).toEqual({
      ok: true,
      value: { limitPaise: '50000000', termsDays: 30 },
    });
    expect(parseTerms(form({ days: '30' }), true)).toEqual({ ok: false, error: 'limit' });
    expect(parseTerms(form({ limit: 'lots', days: '30' }), true)).toEqual({
      ok: false,
      error: 'limit',
    });
    expect(parseTerms(form({ limit: '100', days: '181' }), true)).toEqual({
      ok: false,
      error: 'days',
    });
    expect(parseTerms(form({ limit: '100', days: '0' }), true)).toEqual({
      ok: false,
      error: 'days',
    });
  });

  it('changes only what was given, and says when nothing was', () => {
    expect(parseTerms(form({ days: '45' }), false)).toEqual({
      ok: true,
      value: { termsDays: 45 },
    });
    expect(parseTerms(form({}), false)).toEqual({ ok: false, error: 'nothing' });
  });

  it('takes the business typed over the one chosen, and only a business id', () => {
    expect(parseBuyer(form({ buyer: ID('org', 1), buyerOrgId: ID('org', 2) }))).toEqual({
      ok: true,
      value: ID('org', 2),
    });
    expect(parseBuyer(form({ buyer: ID('org', 1) }))).toEqual({ ok: true, value: ID('org', 1) });
    expect(parseBuyer(form({ buyerOrgId: 'someone' }))).toEqual({ ok: false, error: 'buyer' });
  });

  it('reads a payment received: amount, a day not ahead, how, reference and note', () => {
    const today = '2026-11-25';
    expect(
      parsePayment(
        form({
          amount: '12,500.50',
          receivedOn: '2026-11-24',
          method: 'upi',
          reference: ' UTR123 ',
          note: '',
        }),
        today,
      ),
    ).toEqual({
      ok: true,
      value: {
        amountPaise: '1250050',
        receivedOn: '2026-11-24',
        method: 'upi',
        reference: 'UTR123',
      },
    });
    const base = { amount: '100', receivedOn: today, method: 'cash' };
    expect(parsePayment(form({ ...base, amount: '0' }), today)).toMatchObject({ ok: false });
    expect(parsePayment(form({ ...base, receivedOn: '2026-11-26' }), today)).toEqual({
      ok: false,
      error: 'SUPPLIER_CREDIT_PAYMENT_DAY',
    });
    expect(parsePayment(form({ ...base, method: 'barter' }), today)).toEqual({
      ok: false,
      error: 'form',
    });
  });

  it('asks a reason of core-api’s length', () => {
    expect(parseReason(form({ reason: 'Entered twice' }))).toEqual({
      ok: true,
      value: 'Entered twice',
    });
    expect(parseReason(form({ reason: 'no' }))).toEqual({ ok: false, error: 'reason' });
  });

  it('dates today in IST', () => {
    expect(istToday(new Date('2026-11-24T20:00:00.000Z'))).toBe('2026-11-25');
  });
});

describe('notices and errors', () => {
  it('says only what we wrote; an unknown error gets the generic words', () => {
    expect(noticeOf('recorded')).toContain('Payment recorded');
    expect(noticeOf('<script>')).toBeUndefined();
    expect(errorOf('SUPPLIER_CREDIT_OPS_HOLD')).toContain('Our team paused this account');
    expect(errorOf('SOMETHING_ELSE')).toBe('That did not work. Try again.');
    expect(errorOf(undefined)).toBeUndefined();
  });
});

describe('an order on credit in the payout panel (TD-12)', () => {
  const credit = {
    accountId: ID('cca'),
    amountPaise: '2128720',
    paidPaise: '0',
    reversedPaise: '0',
    owedPaise: '2128720',
    standing: 'not_due' as const,
    deliveredOn: '2026-10-20',
    dueOn: '2026-11-19',
  };

  it('says what the buyer owes you directly and by when, never a payout', () => {
    expect(creditSentence(credit)).toBe(
      'On your credit: ₹21,287.20 owed to you, due on 19 Nov 2026. The buyer pays you directly.',
    );
    expect(creditSentence({ ...credit, dueOn: null })).toContain('due its days after delivery');
    expect(creditSentence({ ...credit, standing: 'overdue' })).toContain('overdue since');
    expect(creditSentence({ ...credit, standing: 'paid' })).toBe(
      'On your credit: paid to you by the buyer.',
    );
    expect(creditSentence(null)).toBeNull();
  });
});

describe('the credit book (§12)', () => {
  it('names every kind of movement, in the summary and on a line', () => {
    expect([...BOOK_KINDS].sort()).toEqual(['drawn', 'given_back', 'paid', 'payment_reversed']);
    for (const k of BOOK_KINDS) {
      expect(BOOK_KIND_TEXT[k]).toMatch(/\w/);
      expect(BOOK_LINE_TEXT[k]).toMatch(/\w/);
    }
    expect(BOOK_KIND_TEXT.paid).toBe('Paid to you');
  });

  it('says who owes whom, either side of zero', () => {
    expect(balanceText('2128720', 'Acme Interiors')).toBe('Acme Interiors owes you ₹21,287.20');
    expect(balanceText('-10000', 'Acme Interiors')).toBe(
      'You owe Acme Interiors ₹100 (paid ahead)',
    );
    expect(balanceText('0', 'Acme Interiors')).toBe('Acme Interiors owes you nothing');
  });

  it('checks that the opening and each kind make the closing balance', () => {
    const s = {
      openingPaise: '50000',
      totals: { drawn: '100000', given_back: '-20000', paid: '-90000', payment_reversed: '0' },
      closingPaise: '40000',
    };
    expect(bookReconciles(s)).toBe(true);
    expect(bookReconciles({ ...s, closingPaise: '40001' })).toBe(false);
    expect(bookHasAnything(s)).toBe(true);
    const nothing = {
      openingPaise: '0',
      totals: { drawn: '0', given_back: '0', paid: '0', payment_reversed: '0' },
      closingPaise: '0',
    };
    expect(bookHasAnything(nothing)).toBe(false);
  });
});

// FG-03 (msme-payments.md MP1, MP6): the written agreement, the MSME cap and what buyers owe.
describe('an MSME supplier’s days and dues', () => {
  it('reads the written-agreement box on opening either way', () => {
    expect(parseWritten(form({ written: 'yes' }), true)).toBe(true);
    expect(parseWritten(form({}), true)).toBe(false);
  });

  it('sends the box on a change only when it differs from what the account holds', () => {
    expect(parseWritten(form({ written: 'yes', currentWritten: 'yes' }), false)).toBeUndefined();
    expect(parseWritten(form({ currentWritten: 'no' }), false)).toBeUndefined();
    expect(parseWritten(form({ written: 'yes', currentWritten: 'no' }), false)).toBe(true);
    expect(parseWritten(form({ currentWritten: 'yes' }), false)).toBe(false);
  });

  it('says the cap beside the days, and nothing when not capped', () => {
    expect(msmeHint({ msmeMaxDays: null, writtenAgreement: false })).toBeUndefined();
    expect(msmeHint({ msmeMaxDays: 15, writtenAgreement: false })).toBe(
      'You are a registered MSME: at most 15 days without a written agreement.',
    );
    expect(msmeHint({ msmeMaxDays: 45, writtenAgreement: true })).toContain('45 days');
  });

  it('words an MSME order’s standing, and the refusal above the cap', () => {
    expect(msmeDueLine({ standing: 'overdue', daysPastDue: 1 })).toBe(
      '1 day past the day the law allows',
    );
    expect(msmeDueLine({ standing: 'overdue', daysPastDue: 9 })).toBe(
      '9 days past the day the law allows',
    );
    expect(msmeDueLine({ standing: 'due', daysPastDue: 0 })).toBe('Due today');
    expect(msmeDueLine({ standing: 'disputed', daysPastDue: 0 })).toContain('Disputed');
    expect(msmeDueLine({ standing: 'not_due', daysPastDue: 0 })).toBe('Not due yet');
    expect(errorOf('SUPPLIER_CREDIT_MSME_DAYS')).toContain('registered MSME');
    expect(MSME_DUES_HREF).toBe('/credit-accounts/msme');
  });
});
