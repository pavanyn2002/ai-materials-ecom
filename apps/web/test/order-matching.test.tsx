// A business's order matched with its invoices and receipts (docs/design/invoice-matching.md §6;
// plan TD-15; FS-02): the state and its remedy, the purchase order's number, each line's
// ordered, received (with what is held or returned) and invoiced, every invoice and credit note
// with its file, each finding and whether it holds the payout or was accepted, the form that
// accepts one for an approver, and, for one who receives the goods, the steps and the form that
// record a supplier's document.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/account/(signed-in)/purchases/matching/actions', () => ({
  overrideMatchFinding: async () => undefined,
}));
vi.mock('../src/app/account/(signed-in)/purchases/documents/actions', () => ({
  readSupplierDocument: async () => ({}),
  recordSupplierDocument: async () => undefined,
  confirmSupplierDocument: async () => undefined,
  withdrawSupplierDocument: async () => undefined,
}));

const { OrderMatching } = await import('../src/components/account/order-matching');
type View = import('../src/lib/account/matching').OrderMatchView;
type Finding = View['findings'][number];
type Doc = View['documents'][number];

const ORG = `org_${'O'.repeat(26)}`;
const ORDER = `mto_${'M'.repeat(26)}`;

const doc = (over: Partial<Doc> = {}): Doc => ({
  id: `sdc_${'D'.repeat(26)}`,
  kind: 'invoice',
  status: 'confirmed',
  recordedSide: 'buyer',
  orderId: ORDER,
  againstId: null,
  number: 'INV-77',
  issuedOn: '2026-10-15',
  validUntil: null,
  supplierGstin: null,
  supplierName: 'Kaveri Supplies',
  lines: [],
  freightPaise: null,
  freightGstPaise: null,
  roundOffPaise: '0',
  totalPaise: '1416000',
  fileId: 'med_1',
  fileUrl: 'https://media.example/inv.pdf',
  reconciled: 'reconciled',
  ai: { model: 'm', promptVersion: '1', fieldsKept: [] },
  evidence: null,
  recordedAt: '2026-10-15T06:00:00.000Z',
  confirmedAt: '2026-10-15T07:00:00.000Z',
  withdrawnAt: null,
  withdrawReason: null,
  version: 1,
  ...over,
});

const finding = (over: Partial<Finding> = {}): Finding => ({
  key: 'f1',
  code: 'price',
  set: null,
  lineNo: 1,
  documentId: null,
  unit: 'paise',
  expected: '100000',
  actual: '110000',
  difference: '10000',
  tolerance: '500',
  otherOrderIds: [],
  fingerprint: 'fp1',
  firstSeen: '2026-10-16T06:00:00.000Z',
  blocks: true,
  overridden: null,
  ...over,
});

const view = (over: Partial<View> = {}): View => ({
  orderId: ORDER,
  purchaseOrder: { id: 'pur_1', number: 'PO-12', revision: 2 },
  status: 'exceptions',
  remedy: 'hold_payout',
  holdsPayout: true,
  released: false,
  checkedAt: '2026-10-16T06:00:00.000Z',
  lines: [
    {
      lineNo: 1,
      description: 'Grey floor tile',
      unit: 'BOX',
      ordered: 10,
      unitPricePaise: '100000',
      accepted: 8,
      held: 1,
      returned: 1,
      received: 10,
      issued: 10,
      supplier: 10,
    },
    {
      lineNo: 2,
      description: 'Tile adhesive',
      unit: 'BAG',
      ordered: 5,
      unitPricePaise: '40000',
      accepted: 0,
      held: 0,
      returned: 0,
      received: 0,
      issued: null,
      supplier: null,
    },
  ],
  issued: [],
  documents: [],
  findings: [],
  overrides: [],
  mayOverride: false,
  ...over,
});

const render = (v: View, record: { attempt: string } | null = null) =>
  renderToStaticMarkup(<OrderMatching view={v} orgId={ORG} record={record} />);

describe('the match', () => {
  it('says the state, the remedy, the purchase order and when it was checked', () => {
    const html = render(view());
    expect(html).toContain('The invoices disagree');
    expect(html).toContain('payout is held');
    expect(html).toContain('Purchase order PO-12, revision 2');
    expect(html).toContain('Checked');
  });

  it('says nothing of a remedy or purchase order without one, and when not yet checked', () => {
    const html = render(
      view({
        status: 'matched',
        remedy: 'none',
        purchaseOrder: { id: 'pur_1', number: null, revision: 1 },
        checkedAt: null,
      }),
    );
    expect(html).toContain('The invoices agree');
    expect(html).not.toContain('payout is held');
    expect(html).not.toContain('Purchase order PO-12');
    const refund = render(view({ remedy: 'refund_investigation', purchaseOrder: null }));
    expect(refund).toContain('looking into a refund');
  });

  it('lists each line with what is held and returned, and none yet where nothing was invoiced', () => {
    const html = render(view());
    expect(html).toContain('1 held for inspection');
    expect(html).toContain('1 returned');
    expect(html).toContain('None yet');
  });
});

