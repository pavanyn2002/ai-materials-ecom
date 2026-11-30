// Materials orders for the customer (materials-orders.md §3–§5, §10): what each seller could
// supply of a list, an order's state and next step in words, when cancelling, confirming delivery
// (SVC-5) and claiming are offered, the claim form's parsing, and the order pages as they render.
// A project's materials page is in materials-list.test.tsx; the photo upload in uploads.test.ts.
import { brand as shippedBrand } from '@brand/config';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/actions/project-materials', () => {
  const action = async () => undefined;
  return {
    addMaterial: action,
    changeMaterial: action,
    removeMaterial: action,
    placeOrder: action,
  };
});
vi.mock('../src/app/actions/materials-orders', () => {
  const action = async () => undefined;
  return { cancelOrder: action, claimOrder: action, confirmReceived: action, payOrder: action };
});
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const m = await import('../src/lib/account/materials');
const orderView = await import('../src/components/account/materials-order-view');
import {
  delivered,
  item,
  line,
  NOW,
  offer,
  order,
  SELLER_A,
  SELLER_B,
  seller,
  ULID,
} from './materials-fixtures';

type Order = import('../src/lib/account/materials').Order;

describe('the list in words', () => {
  it('says quantities in the seller’s unit and prices per unit', () => {
    expect(m.quantityText(1, 'BOX', 'en')).toBe('1 box');
    expect(m.quantityText(12, 'BAG', 'en')).toBe('12 bags');
    expect(m.quantityText(5, 'KGS', 'en')).toBe('5 kg');
    expect(m.quantityText(3, 'XYZ', 'en')).toBe('3 XYZ');
    expect(m.perUnit('100000', 'BOX', 'en')).toBe('₹1,000 a box');
    expect(m.perUnit('50', 'XYZ', 'en')).toBe('₹0.50 a XYZ');
  });

  it('knows what is left to order and the cheapest offer', () => {
    expect(m.remaining({ quantity: 12, ordered: 5 })).toBe(7);
    expect(m.remaining({ quantity: 12, ordered: 15 })).toBe(0);
    const both = item({ offers: [offer(SELLER_A, '100000'), offer(SELLER_B, '95000')] });
    expect(m.cheapest(both)?.sellerOrgId).toBe(SELLER_B);
    expect(m.cheapest(item({ offers: [] }))).toBeUndefined();
  });
});

describe('one order per seller (C1)', () => {
  it('offers each seller what it sells of the list, most lines first, then cheapest', () => {
    const tiles = item();
    const adhesive = item({
      id: `mli_${'1'.repeat(26)}`,
      title: 'Tile adhesive',
      quantity: 3,
      offers: [
        offer(SELLER_A, '40000', { unit: 'BAG', minQuantity: 5 }),
        offer(SELLER_B, '39000', { unit: 'BAG' }),
      ],
    });
    const grout = item({
      id: `mli_${'2'.repeat(26)}`,
      title: 'Grout',
      offers: [offer(SELLER_B, '10000')],
      ordered: 12,
    });
    const untaxed = item({
      id: `mli_${'3'.repeat(26)}`,
      title: 'Spacers',
      offers: [offer(SELLER_B, '500', { gstRateBps: null })],
    });
    const [first, second] = m.baskets([tiles, adhesive, grout, untaxed]);
    // A sells tiles and adhesive (raised to its minimum of 5 bags); B adhesive only: grout is
    // ordered already and spacers have no GST rate yet.
    expect(first?.sellerOrgId).toBe(SELLER_A);
    expect(first?.lines.map((l) => [l.item.title, l.quantity])).toEqual([
      ['Grey floor tile', 12],
      ['Tile adhesive', 5],
    ]);
    expect(first?.estimatePaise).toBe(1_200_000n + 200_000n);
    expect(second?.lines.map((l) => l.item.title)).toEqual(['Tile adhesive']);
    expect(second?.estimatePaise).toBe(117_000n);
  });

  it('ranks sellers with as many lines by the lower estimate', () => {
    const cheap = item({ offers: [offer(SELLER_A, '200'), offer(SELLER_B, '100')] });
    expect(m.baskets([cheap]).map((b) => b.sellerOrgId)).toEqual([SELLER_B, SELLER_A]);
    const even = item({ offers: [offer(SELLER_A, '100'), offer(SELLER_B, '100')] });
    expect(m.baskets([even])).toHaveLength(2);
    expect(m.baskets([])).toEqual([]);
  });
});

