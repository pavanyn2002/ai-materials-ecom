// A business's purchase order as its members read it (docs/design/purchasing.md §9; TD-06): its
// state and the supplier's acknowledgment in words, the document at one revision (parties,
// delivery, goods, totals, payment, terms, a cancellation), its revisions, what it maps to, and
// the forms that amend or cancel it. The rules behind them are in purchase-orders.test.ts.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/account/(signed-in)/purchases/orders/actions', () => ({
  amendPurchaseOrder: async () => undefined,
  cancelPurchaseOrder: async () => undefined,
}));

const {
  AcknowledgmentBadge,
  PurchaseOrderDocument,
  PurchaseOrderMapping,
  PurchaseOrderRevisions,
  PurchaseOrderStatusBadge,
  PurchaseOrderSteps,
} = await import('../src/components/account/purchase-order');
type PurchaseOrderView = import('../src/lib/account/types').PurchaseOrderView;
type Terms = PurchaseOrderView['terms'];

const ORG = `org_${'T'.repeat(26)}`;
const PO = `cpo_${'P'.repeat(26)}`;
const APPROVAL = `pap_${'A'.repeat(26)}`;
const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

function terms(over: Partial<Terms> = {}): Terms {
  return {
    revision: 2,
    buyer: { orgId: ORG, legalName: 'Asha Builders', gstin: '29AAECA1234M1Z2', address: 'MG Road' },
    supplier: {
      orgId: `org_${'S'.repeat(26)}`,
      legalName: 'Kaveri Supplies',
      gstin: null,
      address: null,
      stateCode: 'KA',
    },
    origin: { locationId: null, deliveryMode: 'seller', interstate: false },
    site: {
      city: 'Bengaluru',
      pincode: '560038',
      stateCode: 'KA',
      procurementContextId: null,
      address: '7, 2nd Main',
    },
    wantedBy: '2026-11-10',
    promisedDate: '2026-11-08',
    lines: [
      {
        lineNo: 1,
        variantId: `var_${'1'.repeat(26)}`,
        sku: 'TILE-1',
        description: 'Grey floor tile',
        hsn: '6907',
        unit: 'BOX',
        quantity: 12,
        pack: { netQuantity: '1.44', netQuantityUnit: 'sqm' },
        unitPricePaise: '100000',
        taxablePaise: '1200000',
        gstRateBps: 1800,
        gstPaise: '216000',
        totalPaise: '1416000',
        sample: false,
      },
      {
        lineNo: 2,
        variantId: `var_${'2'.repeat(26)}`,
        sku: 'TILE-2',
        description: 'Marble sample',
        hsn: '6802',
        unit: 'NOS',
        quantity: 1,
        pack: null,
        unitPricePaise: '0',
        taxablePaise: '0',
        gstRateBps: 0,
        gstPaise: '0',
        totalPaise: '0',
        sample: true,
      },
    ],
    freight: { paise: '50000', gstRateBps: 1800, gstPaise: '9000' },
    totals: {
      taxablePaise: '1200000',
      gstPaise: '216000',
      levyPaise: '0',
      goodsPaise: '1416000',
      totalPaise: '1475000',
    },
    payment: { payWith: 'checkout', emi: false, paidAt: '2026-11-01T06:00:00.000Z' },
    termsNote: 'Call before delivery.',
    cancellation: null,
    ...over,
  };
}

const fulfilment = (
  over: Partial<PurchaseOrderView['fulfilment']> = {},
): PurchaseOrderView['fulfilment'] => ({
  orderId: `mto_${'O'.repeat(26)}`,
  status: 'paid',
  shipmentId: null,
  dispatchedAt: null,
  deliveredAt: null,
  invoiceId: null,
  invoiceNumber: null,
  creditNoteId: null,
  ...over,
});

describe('the badges', () => {
  it('says the state and whether the supplier acknowledged the revision in force', () => {
    expect(html(<PurchaseOrderStatusBadge status="issued" />)).toContain('Issued');
    expect(html(<PurchaseOrderStatusBadge status="cancelled" />)).toContain('Cancelled');
    expect(html(<AcknowledgmentBadge waiting />)).toContain(
      'Waiting for the supplier to acknowledge',
    );
    expect(html(<AcknowledgmentBadge waiting={false} />)).toContain('Acknowledged by the supplier');
  });
});

