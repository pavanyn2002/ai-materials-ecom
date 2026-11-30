// A supplier's own credit on the web (docs/design/supplier-credit.md §6, D4, D7, Q7; TD-17): what
// the checkout offers for each answer core-api gives for the cart (nothing for a cart that cannot
// use it, a choice when the order fits or an approval covers it, otherwise why not and what to do),
// the panel and the choice in words that say the platform neither collects nor lends, an order on
// credit in its payment panel as owed and due rather than paid, the forms' notes and links, and the
// account's statement (§12): each kind in words, the balance either side of zero, the running
// balances shown as core-api sent them, in each language.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/account/(signed-in)/purchases/credit/actions', () => {
  const action = async () => undefined;
  return {
    acceptCreditTerms: action,
    askCreditOverLimit: action,
    flagCreditPayment: action,
    placeAsBusiness: action,
    withdrawCreditOverLimit: action,
  };
});
vi.mock('../src/app/account/(signed-in)/orders/actions', () => ({
  payBalance: async () => undefined,
}));

const sc = await import('../src/lib/account/supplier-credit');
const { SupplierCreditPanel, SupplierCreditRadio } =
  await import('../src/components/account/supplier-credit-choice');
const { OrderPayment } = await import('../src/components/account/order-payment');
const { SupplierCreditBook } = await import('../src/components/account/supplier-credit-book');
const { translator } = await import('../src/i18n/catalogue');
const { tradeSupplierCredit } = await import('../src/i18n/messages/trade-supplier-credit');
type Book = import('../src/lib/account/supplier-credit').CreditBook;
type Cart = import('../src/lib/account/supplier-credit').CartSupplierCredit;
type OverLimit = import('../src/lib/account/supplier-credit').CreditOverLimit;
type PaymentView = import('../src/lib/account/payment').OrderPaymentView;

const ID = (prefix: string, n = 1) => `${prefix}_${String(n).padStart(26, '0')}`;
const ACCOUNT = ID('cca');
const SUPPLIER = ID('org', 2);
const BUSINESS = ID('org', 3);
const NOW = new Date('2026-11-25T06:00:00.000Z');

const cart = (overrides: Partial<Cart> = {}): Cart => ({
  status: 'ready',
  supplierOrgId: SUPPLIER,
  accountId: ACCOUNT,
  limitPaise: '50000000',
  availablePaise: '20000000',
  termsDays: 30,
  mayAsk: true,
  ...overrides,
});

const approval = (overrides: Partial<OverLimit> = {}): OverLimit => ({
  id: ID('cco'),
  amountPaise: '30000000',
  status: 'approved',
  note: null,
  decisionReason: null,
  expiresAt: '2026-11-26T06:00:00.000Z',
  createdAt: '2026-11-24T06:00:00.000Z',
  ...overrides,
});