describe('an order in words (§3)', () => {
  it('names every state and where it is on the way to the site', () => {
    for (const status of Object.keys(m.ORDER_TONE) as Order['status'][]) {
      expect(m.orderStatus(status, 'en').label.length).toBeGreaterThan(3);
      expect(m.orderMoneySentence(order({ status }), 'en').length).toBeGreaterThan(10);
    }
    expect(m.orderStep('pending_payment')).toBe(0);
    expect(m.orderStep('dispatched')).toBe(3);
    expect(m.orderStep('released')).toBe(4);
    expect(m.orderStep('cancelled')).toBeNull();
    expect(m.settling('pending_payment')).toBe(true);
    expect(m.settling('paid')).toBe(false);
  });

  it('asks for one next step in each state', () => {
    const kind = (o: Order) => m.orderNext(o, NOW).kind;
    expect(kind(order({ status: 'pending_payment' }))).toBe('pay');
    expect(kind(order())).toBe('waiting_seller');
    expect(m.orderNext(order({ status: 'confirmed', promisedDate: '2026-10-19' }), NOW)).toEqual({
      kind: 'confirmed',
      date: '2026-10-19',
    });
    expect(kind(order({ status: 'dispatched' }))).toBe('on_its_way');
    expect(kind(delivered())).toBe('check');
    // After the 48 hours, a delivered order needs nothing more.
    expect(m.orderNext(delivered(), new Date('2026-10-19T00:00:00.000Z')).kind).toBe('complete');
    expect(kind(order({ status: 'claimed' }))).toBe('claim_review');
    expect(kind(order({ status: 'released' }))).toBe('complete');
    expect(m.orderNext(order({ status: 'refunded' }), NOW)).toEqual({ kind: 'refund', done: true });
    expect(m.orderNext(order({ status: 'cancelled', cancelReason: 'Late' }), NOW)).toEqual({
      kind: 'cancelled',
      reason: 'Late',
    });
  });

  it('lists the dates that happened, in order', () => {
    const dates = m.orderDates(
      delivered({ promisedDate: '2026-10-16', releasedAt: '2026-10-23T05:00:00.000Z' }),
      'en',
    );
    expect(dates.map((d) => d.label)).toEqual([
      'Ordered',
      'You asked for',
      'Seller’s delivery date',
      'Dispatched',
      'Delivered',
      'Paid to the seller',
    ]);
    expect(m.orderDates(order({ wantedBy: null }), 'en').map((d) => d.label)).toEqual(['Ordered']);
  });
});

describe('what the customer may do (Q6, Q7)', () => {
  it('cancels a paid order until the seller invoices it', () => {
    expect(m.canCancel(order())).toBe(true);
    expect(m.canCancel(order({ status: 'confirmed' }))).toBe(true);
    expect(m.canCancel(order({ status: 'confirmed', invoiceNumber: 'SP/1' }))).toBe(false);
    expect(m.canCancel(order({ status: 'pending_payment' }))).toBe(false);
  });

  it('confirms delivery once, while damage can still be claimed (SVC-5)', () => {
    expect(m.canConfirmReceipt(delivered(), NOW)).toBe(true);
    expect(m.canConfirmReceipt(delivered({ acknowledgedAt: NOW.toISOString() }), NOW)).toBe(false);
    expect(m.canConfirmReceipt(delivered(), new Date('2026-10-18T04:00:00.000Z'))).toBe(false);
    expect(m.canConfirmReceipt(order({ status: 'dispatched' }), NOW)).toBe(false);
  });

  it('claims damage once, until the window the API gives closes', () => {
    expect(m.canClaim(delivered(), NOW)).toBe(true);
    expect(m.canClaim(delivered(), new Date('2026-10-18T04:00:00.000Z'))).toBe(false);
    expect(m.canClaim(delivered({ claimBy: null }), NOW)).toBe(false);
    const claim = {
      id: `moc_${ULID}`,
      status: 'open' as const,
      description: 'Three boxes cracked',
      lines: [{ lineNo: 1, quantity: 3 }],
      refundPaise: null,
      contributionPaise: '0',
      decisionNote: null,
      decidedAt: null,
      createdAt: NOW.toISOString(),
    };
    expect(m.canClaim(delivered({ claim }), NOW)).toBe(false);
    expect(m.canClaim(order({ status: 'dispatched' }), NOW)).toBe(false);
  });

  it('reads the claimed lines, refusing the claim if any is more than was delivered', () => {
    const lines = [1, 2, 3].map((lineNo) => ({ lineNo, quantity: 10 }));
    const form = new FormData();
    form.set('qty_1', '3');
    form.set('qty_2', '');
    form.set('qty_3', '10');
    expect(m.claimLines(form, lines)).toEqual([
      { lineNo: 1, quantity: 3 },
      { lineNo: 3, quantity: 10 },
    ]);
    form.set('qty_2', '99');
    expect(m.claimLines(form, lines)).toEqual([]);
    form.set('qty_2', 'two');
    expect(m.claimLines(form, lines)).toEqual([]);
  });

  it('says a quantity below the seller’s minimum in words of its own', () => {
    expect(m.orderErrorCode('QUANTITY_INVALID')).toBe('material_minimum');
    expect(m.orderErrorCode('NOT_OFFERED')).toBe('NOT_OFFERED');
  });

  it('takes 1 to 10 photos the picker uploaded, as media ids only (APP-16)', () => {
    const media = (n: number) => `med_${String(n).padStart(26, '0')}`;
    const form = (...ids: string[]) => {
      const f = new FormData();
      for (const id of ids) f.append('photoIds', id);
      return f;
    };
    expect(m.claimPhotoIds(form(media(1), media(1), 'med_bad'))).toEqual({
      photoIds: [media(1)],
    });
    expect(m.claimPhotoIds(form()).error).toBe('claim_photos');
    expect(m.claimPhotoIds(form('med_bad')).error).toBe('claim_photos');
    const eleven = Array.from({ length: 11 }, (_, i) => media(i + 1));
    expect(m.claimPhotoIds(form(...eleven)).error).toBe('claim_photos');
    // A file posted to the action is ignored: photos go through /api/uploads.
    const withFile = form(media(2));
    withFile.append('photoIds', new File([new Uint8Array(4)], 'p.jpg', { type: 'image/jpeg' }));
    expect(m.claimPhotoIds(withFile)).toEqual({ photoIds: [media(2)] });
  });
});