describe('the document', () => {
  it('names both parties, the delivery, the goods, the totals, the payment and the terms', () => {
    const out = html(<PurchaseOrderDocument terms={terms()} />);
    expect(out).toContain('Asha Builders');
    expect(out).toContain('29AAECA1234M1Z2');
    expect(out).toContain('Not registered for GST');
    expect(out).toContain('No registered address on record');
    expect(out).toContain('Site address: 7, 2nd Main');
    expect(out).toContain('Delivered by the supplier itself');
    expect(out).toContain('Grey floor tile');
    expect(out).toContain('Each holds 1.44 sqm');
    expect(out).toContain('Sample of the product');
    expect(out).toContain('₹14,750');
    expect(out).not.toContain('Other levies');
    expect(out).not.toContain('no-cost EMI');
    expect(out).toContain('Call before delivery.');
    expect(out).not.toContain('Reason given');
  });

  it('shows a cancellation, levies, an EMI and what was not given', () => {
    const out = html(
      <PurchaseOrderDocument
        terms={terms({
          cancellation: { by: 'seller', reason: 'Out of stock' },
          origin: { locationId: null, deliveryMode: null, interstate: true },
          site: { ...terms().site, address: null },
          wantedBy: null,
          promisedDate: null,
          totals: { ...terms().totals, levyPaise: '1000' },
          payment: { payWith: 'trade_credit', emi: true, paidAt: '2026-11-01T06:00:00.000Z' },
          termsNote: null,
        })}
      />,
    );
    expect(out).toContain('Cancelled by the supplier.');
    expect(out).toContain('Reason given: Out of stock');
    expect(out).not.toContain('Site address');
    expect(out).toContain('No wanted date was given');
    expect(out).not.toContain('Promised at checkout');
    expect(out).toContain('Other levies');
    expect(out).toContain('Paid through a no-cost EMI plan.');
    expect(out).toContain('None were given.');
    const silent = html(
      <PurchaseOrderDocument terms={terms({ cancellation: { by: 'system', reason: null } })} />,
    );
    expect(silent).toContain('Cancelled automatically.');
    expect(silent).not.toContain('Reason given');
  });
});

describe('the revisions', () => {
  it('lists the latest first, marks the one in force, and says each acknowledgment', () => {
    const out = html(
      <PurchaseOrderRevisions
        orgId={ORG}
        order={{
          id: PO,
          revision: 2,
          revisions: [
            {
              revision: 1,
              kind: 'issued',
              changed: [],
              createdBy: null,
              createdAt: '2026-11-01T06:00:00.000Z',
              acknowledgment: { by: null, at: '2026-11-01T07:00:00.000Z', via: 'accept' },
            },
            {
              revision: 2,
              kind: 'amended',
              changed: ['wantedBy', 'termsNote'],
              createdBy: 'usr_1',
              createdAt: '2026-11-02T06:00:00.000Z',
              acknowledgment: null,
            },
          ],
        }}
      />,
    );
    expect(out).toContain('In force');
    expect(out).toContain('The wanted date changed.');
    expect(out).toContain('The terms and instructions changed.');
    expect(out).toContain('Not acknowledged by the supplier.');
    expect(out).toContain('when it accepted the order.');
    expect(out.indexOf('The wanted date changed.')).toBeLessThan(
      out.indexOf('when it accepted the order.'),
    );
  });
});

describe('what it maps to', () => {
  it('names each step not yet reached, and no approval', () => {
    const out = html(
      <PurchaseOrderMapping orgId={ORG} order={{ fulfilment: fulfilment(), approvalId: null }} />,
    );
    expect(out).toContain('Not booked yet');
    expect(out).toContain('Not dispatched yet');
    expect(out).toContain('Not delivered yet');
    expect(out).toContain('Not issued yet');
    expect(out).not.toContain('Issued for the cancelled goods');
    expect(out).not.toContain('Open the approval');
  });

  it('names the shipment, the dates, the invoice, a credit note and the approval', () => {
    const out = html(
      <PurchaseOrderMapping
        orgId={ORG}
        order={{
          fulfilment: fulfilment({
            status: 'delivered',
            shipmentId: 'shp_1',
            dispatchedAt: '2026-11-03T06:00:00.000Z',
            deliveredAt: '2026-11-04T06:00:00.000Z',
            invoiceNumber: 'KS/2026-27/0042',
            creditNoteId: 'cn_1',
          }),
          approvalId: APPROVAL,
        }}
      />,
    );
    expect(out).toContain('Booked with the carrier');
    expect(out).toContain('KS/2026-27/0042');
    expect(out).toContain('Issued for the cancelled goods');
    expect(out).toContain('Open the approval');
    expect(out).toContain(`/account/purchases/approvals/${APPROVAL}`);
  });
});

describe('the forms', () => {
  const order = { id: PO, revision: 2, wantedBy: '2026-11-10', terms: terms() };

  it('offers amending and cancelling as the member may', () => {
    const both = html(
      <PurchaseOrderSteps orgId={ORG} order={order} actions={{ amend: true, cancel: true }} />,
    );
    expect(both).toContain('Amend this purchase order');
    expect(both).toContain('Cancel this purchase order');
    expect(both).toContain('value="2026-11-10"');
    expect(both).toContain(`value="${PO}"`);
    const none = html(
      <PurchaseOrderSteps
        orgId={ORG}
        order={{ ...order, wantedBy: null, terms: terms({ termsNote: null }) }}
        actions={{ amend: true, cancel: false }}
      />,
    );
    expect(none).toContain('Amend this purchase order');
    expect(none).not.toContain('Cancel this purchase order');
    expect(
      html(
        <PurchaseOrderSteps orgId={ORG} order={order} actions={{ amend: false, cancel: false }} />,
      ),
    ).toBe('');
  });
});
