// The buyer's procurement screens as they render (procurement-screens.md, FS-02): a recorded
// document's steps by its state and side, the capture form before a file is chosen, a receipt's
// correction filled in as recorded (in India's time), and an agreement's next version starting
// from the latest version's terms; and the pure pieces behind them.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/account/(signed-in)/purchases/documents/actions', () => ({
  readSupplierDocument: async () => ({}),
  recordSupplierDocument: async () => undefined,
  confirmSupplierDocument: async () => undefined,
  withdrawSupplierDocument: async () => undefined,
}));
vi.mock('../src/app/account/(signed-in)/orders/receiving-actions', () => ({
  recordReceipt: async () => undefined,
  correctReceipt: async () => undefined,
  inspectReceipt: async () => undefined,
}));

const { SupplierDocumentSteps } = await import('../src/components/account/supplier-document-steps');
const { SupplierDocumentForm } = await import('../src/components/account/supplier-document-form');
const { OrderReceiving } = await import('../src/components/account/order-receiving');
const { AgreementTermsFields } = await import('../src/components/account/agreement-terms-fields');
const receiving = await import('../src/lib/account/receiving');
const agreements = await import('../src/lib/account/rate-agreements');
const { businessAddressesHref, mayManageAddresses } =
  await import('../src/lib/account/business-addresses');

const ULID = '01M4T000000000000000000001';
const ORG = `org_${ULID}`;
const ORDER = `mto_${ULID}`;
const SDC = `sdc_${ULID}`;

describe('a recorded document’s steps', () => {
  const doc = {
    id: SDC,
    number: 'INV-42',
    status: 'draft' as const,
    version: 3,
    recordedSide: 'buyer' as const,
  };

  it('offers a draft the business recorded its confirmation and withdrawal, on its version', () => {
    const html = renderToStaticMarkup(
      <SupplierDocumentSteps doc={doc} orgId={ORG} orderId={ORDER} />,
    );
    expect(html).toContain('I checked every figure against the document');
    expect(html).toContain('aria-label="Confirm INV-42"');
    expect(html).toContain('Withdraw INV-42');
    expect(html).toContain('name="version" value="3"');
    expect(html).toContain(`name="orderId" value="${ORDER}"`);
  });

  it('offers a confirmed one only its withdrawal, and the supplier’s or a withdrawn one nothing', () => {
    const confirmed = renderToStaticMarkup(
      <SupplierDocumentSteps doc={{ ...doc, status: 'confirmed' }} orgId={ORG} />,
    );
    expect(confirmed).not.toContain('Confirm INV-42');
    expect(confirmed).toContain('Withdraw INV-42');
    expect(confirmed).not.toContain('name="orderId"');
    expect(
      renderToStaticMarkup(
        <SupplierDocumentSteps doc={{ ...doc, recordedSide: 'supplier' }} orgId={ORG} />,
      ),
    ).toBe('');
    expect(
      renderToStaticMarkup(
        <SupplierDocumentSteps doc={{ ...doc, status: 'withdrawn' }} orgId={ORG} />,
      ),
    ).toBe('');
  });
});

describe('the capture form', () => {
  it('asks for the file first, with the kinds an order’s document may be', () => {
    const html = renderToStaticMarkup(
      <SupplierDocumentForm
        orgId={ORG}
        orderId={ORDER}
        lines={[{ lineNo: 1, description: 'Tile', ordered: 40, unit: 'BOX' }]}
        attempt="6f1c2f0e-4b7a-4d55-9a51-0c6d5e2b9a10"
      />,
    );
    expect(html).toContain('The document (PDF or photo, up to 10 MB)');
    expect(html).toContain('accept="application/pdf,image/jpeg,image/png,image/webp"');
    expect(html).toContain('Tax invoice');
    // No confirmed invoice yet: a credit note has nothing to credit.
    expect(html).toMatch(/<option value="credit_note" disabled="">/);
    // Nothing to save until the file is uploaded.
    expect(html).not.toContain('name="number"');
  });

  it('asks a quotation for no kind', () => {
    const html = renderToStaticMarkup(
      <SupplierDocumentForm orgId={ORG} attempt="6f1c2f0e-4b7a-4d55-9a51-0c6d5e2b9a10" />,
    );
    expect(html).not.toContain('Tax invoice');
  });
});