describe('what the checkout offers of the supplier’s credit (D4, D7, Q7)', () => {
  it('offers nothing without an answer, for oneself, several suppliers or no account', () => {
    expect(sc.creditOffer(null, '100', [], NOW)).toEqual({ kind: 'none' });
    for (const status of ['off', 'no_business', 'several_suppliers', 'no_account'] as const) {
      expect(
        sc.creditOffer(cart({ status, accountId: null, supplierOrgId: null }), '100', [], NOW),
      ).toEqual({ kind: 'none' });
    }
  });

  it('asks to place as the business when the session does not place its purchases', () => {
    expect(sc.creditOffer(cart({ status: 'not_allowed' }), '100', [], NOW)).toEqual({
      kind: 'act',
    });
  });

  it('says a paused or overdue account, and the terms waiting for acceptance', () => {
    expect(sc.creditOffer(cart({ status: 'paused' }), '100', [], NOW).kind).toBe('paused');
    expect(sc.creditOffer(cart({ status: 'overdue' }), '100', [], NOW).kind).toBe('overdue');
    expect(sc.creditOffer(cart({ status: 'terms' }), '100', [], NOW)).toMatchObject({
      kind: 'terms',
      limitPaise: '50000000',
      termsDays: 30,
    });
  });

  it('offers the choice when the order fits what is available, with no approval', () => {
    expect(sc.creditOffer(cart(), '20000000', [], NOW)).toEqual({
      kind: 'offer',
      accountId: ACCOUNT,
      supplierOrgId: SUPPLIER,
      availablePaise: '20000000',
      termsDays: 30,
      overLimitId: null,
    });
    expect(sc.needsApprovals(cart(), '20000000')).toBe(false);
  });

  it('over the limit: uses an approval that covers it, else asks, says the request waiting, or none', () => {
    expect(sc.needsApprovals(cart(), '25000000')).toBe(true);
    const usable = approval();
    expect(sc.creditOffer(cart(), '25000000', [usable], NOW)).toMatchObject({
      kind: 'offer',
      overLimitId: usable.id,
    });
    // Expired, too small or not approved: not used.
    for (const o of [
      approval({ expiresAt: '2026-11-25T05:00:00.000Z' }),
      approval({ amountPaise: '24000000' }),
      approval({ status: 'used' }),
    ]) {
      expect(sc.creditOffer(cart(), '25000000', [o], NOW).kind).toBe('over');
    }
    const asked = approval({ status: 'asked', expiresAt: null });
    expect(sc.creditOffer(cart(), '25000000', [asked], NOW)).toMatchObject({
      kind: 'over',
      payPaise: '25000000',
      availablePaise: '20000000',
      mayAsk: true,
      asked: { id: asked.id },
    });
    expect(sc.creditOffer(cart({ mayAsk: false }), '25000000', [], NOW)).toMatchObject({
      kind: 'over',
      mayAsk: false,
      asked: null,
    });
  });

  it('offers nothing for an amount it cannot read', () => {
    expect(sc.creditOffer(cart(), undefined, [], NOW)).toEqual({ kind: 'none' });
    expect(sc.creditOffer(cart(), 'abc', [], NOW)).toEqual({ kind: 'none' });
  });
});

describe('the checkout’s words', () => {
  const place = { address: ID('adr') };
  const panel = (offer: ReturnType<typeof sc.creditOffer>) =>
    renderToStaticMarkup(
      <SupplierCreditPanel
        offer={offer}
        supplier="Kaveri Tiles"
        business="Asha Interiors"
        orgId={BUSINESS}
        place={place}
        brand="Brand"
      />,
    );

  it('shows nothing when the choice is offered or there is no account', () => {
    expect(panel({ kind: 'none' })).toBe('');
    expect(panel(sc.creditOffer(cart(), '100', [], NOW))).toBe('');
  });

  it('says the supplier is paid directly and the platform neither collects nor lends', () => {
    const offer = sc.creditOffer(cart(), '100', [], NOW) as Extract<
      ReturnType<typeof sc.creditOffer>,
      { kind: 'offer' }
    >;
    const html = renderToStaticMarkup(
      <SupplierCreditRadio
        offer={offer}
        supplier="Kaveri Tiles"
        brand="Brand"
        inputClass=""
        choiceClass=""
      />,
    );
    expect(html).toContain('value="supplier_credit"');
    expect(html).toContain('Buy on Kaveri Tiles’s credit: ₹2,00,000 available');
    expect(html).toContain('within 30 days of delivery');
    expect(html).toContain('You pay Kaveri Tiles directly; Brand does not collect or lend');
  });

  it('asks for the terms to be accepted, with the box to tick and the business', () => {
    const html = panel(sc.creditOffer(cart({ status: 'terms' }), '100', [], NOW));
    expect(html).toContain('offers Asha Interiors credit of up to ₹5,00,000');
    expect(html).toContain('name="accept"');
    expect(html).toContain(`value="${ACCOUNT}"`);
    expect(html).toContain(`name="address" value="${place.address}"`);
    expect(html).toContain('Accept the terms');
  });

  it('over the limit: the form asking the supplier, with the order’s amount', () => {
    const html = panel(sc.creditOffer(cart(), '25000000', [], NOW));
    expect(html).toContain('This order is ₹2,50,000; ₹2,00,000 is available');
    expect(html).toContain('name="amountPaise" value="25000000"');
    expect(html).toContain('Ask Kaveri Tiles to approve this order');
  });

  it('over the limit with a request waiting: withdraw it; with no approver: pay another way', () => {
    const asked = approval({ status: 'asked', expiresAt: null });
    const waiting = panel(sc.creditOffer(cart(), '25000000', [asked], NOW));
    expect(waiting).toContain('Withdraw the request');
    expect(waiting).toContain(`value="${asked.id}"`);
    expect(panel(sc.creditOffer(cart({ mayAsk: false }), '25000000', [], NOW))).toContain(
      'does not approve orders over the limit',
    );
  });

  it('says an overdue account blocks credit and links to what is owed', () => {
    const html = panel(sc.creditOffer(cart({ status: 'overdue' }), '100', [], NOW));
    expect(html).toContain('past its due day');
    expect(html).toContain(`/account/purchases/credit?for=${BUSINESS}`);
  });

  it('offers to place as the business', () => {
    const html = panel({ kind: 'act' });
    expect(html).toContain('Place as Asha Interiors');
    expect(html).toContain(`name="orgId" value="${BUSINESS}"`);
  });
});