describe('the order pages', () => {
  it('previews the priced order before paying', () => {
    const html = renderToStaticMarkup(
      <orderView.OrderPreview
        brand={shippedBrand}
        projectId={`prj_${ULID}`}
        sellerName="Kaveri Supplies"
        seller={{ ...seller, rating: { average: null, count: 0 } }}
        preview={{
          sellerOrgId: SELLER_A,
          lines: [line],
          money: order().money,
          ewayBillRequired: true,
        }}
        quantities={[{ itemId: `mli_${ULID}`, quantity: 12 }]}
        today="2026-10-16"
      />,
    );
    expect(html).toContain('Your order from Kaveri Supplies');
    expect(html).toContain('Kaveri Building Supplies Pvt Ltd');
    expect(html).toContain('No reviews yet');
    expect(html).toContain('HSN 69072100');
    expect(html).toContain('(18%)');
    expect(html).toContain('CGST and SGST');
    expect(html).toContain('e-way bill');
    expect(html).toContain(`name="line_mli_${ULID}" value="12"`);
    expect(html).toContain('min="2026-10-16"');
    expect(html).toContain('Pay ₹14,160');
  });

  it('shows the next step, the way to the site and the goods', () => {
    const card = (o: Order) =>
      renderToStaticMarkup(<orderView.OrderNextCard order={o} now={NOW} />);
    expect(card(order({ status: 'pending_payment' }))).toContain('Pay ₹14,160 to place the order');
    expect(card(order({ status: 'pending_payment' }))).toContain('Waiting for you');
    expect(card(order())).toContain('Kaveri Supplies is confirming the order');
    expect(card(order({ status: 'confirmed', promisedDate: '2026-10-19' }))).toContain(
      'Confirmed for delivery on 19 Oct 2026',
    );
    expect(card(order({ status: 'confirmed' }))).toContain('Confirmed</h2>');
    expect(card(order({ status: 'dispatched', ewayBillNumber: '123456789012' }))).toContain(
      'E-way bill 123456789012',
    );
    expect(card(order({ status: 'dispatched' }))).not.toContain('E-way bill');
    expect(card(delivered())).toContain('Check the goods');
    // SVC-5: the customer's own confirmation starts their 48 hours; offered until given.
    expect(card(delivered())).toContain('Everything arrived: confirm delivery');
    expect(card(delivered({ acknowledgedAt: NOW.toISOString() }))).not.toContain(
      'confirm delivery',
    );
    expect(card(delivered({ claimBy: null }))).toContain('Delivered</h2>');
    expect(card(order({ status: 'claimed' }))).toContain('reviewing your claim');
    expect(card(order({ status: 'refunding' }))).toContain('Your refund is on its way');
    expect(card(order({ status: 'refunded' }))).toContain('Refunded</h2>');
    expect(card(order({ status: 'cancelled', cancelReason: 'Ordered twice' }))).toContain(
      'Ordered twice.',
    );
    expect(card(order({ status: 'cancelled' }))).toContain('Nothing was taken');

    const steps = renderToStaticMarkup(<orderView.OrderSteps order={order()} />);
    expect(steps).toContain('aria-current="step"');
    expect(
      renderToStaticMarkup(<orderView.OrderSteps order={order({ status: 'cancelled' })} />),
    ).toBe('');
    const goods = renderToStaticMarkup(
      <orderView.OrderGoods
        brand={shippedBrand}
        order={order({ money: { ...order().money, interstate: true } })}
      />,
    );
    expect(goods).toContain('IGST');
    expect(goods).toContain('12 boxes');
    // The order names who sold it (compliance.md K3).
    expect(goods).toContain('Kaveri Building Supplies Pvt Ltd');
    expect(goods).toContain('GSTIN 29AAECK1234M1Z2');
  });

  it('lists the details, the invoices and the delivery photos', () => {
    const facts = renderToStaticMarkup(
      <orderView.OrderFacts order={delivered({ ewayBillNumber: '123456789012' })} />,
    );
    expect(facts).toContain('Received by');
    expect(facts).toContain('123456789012');
    expect(facts).not.toContain('You confirmed it arrived');
    expect(
      renderToStaticMarkup(
        <orderView.OrderFacts order={delivered({ acknowledgedAt: '2026-10-16T05:00:00.000Z' })} />,
      ),
    ).toContain('You confirmed it arrived');
    expect(facts).toContain('Third floor, use the service lift');
    const plain = renderToStaticMarkup(<orderView.OrderFacts order={order({ siteNote: null })} />);
    expect(plain).not.toContain('Received by');
    const papers = renderToStaticMarkup(
      <orderView.OrderPapers
        order={delivered({
          invoices: [
            {
              id: 'inv_1',
              number: 'SP/2026-27/0001',
              kind: 'supply',
              totalPaise: '1416000',
              issuedAt: NOW.toISOString(),
              document: { id: 'med_1', status: 'ready', url: 'https://files/inv.pdf' },
            },
            {
              id: 'inv_2',
              number: 'CN/2026-27/0001',
              kind: 'credit_note',
              totalPaise: '354000',
              issuedAt: NOW.toISOString(),
              document: null,
            },
            {
              id: 'inv_3',
              number: 'X/1',
              kind: 'other',
              totalPaise: '1',
              issuedAt: NOW.toISOString(),
              document: null,
            },
          ],
          proofPhotos: [
            { id: 'med_2', status: 'ready', url: 'https://files/proof.webp' },
            { id: 'med_3', status: 'pending', url: null },
          ],
        })}
      />,
    );
    expect(papers).toContain('Tax invoice SP/2026-27/0001, ₹14,160');
    expect(papers).toContain('rel="noopener noreferrer"');
    expect(papers).toContain('Credit note CN/2026-27/0001');
    expect(papers).toContain('Invoice X/1');
    expect(papers).toContain('https://files/proof.webp');
    expect(renderToStaticMarkup(<orderView.OrderPapers order={order()} />)).toBe('');
  });

  it('offers a claim within the window, and shows one once raised', () => {
    const form = renderToStaticMarkup(<orderView.OrderClaim order={delivered()} now={NOW} />);
    expect(form).toContain('name="qty_1"');
    expect(form).toContain('max="12"');
    // The picker uploads each photo as it is picked; the form itself sends no file (APP-16).
    expect(form).toContain('type="file"');
    expect(form).not.toContain('name="photos"');
    expect(form).toContain('Photos of the damage (1 to 10)');
    expect(renderToStaticMarkup(<orderView.OrderClaim order={order()} now={NOW} />)).toBe('');
    const claim = {
      id: `moc_${ULID}`,
      description: 'Three boxes cracked',
      lines: [{ lineNo: 1, quantity: 3 }],
      contributionPaise: '0',
      decidedAt: null,
      createdAt: NOW.toISOString(),
    };
    const shown = (c: Partial<NonNullable<Order['claim']>>) =>
      renderToStaticMarkup(
        <orderView.OrderClaim
          order={delivered({
            claim: { ...claim, status: 'open', refundPaise: null, decisionNote: null, ...c },
          })}
          now={NOW}
        />,
      );
    expect(shown({})).toContain('Under review');
    expect(shown({ status: 'rejected', decisionNote: 'Cracks were there before' })).toContain(
      'Not accepted: Cracks were there before',
    );
    expect(shown({ status: 'rejected' })).toContain('Not accepted.');
    expect(shown({ status: 'refunded', refundPaise: '354000', decisionNote: 'Sorry' })).toContain(
      'Accepted: ₹3,540 back to you. Sorry',
    );
    expect(shown({ status: 'accepted' })).toContain('Accepted.');
  });

  it('offers cancelling until the invoice', () => {
    expect(renderToStaticMarkup(<orderView.OrderCancel order={order()} />)).toContain(
      'Cancel and refund ₹14,160',
    );
    expect(renderToStaticMarkup(<orderView.OrderCancel order={delivered()} />)).toBe('');
  });
});
