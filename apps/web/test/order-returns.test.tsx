// Returns and credits on the buyer's order page (docs/design/returns.md R1 to R7; plan TD-11): each
// return and credit with its state, who agreed to it, the seller's answer and inspection and a
// refund sent again; what is left to return or credit, line by line; the credit form only while
// something never arrived; and nothing at all for a part without returns or credits.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/account/(signed-in)/orders/returns-actions', () => ({
  creditShortfall: async () => undefined,
}));

const { OrderReturns } = await import('../src/components/account/order-returns');
type View = import('../src/lib/account/returns').OrderReturnsView;
type Return = import('../src/lib/account/returns').ReturnView;
type Line = View['returnable'][number];

const CHECKOUT = `chk_${'C'.repeat(26)}`;
const ORDER = `mto_${'M'.repeat(26)}`;
const LINES = [
  { lineNo: 1, description: 'Grey floor tile' },
  { lineNo: 2, description: 'Tile adhesive' },
];

const line = (over: Partial<Line> = {}): Line => ({
  lineNo: 1,
  ordered: 10,
  atSite: 10,
  missing: 0,
  returned: 0,
  credited: 0,
  claimed: 0,
  refunded: 0,
  returnable: 4,
  creditable: 0,
  ...over,
});

const ret = (over: Partial<Return> = {}): Return => ({
  id: `ret_${'R'.repeat(26)}`,
  kind: 'return',
  status: 'requested',
  reason: 'damaged',
  outcome: 'refund',
  description: 'Two tiles cracked in the box.',
  lines: [{ lineNo: 1, quantity: 2 }],
  refundLines: [],
  refundPaise: '200000',
  contributionPaise: '0',
  authorisedAs: null,
  authorisedAt: null,
  respondBy: null,
  supplierResponse: null,
  supplierRespondedAt: null,
  supplierNote: null,
  opsDecision: null,
  decidedAt: null,
  decisionNote: null,
  inspectBy: null,
  inspection: null,
  inspectedAt: null,
  inspectionNote: null,
  objection: false,
  objectionDecidedAt: null,
  restocked: false,
  refundAttempt: 0,
  refundFailedAt: null,
  refundFailureCode: null,
  hasPickup: true,
  hasReplacement: false,
  hasCreditNote: false,
  receivedAt: null,
  refundRequestedAt: null,
  refundedAt: null,
  replacedAt: null,
  settledAt: null,
  withdrawnAt: null,
  createdAt: '2026-10-16T06:00:00.000Z',
  ...over,
});

const view = (returns: Return[], returnable: Line[] = [line()]): View => ({
  orderId: ORDER,
  returnable,
  returns,
});

const render = (v: View, notice: Parameters<typeof OrderReturns>[0]['notice'] = null) =>
  renderToStaticMarkup(
    <OrderReturns view={v} checkoutId={CHECKOUT} lines={LINES} notice={notice} />,
  );

describe('a part without returns or credits', () => {
  it('shows nothing', () => {
    expect(render(view([]))).toBe('');
  });
});

describe('each return and credit', () => {
  it('names the goods, the state and the refund, and waits for the seller until a time', () => {
    const html = render(view([ret({ respondBy: '2026-10-18T06:00:00.000Z' })]));
    expect(html).toContain('Returns and credits');
    expect(html).toContain('Return of 2 × Grey floor tile');
    expect(html).toContain('Refund ₹2,000');
    expect(html).toContain('Waiting for the seller to agree to the pickup');
  });

  it('names a credit for goods never delivered, and a line it does not know by its number', () => {
    const html = render(
      view([ret({ kind: 'shortfall', lines: [{ lineNo: 9, quantity: 1 }], status: 'refunded' })]),
    );
    expect(html).toContain('Credit for goods not delivered: 1 × 9');
    expect(html).not.toContain('Waiting for the seller');
  });

  it('says who agreed to it', () => {
    const said = (authorisedAs: Return['authorisedAs']) =>
      render(view([ret({ authorisedAs, respondBy: '2026-10-18T06:00:00.000Z' })]));
    expect(said('policy')).toContain('Agreed at once.');
    expect(said('supplier')).toContain('The seller agreed.');
    expect(said('ops')).toContain('Our team agreed.');
    expect(said('silence')).toContain('did not answer in time');
    expect(said('policy')).not.toContain('Waiting for the seller');
  });

  it('quotes the seller’s refusal and our team’s decision, and an objection still open', () => {
    const html = render(
      view([
        ret({
          supplierResponse: 'refuse',
          supplierNote: 'Tiles were fine when sent',
          opsDecision: 'reject',
          decisionNote: 'Photos show no damage',
        }),
        ret({ id: `ret_${'S'.repeat(26)}`, objection: true, status: 'received' }),
      ]),
    );
    expect(html).toContain('The seller refused');
    expect(html).toContain('Tiles were fine when sent');
    expect(html).toContain('Our team decided against it');
    expect(html).toContain('Photos show no damage');
    expect(html).toContain('not what was returned');
  });

  it('adds up the inspection, and says when the refund is sent again or needs our team', () => {
    const inspected = render(
      view([
        ret({
          status: 'received',
          inspectedAt: '2026-10-19T06:00:00.000Z',
          inspection: [
            { lineNo: 1, resaleable: 1, damaged: 1 },
            { lineNo: 2, resaleable: 2, damaged: 0 },
          ],
          refundFailedAt: '2026-10-20T06:00:00.000Z',
          refundAttempt: 2,
          hasCreditNote: true,
        }),
      ]),
    );
    expect(inspected).toContain('3 fit to sell again, 1 damaged');
    expect(inspected).toContain('2 tries so far');
    expect(inspected).toContain('credit note is issued');
    const noInspection = render(
      view([ret({ status: 'received', inspectedAt: '2026-10-19T06:00:00.000Z' })]),
    );
    expect(noInspection).toContain('0 fit to sell again, 0 damaged');
    const team = render(view([ret({ refundFailureCode: 'PAID_OUT', status: 'received' })]));
    expect(team).toContain('Our team will contact you about this refund');
    // A failed refund on a return no longer received is not said again.
    const settled = render(
      view([ret({ refundFailedAt: '2026-10-20T06:00:00.000Z', status: 'refunded' })]),
    );
    expect(settled).not.toContain('being sent again');
  });
});

describe('what is left, and the credit form', () => {
  it('lists each line’s returnable and creditable, with the form only for what never arrived', () => {
    const html = render(
      view([], [line(), line({ lineNo: 2, returnable: 0, creditable: 3, missing: 3, atSite: 7 })]),
    );
    expect(html).toContain('What is left');
    expect(html).toContain('Grey floor tile');
    expect(html).toContain('Ask a credit for goods that never arrived');
    expect(html).toContain('Tile adhesive (up to 3)');
    expect(html).toContain('name="credit_2"');
    expect(html).not.toContain('name="credit_1"');
    expect(html).toContain(`value="${CHECKOUT}"`);
    expect(render(view([ret()]))).not.toContain('Ask for the credit');
  });

  it('says a credit was asked, and why one was refused', () => {
    expect(render(view([ret()]), 'credited')).toContain('Credit asked.');
    expect(render(view([ret()]), 'limit')).toContain('as many returns and credits as it may');
  });
});