describe('an order on credit in its payment panel (TD-12)', () => {
  const view = (credit: PaymentView['supplierCredit']): PaymentView =>
    ({
      orderId: ID('mto'),
      checkoutId: ID('chk'),
      state: 'confirmed',
      paymentRef: 'pi_1',
      method: 'supplier_credit',
      payBy: null,
      orderPaise: '2128720',
      paidPaise: '2128720',
      refundPendingPaise: '0',
      refundedPaise: '0',
      outstandingPaise: '0',
      allocatedPaise: '2128720',
      unappliedPaise: '0',
      refundablePaise: '2128720',
      balance: null,
      supplierCredit: credit,
      extrasPaise: '0',
      duplicatePaise: '0',
      refunds: [],
      timeline: [],
      documents: [],
    }) as unknown as PaymentView;
  const credit = {
    accountId: ACCOUNT,
    amountPaise: '2128720',
    paidPaise: '0',
    reversedPaise: '0',
    owedPaise: '2128720',
    standing: 'not_due' as const,
    deliveredOn: '2026-10-20',
    dueOn: '2026-11-19',
  };

  it('says owed to the supplier and due on its day, never paid', () => {
    const html = renderToStaticMarkup(<OrderPayment view={view(credit)} />);
    expect(html).toContain('On the supplier’s credit: ₹21,287.20 owed, due on 19 Nov 2026');
    expect(html).toContain('Paid to the supplier');
    expect(html).toContain('nothing is collected here');
    expect(html).not.toContain('pi_1');
  });

  it('picks the words by standing', () => {
    expect(sc.orderCreditKey({ ...credit, dueOn: null })).toBe('payment.notDelivered');
    expect(sc.orderCreditKey({ ...credit, standing: 'overdue' })).toBe('payment.overdue');
    expect(sc.orderCreditKey({ ...credit, standing: 'disputed' })).toBe('payment.disputed');
    expect(sc.orderCreditKey({ ...credit, standing: 'paid' })).toBe('payment.paid');
    expect(sc.orderCreditKey({ ...credit, standing: 'reversed' })).toBe('payment.reversed');
    expect(sc.orderCreditKey({ ...credit, standing: 'due' })).toBe('payment.owed');
  });
});

describe('the forms and links', () => {
  const form = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };

  it('reads a note within core-api’s bounds, or none', () => {
    expect(sc.noteOf(form({}))).toEqual({ ok: true, value: null });
    expect(sc.noteOf(form({ note: '  rush job  ' }))).toEqual({ ok: true, value: 'rush job' });
    expect(sc.noteOf(form({ note: 'ok' }))).toEqual({ ok: false });
    expect(sc.noteOf(form({ note: 'x'.repeat(501) }))).toEqual({ ok: false });
  });

  it('knows the checkout’s choice, the links and the supplier’s name', () => {
    expect(sc.isSupplierCreditChoice(form({ emi: 'supplier_credit' }))).toBe(true);
    expect(sc.isSupplierCreditChoice(form({ emi: 'trade_credit' }))).toBe(false);
    expect(sc.supplierCreditAccountHref(BUSINESS, ACCOUNT)).toBe(
      `/account/purchases/credit/${ACCOUNT}?for=${BUSINESS}`,
    );
    expect(
      sc.supplierNameOf([{ sellerOrgId: SUPPLIER, sellerName: 'Kaveri Tiles' }], SUPPLIER),
    ).toBe('Kaveri Tiles');
    expect(sc.supplierNameOf([], SUPPLIER)).toBeNull();
  });

  it('says only the notices its forms wrote', () => {
    expect(sc.creditNoticeOf('accepted', 'en')).toContain('Terms accepted');
    expect(sc.creditNoticeOf('anything', 'en')).toBeUndefined();
    expect(sc.creditNoticeOf(undefined, 'en')).toBeUndefined();
  });

  it('a payment may be flagged once and a request withdrawn while open', () => {
    expect(sc.mayFlag({ status: 'recorded', flaggedAt: null })).toBe(true);
    expect(sc.mayFlag({ status: 'recorded', flaggedAt: NOW.toISOString() })).toBe(false);
    expect(sc.mayFlag({ status: 'reversed', flaggedAt: null })).toBe(false);
    expect(sc.mayWithdraw({ status: 'asked' })).toBe(true);
    expect(sc.mayWithdraw({ status: 'used' })).toBe(false);
  });
});

