// Document templates for invoices (docs/design/adaptability.md §6.4, R3-30): the shipped
// template printing exactly as the frame Payments printed before (copied below as it was, the oracle), which
// kind each invoice is, the template chosen for it, and a template that cannot print an invoice's
// statutory text falling back to the shipped one. Pure: no database.
import { brand } from '@brand/config';
import { formatInr, Money } from '@platform/kernel';
import {
  INVOICE_SHIPPED,
  invoiceDocumentKind,
  TEMPLATE_STATUTORY_MISSING,
  templateProblems,
  visibleText,
  type TemplateItem,
} from '@platform/templating/documents';
import { describe, expect, it } from 'vitest';
import type { PlatformIssuer } from '../src/db/schema';
import { istTime } from '../src/einvoice/print';
import {
  invoiceKindOf,
  invoiceVariables,
  renderInvoiceDocument,
  type TemplateRef,
} from '../src/invoices/document';
import { invoiceHtml, type Invoice, type InvoiceLine } from '../src/invoices/invoices';
import { levyAmountOf } from '../src/invoices/levies';

// ---- The frame before R3-30, verbatim (src/invoices/invoices.ts and src/einvoice/print.ts), ----
// ---- with TC-01's parties' names in one class (consumer-protection-2026.md CP4) -----------------

const SHIPPED_ISSUER: Pick<PlatformIssuer, 'entityName' | 'address' | 'gstin'> = brand.legal;
const esc = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const inr = (paise: bigint) => esc(formatInr(Money.ofPaise(paise)));
const istDate = (at: Date) => new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const ratePct = (bps: number) => `${bps / 100}%`;

function irnBlock(invoice: Invoice, qr: string | undefined): string {
  if (!invoice.irn || !invoice.irnAckNo || !invoice.irnAckAt) return '';
  const image = qr ? `<img src="${esc(qr)}" alt="Signed QR code" width="150" height="150">` : '';
  const cancelled = invoice.irnCancelledAt
    ? `<br><strong>IRN cancelled</strong> ${istTime(invoice.irnCancelledAt)} IST`
    : '';
  return `<table class="irn"><tr><td>IRN <strong>${esc(invoice.irn)}</strong><br>Ack No ${esc(invoice.irnAckNo)} · Ack Date ${istTime(invoice.irnAckAt)} IST${cancelled}</td><td class="n">${image}</td></tr></table>\n`;
}

/** CP4: each party's name in the same element and class, with its own inline size. */
const PARTY_STYLE = 'font-size:12px !important;font-weight:700 !important';
const party = (name: string) =>
  `<strong class="statutory-party" style="${PARTY_STYLE}">${esc(name)}</strong>`;

function issuerBlock(invoice: Invoice): string {
  const legal = invoice.platformIssuer ?? SHIPPED_ISSUER;
  const ids = invoice.platformIssuer
    ? `<br>PAN ${esc(invoice.platformIssuer.pan)} · CIN ${esc(invoice.platformIssuer.cin)}`
    : '';
  if (!invoice.issuerName) {
    const provider = invoice.providerName
      ? `\n<p>Service provided by ${party(invoice.providerName)}</p>`
      : '';
    return `<p>${party(legal.entityName)}<br>${esc(legal.address)}<br>GSTIN ${esc(legal.gstin)}${ids}</p>${provider}`;
  }
  const address = invoice.issuerAddress ? `<br>${esc(invoice.issuerAddress)}` : '';
  return `<p>${party(invoice.issuerName)}${address}<br>GSTIN ${esc(invoice.issuerGstin)}</p>
<p class="muted">Issued on the supplier’s behalf by ${party(legal.entityName)}, GSTIN ${esc(legal.gstin)}</p>`;
}

function recipientBlock(invoice: Invoice): string {
  const gstin = invoice.recipientGstin ? ` · GSTIN ${esc(invoice.recipientGstin)}` : '';
  if (!invoice.recipientName) return `<p>Billed to ${esc(invoice.recipientRef)}${gstin}</p>`;
  const address = invoice.recipientAddress ? `<br>${esc(invoice.recipientAddress)}` : '';
  return `<p>Billed to <strong>${esc(invoice.recipientName)}</strong>${address}${gstin ? `<br>${gstin.slice(3)}` : ''}</p>`;
}

const levyCell = (l: InvoiceLine) =>
  l.levies
    .map(levyAmountOf)
    .map((levy) => `${esc(levy.label)} ${inr(levy.amountPaise)}`)
    .join('<br>');