describe('a receipt’s correction (R4)', () => {
  const receipt = {
    id: `grn_${ULID}`,
    rootId: `grn_${ULID}`,
    version: 1,
    current: true,
    dispatchId: null,
    receivedAt: '2026-11-20T09:00:00.000Z',
    lines: [
      {
        lineNo: 1,
        shipped: 40,
        counted: 40,
        accepted: 38,
        damaged: 2,
        rejected: 0,
        held: 0,
        short: 0,
        excess: 0,
        batch: 'SH-21',
        shade: null,
        calibre: null,
        certificate: null,
        measurement: null,
      },
    ],
    inspections: [],
  };

  it('starts from the receipt as recorded, at its time in India', () => {
    expect(receiving.correctionDefaults(receipt as never)).toEqual({
      receivedAt: '2026-11-20T14:30',
      lines: [
        {
          lineNo: 1,
          counted: 40,
          damaged: 2,
          rejected: 0,
          held: 0,
          batch: 'SH-21',
          gross: '',
          tare: '',
          ticket: '',
        },
      ],
    });
  });

  it('shows the correction on a current receipt to one who receives, not to others', () => {
    const view = {
      orderId: ORDER,
      inParts: false,
      moneyHeld: false,
      lines: [
        {
          lineNo: 1,
          description: 'Vitrified tile',
          ordered: 40,
          dispatched: 40,
          accepted: 38,
          held: 0,
          short: 0,
          damaged: 2,
          rejected: 0,
          open: 0,
          notShipped: 0,
          spec: { state: 'none' },
        },
      ],
      parts: [],
      receipts: [receipt],
    };
    const shown = (canReceive: boolean) =>
      renderToStaticMarkup(
        <OrderReceiving
          view={view as never}
          place={{ orgId: ORG }}
          canReceive={canReceive}
          canInspect={false}
          notice={null}
        />,
      );
    const html = shown(true);
    expect(html).toContain('Correct this receipt');
    expect(html).toContain('value="2026-11-20T14:30"');
    expect(html).toContain('name="line-1-damaged" value="2"');
    expect(html).toContain('name="line-1-batch" value="SH-21"');
    expect(html).toContain('Why it is corrected');
    expect(shown(false)).not.toContain('Correct this receipt');
  });

  it('reads core-api’s refusals of a correction as the page’s notices', () => {
    expect(receiving.noticeOfCode('RECEIPT_SUPERSEDED')).toBe('superseded');
    expect(receiving.noticeOfCode('RECEIPT_VERSIONS')).toBe('versions');
    expect(receiving.noticeOfCode('HELD_DECIDED')).toBe('heldDecided');
    expect(receiving.noticeOfCode('REASON_INVALID')).toBe('reason');
    expect(receiving.noticeOfCode('RECEIPT_INVALID')).toBe('invalid');
    expect(receiving.receivingNotice('corrected')).toBe('corrected');
    expect(receiving.correctionReason({ get: () => '  Two cracked  ' })).toBe('Two cracked');
    expect(receiving.correctionReason({ get: () => 'no' })).toBeNull();
  });
});

describe('an agreement’s next version (A3)', () => {
  const offer = (n: number) => ({
    lineNo: n,
    kind: 'offer' as const,
    offerId: `cpi_${ULID.slice(0, -2)}${String(n).padStart(2, '0')}`,
    unitPricePaise: '4850',
    minQuantity: 10,
    maxQuantity: n === 1 ? 500 : null,
  });
  const terms = {
    validFrom: '2026-11-01',
    validUntil: '2027-03-31',
    contextIds: null,
    lines: [
      offer(1),
      {
        lineNo: 2,
        kind: 'category' as const,
        categoryId: 'cat_1',
        discountBps: 500,
        minQuantity: 1,
      },
    ],
    valueCeilingPaise: '10000000',
    minOrderPaise: null,
    paymentTerms: '30 days',
    note: null,
    sourceBidId: null,
  };

  it('fills the form with the latest version’s offer lines, days and money', () => {
    const defaults = agreements.termsDefaults(terms);
    expect(defaults).toEqual({
      validFrom: '2026-11-01',
      validUntil: '2027-03-31',
      rows: [{ offerId: offer(1).offerId, price: '48.50', min: '10', max: '500' }],
      valueCeiling: '100000',
      minOrder: '',
      paymentTerms: '30 days',
    });
    const html = renderToStaticMarkup(<AgreementTermsFields defaults={defaults} rows={10} />);
    expect(html).toContain(`name="offer_1" value="${offer(1).offerId}"`);
    expect(html).toMatch(/name="price_1"[^>]* value="48.50"/);
    expect(html).toContain('name="offer_10"');
    expect(html).toContain('30 days</textarea>');
  });

  it('shows every offer line of a long version, and reads that many rows back', () => {
    const long = { ...terms, lines: Array.from({ length: 12 }, (_, i) => offer(i + 1)) };
    const defaults = agreements.termsDefaults(long);
    expect(agreements.versionRows(defaults)).toBe(12);
    expect(agreements.versionRows(agreements.termsDefaults(terms))).toBe(10);
    const f = new FormData();
    f.set('validFrom', '2026-12-01');
    f.set('validUntil', '2027-03-31');
    for (let n = 1; n <= 12; n += 1) {
      f.set(`offer_${n}`, offer(n).offerId);
      f.set(`price_${n}`, '48.50');
    }
    const ten = agreements.parseTerms(f);
    const twelve = agreements.parseTerms(f, 12);
    expect(ten.ok && ten.value.lines.length).toBe(10);
    expect(twelve.ok && twelve.value.lines.length).toBe(12);
  });

  it('carries the latest version’s sites, category lines and source quote', () => {
    const parsed = agreements.parseTerms(
      (() => {
        const f = new FormData();
        f.set('validFrom', '2026-12-01');
        f.set('validUntil', '2027-03-31');
        f.set('offer_1', offer(1).offerId);
        f.set('price_1', '50');
        return f;
      })(),
    );
    if (!parsed.ok) throw new Error('the form should read');
    const next = agreements.nextVersionTerms(parsed.value, {
      ...terms,
      contextIds: ['pcx_1'],
      note: 'Diwali',
      sourceBidId: 'rfb_1',
    });
    expect(next.contextIds).toEqual(['pcx_1']);
    expect(next.note).toBe('Diwali');
    expect(next.sourceBidId).toBe('rfb_1');
    expect(next.lines.map((l) => [l.lineNo, l.kind])).toEqual([
      [1, 'offer'],
      [2, 'category'],
    ]);
  });
});

describe('a business’s addresses', () => {
  it('lets the owner alone change them, and links to the business’s page', () => {
    expect(mayManageAddresses('owner')).toBe(true);
    expect(mayManageAddresses('purchaser')).toBe(false);
    expect(mayManageAddresses('receiver')).toBe(false);
    expect(businessAddressesHref(ORG)).toBe(`/account/purchases/addresses?for=${ORG}`);
  });
});