describe('the account’s statement (§12)', () => {
  const book: Book = {
    account: {} as Book['account'],
    from: '2026-11-01',
    to: '2026-11-30',
    openingPaise: '50000',
    totals: { drawn: '100000', given_back: '-20000', paid: '-140000', payment_reversed: '0' },
    closingPaise: '-10000',
    lines: [
      {
        id: ID('ccm', 1),
        kind: 'drawn',
        amountPaise: '100000',
        balancePaise: '150000',
        occurredAt: '2026-11-03T06:00:00.000Z',
        postedAt: '2026-11-03T06:00:00.000Z',
        orderId: ID('mto', 1),
        paymentId: null,
        ref: ID('cce', 1),
      },
      {
        id: ID('ccm', 2),
        kind: 'given_back',
        amountPaise: '-20000',
        balancePaise: '130000',
        occurredAt: '2026-11-05T06:00:00.000Z',
        postedAt: '2026-11-05T06:00:00.000Z',
        orderId: ID('mto', 1),
        paymentId: null,
        ref: `${ID('cce', 1)}:refund:rf_1`,
      },
      {
        id: ID('ccm', 3),
        kind: 'paid',
        amountPaise: '-140000',
        balancePaise: '-10000',
        occurredAt: '2026-11-09T18:30:00.000Z',
        postedAt: '2026-11-11T06:00:00.000Z',
        orderId: null,
        paymentId: ID('ccp', 1),
        ref: ID('ccp', 1),
      },
    ],
    linesOmitted: 0,
  };

  it('says who owes whom either side of zero, and checks the sum', () => {
    expect(sc.bookBalance('50000')).toEqual({ key: 'book.youOwe', amountPaise: '50000' });
    expect(sc.bookBalance('-10000')).toEqual({ key: 'book.paidAhead', amountPaise: '10000' });
    expect(sc.bookBalance('0').key).toBe('book.nothingOwed');
    expect(sc.bookReconciles(book)).toBe(true);
    expect(sc.bookReconciles({ ...book, closingPaise: '0' })).toBe(false);
  });

  it('shows the month’s totals and each movement with what was owed after it', () => {
    const html = renderToStaticMarkup(
      <SupplierCreditBook
        book={book}
        month="2026-11"
        orgId={BUSINESS}
        supplier="Acme Tiles"
        business="Studio North"
        brand="Brand"
      />,
    );
    expect(html).toContain('data-slot="supplier-credit-statement"');
    expect(html).toContain('Ordered on credit');
    expect(html).toContain('Payment the supplier recorded');
    expect(html).toContain('₹1,500');
    expect(html).toContain('−₹100');
    expect(html).toContain('Acme Tiles owes you ₹100 (paid ahead)');
    expect(html).toContain('You owe Acme Tiles ₹500');
    expect(html).toContain('Brand holds none of this money');
    expect(html.match(/data-kind=/g)).toHaveLength(3);
  });

  it('has every statement message in Hindi and Kannada, as drafts', () => {
    const en = translator('en', tradeSupplierCredit);
    for (const locale of ['hi', 'kn'] as const) {
      const say = translator(locale, tradeSupplierCredit);
      for (const k of sc.BOOK_KINDS) {
        expect(say(sc.BOOK_KIND_KEYS[k])).not.toBe(en(sc.BOOK_KIND_KEYS[k]));
        expect(say(sc.BOOK_LINE_KEYS[k])).not.toBe(en(sc.BOOK_LINE_KEYS[k]));
      }
      expect(say('book.youOwe', { supplier: 'Acme', amount: '₹5' })).toContain('₹5');
    }
  });
});