function lineTable(lines: readonly InvoiceLine[]): string {
  const discounted = lines.some((l) => l.discountPaise > 0n);
  const discountCell = (l: InvoiceLine) =>
    discounted ? `<td class="n">${inr(l.discountPaise)}</td>` : '';
  const levied = lines.some((l) => l.levyPaise > 0n);
  const leviesCell = (l: InvoiceLine) => (levied ? `<td class="n">${levyCell(l)}</td>` : '');
  const rows = lines
    .map(
      (l) =>
        `<tr><td>${esc(l.description)}</td><td>${esc(l.hsnCode)}</td><td class="n">${esc(l.quantity)} ${esc(l.unit)}</td>${discountCell(l)}<td class="n">${inr(l.taxablePaise)}</td><td class="n">${ratePct(l.gstRateBps)}</td><td class="n">${inr(l.cgstPaise + l.sgstPaise + l.igstPaise)}</td>${leviesCell(l)}</tr>`,
    )
    .join('');
  const discountHead = discounted ? '<th class="n">Discount</th>' : '';
  const levyHead = levied ? '<th class="n">Levies</th>' : '';
  return `<table><thead><tr><th>Item</th><th>HSN</th><th class="n">Quantity</th>${discountHead}<th class="n">Taxable value</th><th class="n">GST rate</th><th class="n">GST</th>${levyHead}</tr></thead><tbody>${rows}</tbody></table>`;
}

