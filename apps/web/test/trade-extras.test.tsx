// Trade buying extras in the customer area (docs/design/trade-extras.md E1–E4): labels read from
// forms and URLs, the pickup locations chosen, a pickup's code in words and when a new one may be
// asked, the statement's month and signed amounts, reorders' schedules and forms, the cart's
// skipped items, and the pieces as they render: a pickup order, the code shown once, the statement
// with a credit note, and a reorder priced now.
import { brand as shippedBrand } from '@brand/config';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { shopOrder } from './shop-fixtures';

vi.mock('../src/app/account/(signed-in)/orders/actions', () => {
  const action = async () => undefined;
  return {
    payCheckout: action,
    mockLenderPaysCheckout: action,
    cancelSellerOrder: action,
    confirmShopReceived: action,
    claimShopOrder: action,
    returnShopOrder: action,
    withdrawShopReturn: action,
    reorder: action,
    setCheckoutLabels: action,
    askPickupCode: async (state: unknown) => state,
  };
});
vi.mock('../src/app/account/(signed-in)/reorders/actions', () => {
  const action = async () => undefined;
  return {
    createReorder: action,
    changeReorder: action,
    setReorderStatus: action,
    endReorder: action,
    cartReorder: action,
  };
});
vi.mock('../src/app/actions/materials-orders', () => {
  const action = async () => undefined;
  return { cancelOrder: action, claimOrder: action, confirmReceived: action, payOrder: action };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const x = await import('../src/lib/account/trade-extras');
const { deliveryText } = await import('../src/lib/storefront/cart-view');
const { SellerOrderSection } = await import('../src/components/account/shop-order-view');
const { PickupCode } = await import('../src/components/account/pickup-code');
const { SubmitOnChange } = await import('../src/components/account/submit-on-change');
const { StatementView } = await import('../src/components/account/trade-statement');
const { PricedLines, ReorderActions, ReorderList } =
  await import('../src/components/account/reorder-view');
type TradeStatement = import('../src/lib/account/trade-extras').TradeStatement;
type Reorder = import('../src/lib/account/trade-extras').Reorder;
type PricedReorder = import('../src/lib/account/trade-extras').PricedReorder;

const ID = (prefix: string, c: string) => `${prefix}_${c.repeat(26)}`;
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

describe('labels (E1)', () => {
  it('reads both labels, trimmed, an empty one clearing, a long one refused', () => {
    expect(x.labelsOf(form({ clientLabel: '  Mehta ', projectLabel: '' }))).toEqual({
      ok: true,
      value: { clientLabel: 'Mehta', projectLabel: null },
    });
    expect(x.labelsOf(new FormData())).toEqual({
      ok: true,
      value: { clientLabel: null, projectLabel: null },
    });
    expect(x.labelsOf(form({ clientLabel: 'a'.repeat(61) }))).toEqual({
      ok: false,
      error: 'label_long',
    });
    expect(x.labelsOf(form({ projectLabel: 'a'.repeat(60) })).ok).toBe(true);
  });

  it('filters by words of 1 to 60 characters, else not at all', () => {
    expect(x.labelFilter(' Kitchen ')).toBe('Kitchen');
    expect(x.labelFilter('')).toBeUndefined();
    expect(x.labelFilter('a'.repeat(61))).toBeUndefined();
    expect(x.labelFilter(['Kitchen'])).toBeUndefined();
  });

  it('says the labels in a line, or nothing', () => {
    expect(x.labelText({ clientLabel: 'Mehta', projectLabel: 'Kitchen' }, 'en')).toBe(
      'For Mehta · Kitchen',
    );
    expect(x.labelText({ clientLabel: null, projectLabel: 'Kitchen' }, 'en')).toBe('For Kitchen');
    expect(x.labelText({ clientLabel: null, projectLabel: null }, 'en')).toBeNull();
  });
});

describe('store pickup (E4)', () => {
  const A = ID('slo', 'A');
  const B = ID('slo', 'B');

  it('keeps well-formed locations once each, from a URL, a list or a comma-separated value', () => {
    expect(x.pickupIds(A)).toEqual([A]);
    expect(x.pickupIds([A, B, A])).toEqual([A, B]);
    expect(x.pickupIds(`${A},${B}`)).toEqual([A, B]);
    expect(x.pickupIds([`${A},nope`, 'slo_x', 42])).toEqual([A]);
    expect(x.pickupIds(undefined)).toEqual([]);
    const many = Array.from({ length: 12 }, (_, i) => ID('slo', 'ABCDEFGHJKMN'[i]!));
    expect(x.pickupIds(many)).toHaveLength(x.MAX_PICKUPS);
  });

  it('applies a pickup tick as it changes, still a plain GET form', () => {
    const form = SubmitOnChange({ method: 'get', action: '/account/checkout' });
    const requestSubmit = vi.fn();
    form.props.onChange({ currentTarget: { requestSubmit } });
    expect(requestSubmit).toHaveBeenCalledOnce();
    expect(renderToStaticMarkup(form)).toBe(
      '<form action="/account/checkout" method="get"></form>',
    );
  });

  it('says a pickup consignment has no freight', () => {
    const text = deliveryText(
      { deliveryMode: 'pickup', serviceable: false, promisedDate: null },
      () => '',
      'en',
    );
    expect(text).toContain('You collect it from the seller’s store');
    expect(text).toContain('No delivery charge.');
  });

  const pickup = (over: Partial<import('../src/lib/account/trade-extras').CounterPickup> = {}) => ({
    state: 'active' as const,
    attemptsLeft: 5,
    issuesLeft: 4,
    pickedUpAt: null,
    ...over,
  });

  it('says where the code stands, never the code', () => {
    const text = (
      over: Parameters<typeof pickup>[0],
      status: Parameters<typeof x.counterPickupText>[1] = 'dispatched',
    ) => x.counterPickupText(pickup(over), status, 'en');
    expect(x.counterPickupText(pickup({ state: 'not_issued' }), 'confirmed', 'en')).toContain(
      'getting it ready',
    );
    // Ready, but its first code was not sent: never "getting it ready".
    expect(text({ state: 'not_issued' })).toContain('your code has not been sent yet');
    expect(text({})).toContain('Ready to collect');
    expect(text({ state: 'locked' })).toContain('Ask for a new one');
    expect(text({ state: 'picked_up', pickedUpAt: '2026-10-17T08:00:00.000Z' }, 'delivered')).toBe(
      'Collected on 17 Oct, 1:30 pm.',
    );
  });

  it('offers a new code only while it waits at the counter, and while any are left', () => {
    expect(x.canAskPickupCode({ status: 'dispatched', counterPickup: pickup() })).toBe(true);
    expect(
      x.canAskPickupCode({ status: 'dispatched', counterPickup: pickup({ state: 'locked' }) }),
    ).toBe(true);
    expect(
      x.canAskPickupCode({ status: 'dispatched', counterPickup: pickup({ issuesLeft: 0 }) }),
    ).toBe(false);
    expect(x.canAskPickupCode({ status: 'confirmed', counterPickup: pickup() })).toBe(false);
    // core-api gives a new code only after the first.
    expect(
      x.canAskPickupCode({ status: 'dispatched', counterPickup: pickup({ state: 'not_issued' }) }),
    ).toBe(false);
    expect(x.canAskPickupCode({ status: 'dispatched', counterPickup: null })).toBe(false);
    expect(
      x.canAskPickupCode({ status: 'delivered', counterPickup: pickup({ state: 'picked_up' }) }),
    ).toBe(false);
  });

  it('renders a pickup order: where to collect, no delivery charge, and a new code', () => {
    const order = shopOrder({
      status: 'dispatched',
      deliveryMode: 'pickup',
      deliveredAt: null,
      money: { ...shopOrder().money, freightPaise: '0', freightGstPaise: '0' },
      counterPickup: pickup(),
      pickupAt: {
        name: 'Kaveri Supplies, Whitefield',
        line1: '12 ITPL Road',
        line2: null,
        city: 'Bengaluru',
        pincode: '560066',
      },
    });
    const html = renderToStaticMarkup(
      <SellerOrderSection brand={shippedBrand} order={order} now={new Date()} />,
    );
    expect(html).toContain('Ready to collect at the store');
    expect(html).toContain('Kaveri Supplies, Whitefield, 12 ITPL Road, Bengaluru 560066');
    expect(html).toContain('Get a new pickup code');
    expect(html).not.toContain('Delivery with GST');
  });

  it('shows a new code once, with how many are left', () => {
    const html = renderToStaticMarkup(
      <PickupCode
        checkoutId={ID('chk', '1')}
        orderId={ID('mto', '1')}
        issuesLeft={3}
        initial={{ status: 'issued', code: '042517', issuesLeft: 0 }}
      />,
    );
    expect(html).toContain('042517');
    expect(html).toContain('This was the last new code for this order.');
    // Announced from a live region that was there before it, and focusable for the move to it.
    expect(html).toMatch(/^<div aria-live="polite"><div data-slot="pickup-code" tabindex="-1"/);
    const idle = renderToStaticMarkup(
      <PickupCode checkoutId={ID('chk', '1')} orderId={ID('mto', '1')} issuesLeft={1} />,
    );
    expect(idle).toContain('1 new code left.');
    expect(idle).not.toContain('042517');
    expect(idle).toContain('<div aria-live="polite"></div>');
  });
});

describe('the statement (E2, Q2)', () => {
  const NOW = new Date('2026-10-31T20:00:00.000Z'); // 1 Nov, 1:30 am in IST

  it('takes the month from the URL, else this IST month, never a later one', () => {
    expect(x.istMonth(NOW)).toBe('2026-11');
    expect(x.statementMonth('2026-09', NOW)).toBe('2026-09');
    expect(x.statementMonth('2026-12', NOW)).toBe('2026-11');
    expect(x.statementMonth('2026-13', NOW)).toBe('2026-11');
    expect(x.statementMonth(undefined, NOW)).toBe('2026-11');
  });

  it('lists the last months newest first, across a year', () => {
    expect(x.recentMonths(new Date('2026-02-10T00:00:00.000Z'), 4)).toEqual([
      '2026-02',
      '2026-01',
      '2025-12',
      '2025-11',
    ]);
    expect(x.monthText('2026-10')).toBe('October 2026');
  });

  it('offers the month asked for when it is older than those listed', () => {
    expect(x.statementMonths('2026-10', NOW)).toHaveLength(12);
    expect(x.statementMonths('2024-03', NOW)).toEqual([...x.recentMonths(NOW), '2024-03']);
  });

  it('keeps the month and a well-formed business in the page’s address', () => {
    const org = ID('org', 'T');
    expect(x.statementPath('2026-09', org)).toBe(
      `/account/trade/statement?month=2026-09&org=${org}`,
    );
    expect(x.statementPath('2026-09', 'org_<x>')).toBe('/account/trade/statement?month=2026-09');
    expect(x.statementPath('2026-09')).toBe('/account/trade/statement?month=2026-09');
    expect(x.statementMediaId(ID('med', 'M'))).toBe(ID('med', 'M'));
    expect(x.statementMediaId('med_nope')).toBeNull();
  });

  describe('whose statement (owners only)', () => {
    const OWNED = ID('org', 'A');
    const ALSO = ID('org', 'B');
    const MEMBER = ID('org', 'C');
    const orgs = [
      { id: OWNED, kind: 'trade_buyer', role: 'owner', displayName: 'Studio A' },
      { id: ALSO, kind: 'trade_buyer', role: 'owner', displayName: 'Studio B' },
      { id: MEMBER, kind: 'trade_buyer', role: 'member', displayName: 'Studio C' },
      { id: ID('org', 'S'), kind: 'seller', role: 'owner', displayName: 'A shop' },
    ];
    const owned = [
      { orgId: OWNED, name: 'Studio A' },
      { orgId: ALSO, name: 'Studio B' },
    ];

    it('shows the one asked for when they own it, switching to it only then', () => {
      expect(x.statementChoice(orgs, OWNED, ALSO)).toEqual({
        kind: 'chosen',
        owned,
        orgId: ALSO,
        active: false,
      });
      expect(x.statementChoice(orgs, OWNED)).toEqual({
        kind: 'chosen',
        owned,
        orgId: OWNED,
        active: true,
      });
    });

    it('lets them choose when the session’s is not theirs, never taking the first', () => {
      expect(x.statementChoice(orgs, MEMBER)).toEqual({ kind: 'choose', owned });
      expect(x.statementChoice(orgs, null, '')).toEqual({ kind: 'choose', owned });
    });

    it('refuses one they do not own or do not belong to, and a member of none', () => {
      expect(x.statementChoice(orgs, OWNED, MEMBER)).toEqual({ kind: 'owners_only' });
      expect(x.statementChoice(orgs, OWNED, ID('org', 'Z'))).toEqual({ kind: 'owners_only' });
      expect(x.statementChoice([orgs[2]!], MEMBER)).toEqual({ kind: 'owners_only' });
      expect(x.statementChoice([orgs[3]!], null)).toEqual({ kind: 'none' });
    });
  });

  it('waits for the PDF only while the file is there without a link', () => {
    expect(x.statementPdf({ data: { status: 'ready', url: 'https://f/s.pdf' } })).toEqual({
      kind: 'ready',
      url: 'https://f/s.pdf',
    });
    expect(x.statementPdf({ data: { status: 'rendering', url: null } })).toEqual({
      kind: 'pending',
    });
    expect(x.statementPdf({ data: { status: 'failed', url: null } })).toEqual({
      kind: 'failed',
      error: 'statement_pdf_failed',
    });
    expect(x.statementPdf({ error: { error: { code: 'FORBIDDEN' } } })).toEqual({
      kind: 'failed',
      error: 'FORBIDDEN',
    });
    expect(x.statementPdf({ error: undefined })).toEqual({ kind: 'failed', error: 'GENERIC' });
  });

  const doc = (kind: 'supply' | 'credit_note', n: string, client: string | null) => ({
    invoiceId: `inv_${n}`,
    number: `SP/2627/00000${n}`,
    kind,
    issuedAt: '2026-10-12T06:00:00.000Z',
    orderId: ID('mto', n),
    checkoutId: ID('chk', n),
    sellerOrgId: ID('org', 'S'),
    sellerName: 'Kaveri Supplies',
    clientLabel: client,
    projectLabel: client ? 'Kitchen' : null,
    taxablePaise: kind === 'supply' ? '400000' : '100000',
    cgstPaise: kind === 'supply' ? '36000' : '9000',
    sgstPaise: kind === 'supply' ? '36000' : '9000',
    igstPaise: '0',
    totalPaise: kind === 'supply' ? '472000' : '118000',
  });

  it('counts a credit note’s amounts as negative', () => {
    expect(x.signedAmounts(doc('credit_note', '2', null))).toEqual({
      taxablePaise: -100000n,
      gstPaise: -18000n,
      totalPaise: -118000n,
    });
    expect(x.signedAmounts(doc('supply', '1', 'Mehta')).gstPaise).toBe(72000n);
  });

  const statement = (documents: TradeStatement['documents']): TradeStatement => ({
    orgId: ID('org', 'T'),
    month: '2026-10',
    legalName: 'Studio Firm Private Limited',
    gstin: '29ABCCE1234F1Z5',
    documents,
    // FG-23: outside suppliers' documents, apart.
    outside: { documents: [], totals: { taxablePaise: '0', gstPaise: '0', totalPaise: '0' } },
    totals: {
      taxablePaise: '300000',
      cgstPaise: '27000',
      sgstPaise: '27000',
      igstPaise: '0',
      totalPaise: '354000',
    },
    byClient: [
      {
        client: 'Mehta',
        documents: 1,
        totals: {
          taxablePaise: '400000',
          cgstPaise: '36000',
          sgstPaise: '36000',
          igstPaise: '0',
          totalPaise: '472000',
        },
      },
      {
        client: null,
        documents: 1,
        totals: {
          taxablePaise: '-100000',
          cgstPaise: '-9000',
          sgstPaise: '-9000',
          igstPaise: '0',
          totalPaise: '-118000',
        },
      },
    ],
  });

  it('renders the totals, each document with its order and labels, and the clients', () => {
    const html = renderToStaticMarkup(
      <StatementView
        statement={statement([doc('supply', '1', 'Mehta'), doc('credit_note', '2', null)])}
      />,
    );
    expect(html).toContain('October 2026 in total');
    expect(html).toContain('₹3,540');
    expect(html).toContain('Tax invoice SP/2627/000001');
    expect(html).toContain('Credit note SP/2627/000002');
    expect(html).toContain('−₹1,180');
    expect(html).toContain('Mehta · Kitchen');
    expect(html).toContain(`href="/account/orders/${ID('chk', '1')}"`);
    expect(html).toContain('Not labelled');
  });

  it('says an empty month plainly', () => {
    const html = renderToStaticMarkup(
      <StatementView statement={{ ...statement([]), byClient: [] }} />,
    );
    expect(html).toContain('Nothing invoiced in October 2026');
  });
});

describe('scheduled reorders (E3)', () => {
  it('says the schedule in words', () => {
    const s = (
      cadence: 'weeks' | 'monthly',
      everyWeeks: number | null,
      dayOfMonth: number | null,
    ) => x.scheduleText({ cadence, everyWeeks, dayOfMonth }, 'en');
    expect(s('weeks', 1, null)).toBe('Every week');
    expect(s('weeks', 3, null)).toBe('Every 3 weeks');
    expect(s('monthly', null, 1)).toBe('Monthly, on the 1st');
    expect(s('monthly', null, 2)).toBe('Monthly, on the 2nd');
    expect(s('monthly', null, 3)).toBe('Monthly, on the 3rd');
    expect(s('monthly', null, 11)).toBe('Monthly, on the 11th');
    expect(s('monthly', null, 22)).toBe('Monthly, on the 22nd');
    expect(s('monthly', null, 28)).toBe('Monthly, on the 28th');
  });

  it('reads the name and the chosen schedule, refusing anything out of bounds', () => {
    expect(
      x.reorderForm(form({ name: ' Site stock ', cadence: 'weeks', everyWeeks: '2' })),
    ).toEqual({
      ok: true,
      value: { name: 'Site stock', schedule: { cadence: 'weeks', everyWeeks: 2 } },
    });
    expect(
      x.reorderForm(
        form({ name: 'Monthly', cadence: 'monthly', dayOfMonth: '28', everyWeeks: '' }),
      ),
    ).toEqual({
      ok: true,
      value: { name: 'Monthly', schedule: { cadence: 'monthly', dayOfMonth: 28 } },
    });
    expect(x.reorderForm(form({ name: '', everyWeeks: '2' }))).toEqual({
      ok: false,
      error: 'reorder_name',
    });
    expect(x.reorderForm(form({ name: 'a'.repeat(61), everyWeeks: '2' })).ok).toBe(false);
    for (const everyWeeks of ['0', '13', '1.5', '']) {
      expect(x.reorderForm(form({ name: 'A', cadence: 'weeks', everyWeeks }))).toEqual({
        ok: false,
        error: 'reorder_schedule',
      });
    }
    expect(x.reorderForm(form({ name: 'A', cadence: 'monthly', dayOfMonth: '29' })).ok).toBe(false);
  });

  it('carries the skipped items in the URL as well-formed ids only', () => {
    const T = ID('var', 'T');
    const P = ID('var', 'P');
    const param = x.skippedVariantsParam([
      { variantId: T },
      { variantId: 'not-an-id' },
      { variantId: P },
    ]);
    expect(param).toBe(`${T},${P}`);
    expect(x.readSkippedVariants(`${param},<script>`)).toEqual([T, P]);
    expect(x.readSkippedVariants(undefined)).toEqual([]);
  });

  const reorder = (over: Partial<Reorder> = {}): Reorder => ({
    id: ID('rod', 'R'),
    name: 'Site consumables',
    buyerOrgId: null,
    lines: [
      { variantId: ID('var', 'T'), quantity: 4 },
      { variantId: ID('var', 'P'), quantity: 2 },
    ],
    schedule: { cadence: 'weeks', everyWeeks: 2, dayOfMonth: null },
    city: 'Bengaluru',
    pincode: '560041',
    nextOn: '2026-11-05',
    lastOfferedOn: null,
    status: 'active',
    version: 1,
    createdAt: '2026-10-22T04:00:00.000Z',
    updatedAt: '2026-10-22T04:00:00.000Z',
    ...over,
  });

  it('lists each with its schedule, next day and state, or says there are none', () => {
    const html = renderToStaticMarkup(<ReorderList reorders={[reorder()]} />);
    expect(html).toContain('Site consumables');
    expect(html).toContain('Every 2 weeks · 2 items · Bengaluru · next on 5 Nov 2026');
    expect(html).toContain('On schedule');
    expect(renderToStaticMarkup(<ReorderList reorders={[]} />)).toContain('No reorders yet');
  });

  it('prices each line now, naming what cannot be bought and what the cart skipped', () => {
    const priced: PricedReorder = {
      reorder: reorder(),
      lines: [
        {
          variantId: ID('var', 'T'),
          quantity: 4,
          offerId: ID('cpi', 'O'),
          sellerOrgId: ID('org', 'S'),
          sku: 'TILE-600',
          title: 'Statuario tile',
          unitPricePaise: '100000',
          tierDiscountBps: 1000,
          taxablePaise: '360000',
          gstPaise: '64800',
          totalPaise: '424800',
          problem: null,
        },
        {
          variantId: ID('var', 'P'),
          quantity: 2,
          offerId: null,
          sellerOrgId: null,
          sku: null,
          title: null,
          unitPricePaise: null,
          tierDiscountBps: 0,
          taxablePaise: null,
          gstPaise: null,
          totalPaise: null,
          problem: 'not_offered',
        },
      ],
      totals: { taxablePaise: '360000', gstPaise: '64800', goodsPaise: '424800' },
      available: 1,
      unavailable: 1,
    };
    const html = renderToStaticMarkup(<PricedLines priced={priced} skipped={[]} />);
    expect(html).toContain('1 item can be bought, 1 cannot');
    expect(html).toContain('trade price, 10% off');
    expect(html).toContain('₹4,248');
    expect(html).toContain('No longer on sale');
    expect(html).toContain('cannot be bought now');
  });

  it('offers to cart, pause or resume, and end; nothing once ended', () => {
    const active = renderToStaticMarkup(<ReorderActions reorder={reorder()} />);
    expect(active).toContain('Add to cart');
    expect(active).toContain('Pause it');
    expect(active).toMatch(/<summary[^>]*><span>End it<\/span>/);
    expect(active).toContain('An ended reorder cannot be resumed');
    expect(
      renderToStaticMarkup(<ReorderActions reorder={reorder({ status: 'paused' })} />),
    ).toContain('Resume it');
    expect(renderToStaticMarkup(<ReorderActions reorder={reorder({ status: 'ended' })} />)).toBe(
      '',
    );
  });
});