describe('the invoices and credit notes', () => {
  it('lists the platform’s and the supplier’s documents with their state and file', () => {
    const html = render(
      view({
        issued: [
          {
            id: 'inv_1',
            number: 'SP/1',
            kind: 'supply',
            totalPaise: '1416000',
            issuedAt: '2026-10-15T06:00:00.000Z',
            documentMediaId: null,
          },
          {
            id: 'inv_2',
            number: 'CN/1',
            kind: 'credit',
            totalPaise: '100000',
            issuedAt: '2026-10-16T06:00:00.000Z',
            documentMediaId: null,
          },
        ],
        documents: [
          doc(),
          doc({
            id: `sdc_${'E'.repeat(26)}`,
            kind: 'credit_note',
            status: 'draft',
            recordedSide: 'supplier',
            reconciled: null,
            ai: null,
            fileUrl: null,
          }),
          doc({ id: `sdc_${'F'.repeat(26)}`, status: 'withdrawn' }),
        ],
      }),
    );
    expect(html).toContain('Tax invoice SP/1');
    expect(html).toContain('Credit note CN/1');
    expect(html).toContain('Supplier’s invoice INV-77');
    expect(html).toContain('Supplier’s credit note');
    expect(html).toContain('a draft, not counted yet');
    expect(html).toContain('withdrawn');
    expect(html).toContain('recorded by your business');
    expect(html).toContain('recorded by the supplier');
    expect(html).toContain('the same as the platform’s invoice');
    expect(html).toContain('read by AI');
    expect(html).toContain('Open the document');
    expect(html).not.toContain('name="attempt"');
  });

  it('leaves the panel out without any', () => {
    expect(render(view())).not.toContain('Invoices and credit notes');
  });

  it('gives one who receives the goods each document’s steps and the form to record one', () => {
    const html = render(view({ documents: [doc(), doc({ id: 'sdc_2', kind: 'quotation' })] }), {
      attempt: '00000000-0000-4000-8000-000000000001',
    });
    expect(html).toContain('INV-77');
    expect(html).toContain('Withdraw INV-77');
    expect(html).toContain('Record the supplier’s invoice or credit note');
  });
});

describe('what does not match', () => {
  it('says there is nothing to put right', () => {
    expect(render(view())).toContain('Nothing to put right.');
  });

  it('words each finding, whether it holds the payout, and offers an approver to accept it', () => {
    const html = render(
      view({
        mayOverride: true,
        findings: [
          finding(),
          finding({
            key: 'f2',
            code: 'qty_over_ordered',
            set: 'supplier',
            unit: 'units',
            blocks: false,
          }),
          finding({
            key: 'f3',
            code: 'duplicate_invoice',
            set: 'issued',
            unit: 'text',
            actual: 'INV-77',
          }),
          finding({
            key: 'f4',
            code: 'tax',
            overridden: { side: 'ops', at: '2026-10-17T06:00:00.000Z' },
          }),
          finding({
            key: 'f5',
            code: 'freight',
            overridden: { side: 'buyer', at: '2026-10-17T06:00:00.000Z' },
          }),
        ],
        overrides: [
          {
            id: 'mov_1',
            findingKey: 'f4',
            code: 'tax',
            side: 'ops',
            decidedAt: '2026-10-17T06:00:00.000Z',
            reason: 'Rate change agreed',
          },
          {
            id: 'mov_2',
            findingKey: 'f5',
            code: 'freight',
            side: 'buyer',
            decidedAt: '2026-10-17T06:00:00.000Z',
            reason: null,
          },
        ],
      }),
    );
    expect(html).toContain('Line 1 is billed at ₹1,100');
    expect(html).toContain('Holds the supplier’s payout.');
    expect(html).toContain('For information.');
    expect(html).toContain('The supplier’s own invoices bill');
    expect(html).toContain('INV-77 is also on another');
    expect(html).toContain('Accepted by the platform’s team.');
    expect(html).toContain('Accepted by your business.');
    expect(html).toContain('name="findingKey" value="f1"');
    expect(html).not.toContain('name="findingKey" value="f4"');
    expect(html).toContain('Accepted as they stand');
    expect(html).toContain('Rate change agreed');
    expect(html).toContain('Your business');
  });

  it('offers no form to one who may not accept', () => {
    expect(render(view({ findings: [finding()] }))).not.toContain('name="findingKey"');
  });
});