function legacyInvoiceHtml(
  invoice: Invoice,
  lines: readonly InvoiceLine[] = [],
  original?: Invoice,
  qr?: string,
): string {
  const issued = istDate(invoice.issuedAt);
  const credit = invoice.kind === 'credit_note';
  const debit = invoice.kind === 'debit_note';
  const title = credit ? 'Credit note' : debit ? 'Debit note' : 'Tax invoice';
  // FG-05: r.46(p) on every document, r.46(q)'s signature block without an IRN.
  const signatory = invoice.issuerName ?? (invoice.platformIssuer ?? SHIPPED_ISSUER).entityName;
  const rule46 = `<p>Whether tax is payable on reverse charge: <strong>No</strong></p>
${
  invoice.irn
    ? ''
    : `<p class="signature">For ${party(signatory)}<br><br>Authorised signatory</p>
`
}`;
  const against =
    (credit || debit) && original
      ? `<p>Against invoice <strong>${esc(original.number)}</strong> dated ${istDate(original.issuedAt)}</p>\n`
      : '';
  const rows: [string, bigint][] = [
    ['CGST', invoice.cgstPaise],
    ['SGST', invoice.sgstPaise],
    ['IGST', invoice.igstPaise],
    ...invoice.levies.map(levyAmountOf).map((l): [string, bigint] => [esc(l.label), l.amountPaise]),
  ];
  const taxRows = rows
    .filter(([, paise]) => paise > 0n)
    .map(([name, paise]) => `<tr><td colspan="2">${name}</td><td class="n">${inr(paise)}</td></tr>`)
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(invoice.number)}</title>
<style>body{font:12px/1.5 system-ui,sans-serif;color:#222}h1{font-size:18px;margin:0 0 4px}
table{width:100%;border-collapse:collapse;margin-top:16px}td,th{border:1px solid #ccc;padding:6px;text-align:left}
.n{text-align:right}.muted{color:#666}</style></head><body>
<h1>${title}</h1>
${issuerBlock(invoice)}
${irnBlock(invoice, qr)}<p>${credit ? 'Credit note' : debit ? 'Debit note' : 'Invoice'} <strong>${esc(invoice.number)}</strong> · Date ${issued} · Place of supply ${esc(invoice.placeOfSupply)}</p>
${against}${recipientBlock(invoice)}
${lines.length > 0 ? lineTable(lines) : ''}
<table><thead><tr><th>Description</th><th>${lines.length > 0 ? 'HSN' : 'SAC'}</th><th class="n">Amount</th></tr></thead><tbody>
<tr><td>${esc(invoice.description)}</td><td>${esc(invoice.sacCode)}</td><td class="n">${inr(invoice.taxablePaise)}</td></tr>
${taxRows}
<tr><th colspan="2">Total</th><th class="n">${inr(invoice.totalPaise)}</th></tr>
</tbody></table>
${rule46}<p class="muted">Ref ${esc(invoice.holdId)}</p>
</body></html>`;
}

// ---- Fixtures ---------------------------------------------------------------------------------

const ISSUED = new Date('2026-10-27T05:00:00Z');

const invoice = (over: Partial<Invoice> = {}): Invoice => ({
  id: 'inv_1',
  number: 'BRC/2627/0001',
  kind: 'commission',
  issuerGstin: '29AAACB1234A1Z5',
  issuerName: null,
  issuerAddress: null,
  issuerRef: null,
  platformIssuer: {
    entityName: 'Brand Platforms Pvt Ltd',
    gstin: '29AAACB1234A1Z5',
    address: '1 MG Road, Bengaluru 560001',
    pan: 'AAACB1234A',
    cin: 'U72900KA2024PTC000001',
  },
  recipientKind: 'vendor',
  recipientRef: 'org_v1',
  recipientGstin: '29ABCDE1234F1Z5',
  recipientName: 'Kumar & Sons <Interiors>',
  recipientAddress: '12 "Park" Lane, Mysuru 570001',
  providerName: null,
  placeOfSupply: '29',
  sacCode: '998599',
  description: 'Commission on milestone "M1"',
  taxablePaise: 100_000n,
  cgstPaise: 9_000n,
  sgstPaise: 9_000n,
  igstPaise: 0n,
  levies: [],
  levyPaise: 0n,
  totalPaise: 118_000n,
  holdId: 'hld_1',
  entryId: null,
  originalInvoiceId: null,
  requestKey: null,
  requestHash: null,
  issuedAt: ISSUED,
  einvoiceStatus: null,
  irn: null,
  irnAckNo: null,
  irnAckAt: null,
  signedQr: null,
  irnCancelledAt: null,
  ...over,
});

const line = (over: Partial<InvoiceLine> = {}): InvoiceLine => ({
  invoiceId: 'inv_2',
  lineNo: 1,
  originalLineNo: null,
  description: 'Tile <600×600>',
  hsnCode: '6907',
  quantity: '10',
  unit: 'BOX',
  taxablePaise: 100_000n,
  discountPaise: 0n,
  gstRateBps: 1800,
  cgstPaise: 9_000n,
  sgstPaise: 9_000n,
  igstPaise: 0n,
  levies: [],
  levyPaise: 0n,
  totalPaise: 118_000n,
  ...over,
});

const supply = invoice({
  id: 'inv_2',
  kind: 'supply',
  number: 'ST/2627/0007',
  issuerGstin: '29ABCDE1234F1Z5',
  issuerName: 'Sharma Tiles & Co',
  issuerAddress: '4 Market St, Bengaluru 560002',
  issuerRef: 'org_s1',
  recipientKind: 'customer',
  recipientRef: 'usr_1',
  recipientGstin: null,
  recipientName: null,
  recipientAddress: null,
  sacCode: '6907',
  description: 'Goods as listed',
  levies: [{ code: 'CESS', label: 'Compensation cess', returnColumn: 'cess', amountPaise: '1200' }],
  levyPaise: 1_200n,
  totalPaise: 119_200n,
});

const QR = 'data:image/png;base64,iVBORw0KGgo=';

const CASES: [string, Invoice, InvoiceLine[], Invoice | undefined, string | undefined][] = [
  ['a commission invoice to a registered vendor', invoice(), [], undefined, undefined],
  [
    'an invoice issued before R2-75 kept the entity',
    invoice({ platformIssuer: null, recipientName: null, recipientAddress: null }),
    [],
    undefined,
    undefined,
  ],
  [
    'an inter-state e-invoice with its IRN and QR code',
    invoice({
      placeOfSupply: '27',
      cgstPaise: 0n,
      sgstPaise: 0n,
      igstPaise: 18_000n,
      einvoiceStatus: 'registered',
      irn: 'f'.repeat(64),
      irnAckNo: '112610270000001',
      irnAckAt: new Date('2026-10-27T05:30:00Z'),
      signedQr: 'eyJ.signed.qr',
    }),
    [],
    undefined,
    QR,
  ],
  [
    'a cancelled e-invoice without its image',
    invoice({
      einvoiceStatus: 'cancelled',
      irn: 'a'.repeat(64),
      irnAckNo: '112610270000002',
      irnAckAt: new Date('2026-10-27T05:30:00Z'),
      signedQr: 'eyJ.signed.qr',
      irnCancelledAt: new Date('2026-10-27T06:00:00Z'),
    }),
    [],
    undefined,
    undefined,
  ],
  [
    'a goods invoice on a seller’s behalf with a discount and a cess',
    supply,
    [
      line({
        discountPaise: 5_000n,
        levies: [
          {
            code: 'CESS',
            label: 'Compensation cess',
            returnColumn: 'cess',
            amountPaise: '1200',
            computation: 'ad_valorem',
            rateBps: 120,
            specificPaise: null,
            uqc: null,
            basePaise: null,
          },
        ],
        levyPaise: 1_200n,
      }),
      line({ lineNo: 2, description: 'Grout', hsnCode: '3214', quantity: '2', unit: 'KGS' }),
    ],
    undefined,
    undefined,
  ],
  [
    'a s.9(5) invoice naming the unregistered vendor who provided the service (CP4)',
    invoice({
      id: 'inv_4',
      kind: 'service_9_5',
      number: 'SV/2627/0001',
      recipientKind: 'customer',
      recipientRef: 'usr_1',
      recipientGstin: null,
      recipientName: null,
      recipientAddress: null,
      providerName: 'Suresh & Sons <Plumbing>',
      sacCode: '995461',
      description: 'Plumbing service',
    }),
    [],
    undefined,
    undefined,
  ],
  [
    'a credit note against its invoice',
    invoice({
      id: 'inv_3',
      kind: 'credit_note',
      number: 'ST/2627/C001',
      issuerName: 'Sharma Tiles & Co',
      issuerAddress: null,
      issuerGstin: '29ABCDE1234F1Z5',
      originalInvoiceId: 'inv_2',
    }),
    [line({ invoiceId: 'inv_3' })],
    supply,
    undefined,
  ],
  [
    'a debit note against its invoice (FG-05)',
    invoice({
      id: 'inv_5',
      kind: 'debit_note',
      number: 'DN/2627/000001',
      issuerName: 'Sharma Tiles & Co',
      issuerAddress: null,
      issuerGstin: '29ABCDE1234F1Z5',
      originalInvoiceId: 'inv_2',
    }),
    [line({ invoiceId: 'inv_5', quantity: '0' })],
    supply,
    undefined,
  ],
];

describe('the shipped invoice template', () => {
  // Today's frame, with FG-05's reverse-charge line and signature block (gst-documents.md §2).
  it.each(CASES)('prints exactly today’s HTML: %s', (_name, inv, lines, original, qr) => {
    expect(invoiceHtml(inv, lines, original, qr)).toBe(legacyInvoiceHtml(inv, lines, original, qr));
  });

  it('passes its own activation check for every invoice kind', () => {
    for (const kind of [
      'invoice.platform',
      'invoice.ads',
      'invoice.subscription',
      'invoice.supply',
      'credit_note',
      'debit_note',
      'toolkit.invoice',
    ]) {
      expect(templateProblems(invoiceDocumentKind(kind)!, INVOICE_SHIPPED)).toEqual([]);
    }
  });
});

describe('the parties’ names at one size (consumer-protection-2026.md CP4)', () => {
  const PARTY = /<strong class="statutory-party" style="([^"]*)">([^<]*)<\/strong>/g;
  const parties = (html: string) => [...html.matchAll(PARTY)].map((m) => m[2]);
  const styles = (html: string) => [...html.matchAll(PARTY)].map((m) => m[1]);

  it('prints the supplier and the platform issuing for it in the same element and class', () => {
    // And the supplier again as its signatory (r.46(q), FG-05), at the same size.
    expect(styles(invoiceHtml(supply, []))).toEqual([PARTY_STYLE, PARTY_STYLE, PARTY_STYLE]);
    expect(parties(invoiceHtml(supply, []))).toEqual([
      'Sharma Tiles &#38; Co',
      'Brand Platforms Pvt Ltd',
      'Sharma Tiles &#38; Co',
    ]);
  });

  it('prints the platform and the service provider of a s.9(5) invoice the same way', () => {
    const service = invoice({ kind: 'service_9_5', providerName: 'Suresh Plumbing Works' });
    expect(parties(invoiceHtml(service))).toEqual([
      'Brand Platforms Pvt Ltd',
      'Suresh Plumbing Works',
      'Brand Platforms Pvt Ltd',
    ]);
    expect(invoiceVariables(service).serviceProvider).toEqual({ name: 'Suresh Plumbing Works' });
    expect(invoiceVariables(invoice()).serviceProvider).toBeNull();
  });

  it('keeps the names’ inline size under a template that resizes their paragraphs', () => {
    const restyled = INVOICE_SHIPPED.replace(
      '</style>',
      '.muted{font-size:6px}p:first-of-type{font-size:28px}</style>',
    );
    expect(templateProblems(invoiceDocumentKind('invoice.supply')!, restyled)).toEqual([]);
    const own: TemplateRef = { kind: 'document_template', key: 'a', itemId: 'cfi_1', revision: 1 };
    const items: TemplateItem<TemplateRef>[] = [
      { key: 'invoice.supply:default:en', html: restyled, ref: own },
    ];
    const doc = renderInvoiceDocument(supply, 'invoice.supply', invoiceVariables(supply), items);
    expect(doc.ref).toEqual(own);
    expect(doc.html).toContain('.muted{font-size:6px}p:first-of-type{font-size:28px}');
    // Inline and `!important`: no stylesheet rule outranks it, and sanitising keeps it.
    expect(styles(doc.html)).toEqual([PARTY_STYLE, PARTY_STYLE, PARTY_STYLE]);
  });

  it('refuses at activation a template whose CSS styles the names', () => {
    for (const css of ['.statutory-party{font-size:9px}', '.muted .statutory-party{color:#999}']) {
      const restyled = INVOICE_SHIPPED.replace('</style>', `${css}</style>`);
      expect(templateProblems(invoiceDocumentKind('invoice.supply')!, restyled)[0]).toMatch(
        /print at one size/,
      );
    }
  });
});

describe('invoiceKindOf', () => {
  it('names each invoice’s document kind', () => {
    expect(invoiceKindOf({ kind: 'commission', requestKey: null }, false)).toBe('invoice.platform');
    expect(invoiceKindOf({ kind: 'service_9_5', requestKey: null }, false)).toBe(
      'invoice.platform',
    );
    expect(invoiceKindOf({ kind: 'platform_fee', requestKey: 'ad:st_1' }, false)).toBe(
      'invoice.ads',
    );
    expect(invoiceKindOf({ kind: 'platform_fee', requestKey: 'rel_1' }, false)).toBe(
      'invoice.platform',
    );
    expect(invoiceKindOf({ kind: 'subscription', requestKey: null }, false)).toBe(
      'invoice.subscription',
    );
    expect(invoiceKindOf({ kind: 'supply', requestKey: null }, false)).toBe('invoice.supply');
    expect(invoiceKindOf({ kind: 'credit_note', requestKey: null }, false)).toBe('credit_note');
    expect(invoiceKindOf({ kind: 'debit_note', requestKey: null }, false)).toBe('debit_note');
    expect(invoiceKindOf({ kind: 'supply', requestKey: 'own:x' }, true)).toBe('toolkit.invoice');
  });
});

const ref = (key: string, revision = 1): TemplateRef => ({
  kind: 'document_template',
  key,
  itemId: `cfi_${revision}`,
  revision,
});

const restyled = INVOICE_SHIPPED.replace('color:#222', 'color:#123456').replace(
  '<p class="muted">Ref {{reference}}</p>',
  '<p class="muted">Thank you for your business. Ref {{reference}}</p>',
);

describe('renderInvoiceDocument', () => {
  const inv = invoice();
  const vars = invoiceVariables(inv);

  it('prints with the template of the issuing registration’s state before the default', () => {
    const items: TemplateItem<TemplateRef>[] = [
      { key: 'invoice.platform:default:en', html: INVOICE_SHIPPED, ref: ref('a') },
      { key: 'invoice.platform:state:29:en', html: restyled, ref: ref('b', 2) },
    ];
    const doc = renderInvoiceDocument(inv, 'invoice.platform', vars, items);
    expect(doc.ref).toEqual(ref('b', 2));
    expect(doc.html).toContain('Thank you for your business.');
    expect(doc.html).toContain('color:#123456');
    expect(doc.fallback).toBeUndefined();
  });

  it('prints the same document again from the same template (A3)', () => {
    const items = [{ key: 'invoice.platform:default:en', html: restyled, ref: ref('a') }];
    const first = renderInvoiceDocument(inv, 'invoice.platform', vars, items);
    const again = renderInvoiceDocument(inv, 'invoice.platform', invoiceVariables(inv), items);
    expect(again).toEqual(first);
  });

  it('prints with the shipped template when none is in force', () => {
    const doc = renderInvoiceDocument(inv, 'invoice.platform', vars, []);
    expect(doc.ref).toBeNull();
    expect(doc.html).toBe(legacyInvoiceHtml(inv));
  });

  it('falls back to the shipped template when one hides the recipient in the head', () => {
    const hidden = INVOICE_SHIPPED.replace('{{> statutory.recipient}}', '').replace(
      '<title>{{number}}</title>',
      '<title>{{number}} {{> statutory.recipient}}</title>',
    );
    const doc = renderInvoiceDocument(inv, 'invoice.platform', vars, [
      { key: 'invoice.platform:default:en', html: hidden, ref: ref('a') },
    ]);
    expect(doc.ref).toBeNull();
    expect(doc.fallback?.code).toBe(TEMPLATE_STATUTORY_MISSING);
    expect(visibleText(doc.html)).toContain('GSTIN 29ABCDE1234F1Z5');
  });
});
