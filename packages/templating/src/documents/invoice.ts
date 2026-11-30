// GST tax invoices, credit notes and debit notes as document kinds (docs/design/adaptability.md
// §6.4; Rules 46 and 53; invoices-and-tax.md; gst-documents.md): one variable set (v1) and one
// shipped template, today's frame in Payments' `invoiceHtml`, shared by every invoice kind.
// Everything Rule 46 asks for is a locked block the code renders (supplier, IRN and QR code, number
// and date with the place of supply, the original invoice of a credit or debit note, recipient,
// lines, totals, whether tax is payable on reverse charge and, without an IRN, the signature
// block, FG-05); a template arranges them,
// styles them and adds its own words around them. Payments builds the variables (it owns the
// invoice); core-api checks templates against them. Pure.
import { STATUTORY_PARTY_CLASS, STATUTORY_PARTY_STYLE } from './css';
import { escapeNumeric as e, type DocumentKind } from './kind';
import type { CodePartial, Scope } from './language';

export interface InvoiceLineVariables {
  description: string;
  hsn: string;
  quantity: string;
  unit: string;
  /** Formatted amounts (`₹1,180.00`) and the GST rate (`18%`). */
  discount: string;
  taxable: string;
  gstRate: string;
  gst: string;
  levies: { label: string; amount: string }[];
}

/**
 * An invoice's, credit note's or debit note's variables (v1). Amounts formatted, days as IST
 * `YYYY-MM-DD`.
 */
export interface InvoiceVariables {
  number: string;
  credit: boolean;
  /** A debit note (s.34(3); s.2(38): it includes a supplementary invoice), FG-05. */
  debit: boolean;
  issuedOn: string;
  /** Two-digit GST state code. */
  placeOfSupply: string;
  /** The hold or order the invoice belongs to. */
  reference: string;
  description: string;
  /** The SAC, or the HSN of a goods invoice. */
  sac: string;
  taxable: string;
  total: string;
  /** The supplier: {Brand}'s entity, or the registered supplier it issues for. */
  supplier: {
    name: string;
    address: string | null;
    gstin: string;
    /** {Brand}'s PAN and CIN, on invoices {Brand} issues that kept its entity (R2-75). */
    pan: string | null;
    cin: string | null;
  };
  /** {Brand}, when it issues on the supplier's behalf. */
  issuedBy: { name: string; gstin: string } | null;
  /**
   * The unregistered vendor who provided the service on {Brand}'s s.9(5) invoice
   * (consumer-protection-2026.md CP4); null on every other invoice.
   */
  serviceProvider: { name: string } | null;
  recipient: {
    name: string | null;
    /** A consumer's reference when it has no name on the invoice. */
    reference: string;
    address: string | null;
    gstin: string | null;
  };
  /** A credit or debit note's invoice. */
  original: { number: string; issuedOn: string } | null;
  /** r.46(p): whether the recipient pays the tax under reverse charge (FG-05). */
  reverseCharge: boolean;
  /**
   * r.46(q): who signs, printed "For … Authorised signatory"; null on a document with an IRN,
   * which the IRP's signature authenticates (FG-05).
   */
  signature: { name: string } | null;
  /** E-invoicing (§4.4): the IRN, the IRP's acknowledgement and its signed QR code as an image. */
  irn: {
    number: string;
    ackNo: string;
    /** IST `YYYY-MM-DD HH:MM`. */
    ackAt: string;
    cancelledAt: string | null;
    /** A `data:` URL. */
    qr: string | null;
  } | null;
  hasLines: boolean;
  discounted: boolean;
  levied: boolean;
  lines: InvoiceLineVariables[];
  /** Each tax besides the taxable value with an amount: CGST, SGST, IGST, then each levy. */
  taxes: { name: string; amount: string }[];
}

const of = (context: Readonly<Record<string, unknown>>) => context as unknown as InvoiceVariables;

const locked = (render: (v: InvoiceVariables) => string): CodePartial => ({
  locked: true,
  render: (context) => render(of(context)),
});

/**
 * A party's name: the supplier's, the service provider's and {Brand}'s each in the same element,
 * class and inline style, which no template CSS overrides, so they print at one size (CP4).
 */
const party = (name: string) =>
  `<strong class="${STATUTORY_PARTY_CLASS}" style="${STATUTORY_PARTY_STYLE}">${e(name)}</strong>`;

/**
 * Rule 46(a): the supplier, and {Brand} where it issues on the supplier's behalf; on {Brand}'s
 * s.9(5) invoice, the unregistered vendor who provided the service (CP4).
 */
const supplier = locked(({ supplier: s, issuedBy, serviceProvider }) => {
  if (!issuedBy) {
    const ids = s.pan !== null ? `<br>PAN ${e(s.pan)} · CIN ${e(s.cin ?? '')}` : '';
    const provider = serviceProvider
      ? `\n<p>Service provided by ${party(serviceProvider.name)}</p>`
      : '';
    return `<p>${party(s.name)}<br>${e(s.address ?? '')}<br>GSTIN ${e(s.gstin)}${ids}</p>${provider}`;
  }
  const address = s.address ? `<br>${e(s.address)}` : '';
  return `<p>${party(s.name)}${address}<br>GSTIN ${e(s.gstin)}</p>
<p class="muted">Issued on the supplier’s behalf by ${party(issuedBy.name)}, GSTIN ${e(issuedBy.gstin)}</p>`;
});

/**
 * The printed side of the signed QR code in CSS pixels: 40 mm at 96 per inch, so its some 120
 * modules of four whole pixels each scan off paper (R3-18 review).
 */
export const QR_PRINT_PX = 150;

/** §4.4: the IRN, acknowledgement and signed QR code; nothing on an invoice without an IRN. */
const irnQr = locked(({ irn }) => {
  if (!irn) return '';
  const image = irn.qr
    ? `<img src="${e(irn.qr)}" alt="Signed QR code" width="${QR_PRINT_PX}" height="${QR_PRINT_PX}">`
    : '';
  const cancelled = irn.cancelledAt
    ? `<br><strong>IRN cancelled</strong> ${e(irn.cancelledAt)} IST`
    : '';
  return `<table class="irn"><tr><td>IRN <strong>${e(irn.number)}</strong><br>Ack No ${e(irn.ackNo)} · Ack Date ${e(irn.ackAt)} IST${cancelled}</td><td class="n">${image}</td></tr></table>\n`;
});

/** Rule 46(b), (c), (n): number, date and place of supply. */
const numberDate = locked(
  (v) =>
    `<p>${v.credit ? 'Credit note' : v.debit ? 'Debit note' : 'Invoice'} <strong>${e(v.number)}</strong> · Date ${e(v.issuedOn)} · Place of supply ${e(v.placeOfSupply)}</p>`,
);

/** Rule 53: a credit or debit note names its invoice. */
const originalInvoice = locked(({ original }) =>
  original
    ? `<p>Against invoice <strong>${e(original.number)}</strong> dated ${e(original.issuedOn)}</p>\n`
    : '',
);

/** Rule 46(p): whether tax is payable on reverse charge, on every document (FG-05). */
const reverseCharge = locked(
  ({ reverseCharge: yes }) =>
    `<p>Whether tax is payable on reverse charge: <strong>${yes ? 'Yes' : 'No'}</strong></p>
`,
);

/**
 * Rule 46(q): the supplier's (or its authorised representative's) signature block on a document
 * without an IRN; nothing on one with an IRN (FG-05).
 */
const signature = locked(({ signature: s }) =>
  s
    ? `<p class="signature">For ${party(s.name)}<br><br>Authorised signatory</p>
`
    : '',
);

/** Rule 46(d), (e): a business buyer by name, address and GSTIN; a consumer by its reference. */
const recipient = locked(({ recipient: r }) => {
  const gstin = r.gstin ? ` · GSTIN ${e(r.gstin)}` : '';
  if (!r.name) return `<p>Billed to ${e(r.reference)}${gstin}</p>`;
  const address = r.address ? `<br>${e(r.address)}` : '';
  return `<p>Billed to <strong>${e(r.name)}</strong>${address}${gstin ? `<br>${gstin.slice(3)}` : ''}</p>`;
});

/** Rule 46(g)–(j): goods lines with HSN, quantity and unit, value, rate, tax and levies. */
const lines = locked(({ hasLines, discounted, levied, lines: rows }) => {
  if (!hasLines) return '';
  const body = rows
    .map((l) => {
      const discount = discounted ? `<td class="n">${e(l.discount)}</td>` : '';
      const levies = levied
        ? `<td class="n">${l.levies.map((x) => `${e(x.label)} ${e(x.amount)}`).join('<br>')}</td>`
        : '';
      return `<tr><td>${e(l.description)}</td><td>${e(l.hsn)}</td><td class="n">${e(l.quantity)} ${e(l.unit)}</td>${discount}<td class="n">${e(l.taxable)}</td><td class="n">${e(l.gstRate)}</td><td class="n">${e(l.gst)}</td>${levies}</tr>`;
    })
    .join('');
  const discountHead = discounted ? '<th class="n">Discount</th>' : '';
  const levyHead = levied ? '<th class="n">Levies</th>' : '';
  return `<table><thead><tr><th>Item</th><th>HSN</th><th class="n">Quantity</th>${discountHead}<th class="n">Taxable value</th><th class="n">GST rate</th><th class="n">GST</th>${levyHead}</tr></thead><tbody>${body}</tbody></table>`;
});

/** Rule 46(i)–(k): the taxable value, each tax and levy, and the total. */
const totals = locked((v) => {
  const taxRows = v.taxes
    .map((t) => `<tr><td colspan="2">${e(t.name)}</td><td class="n">${e(t.amount)}</td></tr>`)
    .join('');
  return `<table><thead><tr><th>Description</th><th>${v.hasLines ? 'HSN' : 'SAC'}</th><th class="n">Amount</th></tr></thead><tbody>
<tr><td>${e(v.description)}</td><td>${e(v.sac)}</td><td class="n">${e(v.taxable)}</td></tr>
${taxRows}
<tr><th colspan="2">Total</th><th class="n">${e(v.total)}</th></tr>
</tbody></table>`;
});

export const INVOICE_VARIABLES: Scope = {
  scalars: [
    'number',
    'issuedOn',
    'placeOfSupply',
    'reference',
    'description',
    'sac',
    'taxable',
    'total',
    'supplier.name',
    'supplier.address',
    'supplier.gstin',
    'supplier.pan',
    'supplier.cin',
    'issuedBy.name',
    'issuedBy.gstin',
    'serviceProvider.name',
    'recipient.name',
    'recipient.reference',
    'recipient.address',
    'recipient.gstin',
    'original.number',
    'original.issuedOn',
    'irn.number',
    'irn.ackNo',
    'irn.ackAt',
    'signature.name',
  ],
  blocks: [
    'credit',
    'debit',
    'reverseCharge',
    'signature',
    'hasLines',
    'discounted',
    'levied',
    'issuedBy',
    'serviceProvider',
    'original',
    'irn',
    'supplier.pan',
    'recipient.name',
    'recipient.address',
    'recipient.gstin',
  ],
  lists: {
    lines: {
      scalars: ['description', 'hsn', 'quantity', 'unit', 'discount', 'taxable', 'gstRate', 'gst'],
      lists: { levies: { scalars: ['label', 'amount'] } },
    },
    taxes: { scalars: ['name', 'amount'] },
  },
  partials: {
    'statutory.supplier': supplier,
    'statutory.irn_qr': irnQr,
    'statutory.number_date': numberDate,
    'statutory.original_invoice': originalInvoice,
    'statutory.recipient': recipient,
    'statutory.lines': lines,
    'statutory.totals': totals,
    'statutory.reverse_charge': reverseCharge,
    'statutory.signature': signature,
  },
};

/**
 * Today's frame (Payments' `invoiceHtml` before R3-30), as a template. The parties' names carry
 * their own inline style (CP4), so the stylesheet is as it was.
 */
export const INVOICE_SHIPPED = `<!doctype html><html><head><meta charset="utf-8"><title>{{number}}</title>
<style>body{font:12px/1.5 system-ui,sans-serif;color:#222}h1{font-size:18px;margin:0 0 4px}
table{width:100%;border-collapse:collapse;margin-top:16px}td,th{border:1px solid #ccc;padding:6px;text-align:left}
.n{text-align:right}.muted{color:#666}</style></head><body>
<h1>{{#if credit}}Credit note{{else}}{{#if debit}}Debit note{{else}}Tax invoice{{/if}}{{/if}}</h1>
{{> statutory.supplier}}
{{> statutory.irn_qr}}{{> statutory.number_date}}
{{> statutory.original_invoice}}{{> statutory.recipient}}
{{> statutory.lines}}
{{> statutory.totals}}
{{> statutory.reverse_charge}}{{> statutory.signature}}<p class="muted">Ref {{reference}}</p>
</body></html>`;

/** A one-pixel PNG: the samples' QR code. */
const SAMPLE_QR =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/**
 * The activation check's documents: a credit note issued on a supplier's behalf with every block
 * filled (lines, discount, levy, IRN, its invoice), {Brand}'s own service invoice to a
 * registered business with none of them, its s.9(5) invoice naming the service's provider, and a
 * seller's debit note (FG-05). The signature block is printed on every one without an IRN.
 */
export const INVOICE_SAMPLES: readonly InvoiceVariables[] = [
  {
    number: 'SAMPLE/2627/0001',
    credit: true,
    debit: false,
    issuedOn: '2026-10-27',
    placeOfSupply: '29',
    reference: 'hld_SAMPLE',
    description: 'Sample goods returned',
    sac: '6907',
    taxable: '₹1,000.00',
    total: '₹1,190.00',
    supplier: {
      name: 'Sample Tiles LLP',
      address: '1 Sample Road, Bengaluru, KA 560001',
      gstin: '29ABCDE1234F1Z5',
      pan: null,
      cin: null,
    },
    issuedBy: { name: 'Sample Platform Private Limited', gstin: '29AAACS1234A1Z1' },
    serviceProvider: null,
    recipient: {
      name: 'Sample Builders Private Limited',
      reference: 'usr_SAMPLE',
      address: '2 Sample Street, Mysuru, KA 570001',
      gstin: '29AAACB9876Q1Z2',
    },
    original: { number: 'SAMPLE/2627/0000', issuedOn: '2026-10-20' },
    reverseCharge: false,
    // An IRN's document: the IRP's signature authenticates it, so no signature block.
    signature: null,
    irn: {
      number: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
      ackNo: '182610270000001',
      ackAt: '2026-10-27 10:30',
      cancelledAt: '2026-10-27 11:00',
      qr: SAMPLE_QR,
    },
    hasLines: true,
    discounted: true,
    levied: true,
    lines: [
      {
        description: 'Vitrified tile 600×600',
        hsn: '6907',
        quantity: '10',
        unit: 'BOX',
        discount: '₹50.00',
        taxable: '₹1,000.00',
        gstRate: '18%',
        gst: '₹180.00',
        levies: [{ label: 'Sample cess', amount: '₹10.00' }],
      },
    ],
    taxes: [
      { name: 'CGST', amount: '₹90.00' },
      { name: 'SGST', amount: '₹90.00' },
      { name: 'Sample cess', amount: '₹10.00' },
    ],
  },
  {
    number: 'SAMPLE/2627/0002',
    credit: false,
    debit: false,
    issuedOn: '2026-10-27',
    placeOfSupply: '27',
    reference: 'hld_SAMPLE2',
    description: 'Commission on project milestone',
    sac: '998599',
    taxable: '₹5,000.00',
    total: '₹5,900.00',
    supplier: {
      name: 'Sample Platform Private Limited',
      address: '3 Sample Avenue, Bengaluru, KA 560002',
      gstin: '29AAACS1234A1Z1',
      pan: 'AAACS1234A',
      cin: 'U00000KA2026PTC000000',
    },
    issuedBy: null,
    serviceProvider: null,
    recipient: {
      name: null,
      reference: 'org_SAMPLE',
      address: null,
      gstin: '27AAAPZ1234C1Z9',
    },
    original: null,
    reverseCharge: false,
    signature: { name: 'Sample Platform Private Limited' },
    irn: null,
    hasLines: false,
    discounted: false,
    levied: false,
    lines: [],
    taxes: [{ name: 'IGST', amount: '₹900.00' }],
  },
  {
    // CP4: {Brand}'s s.9(5) invoice for an unregistered vendor's service, naming the vendor.
    number: 'SAMPLE/2627/0003',
    credit: false,
    debit: false,
    issuedOn: '2026-10-27',
    placeOfSupply: '29',
    reference: 'hld_SAMPLE3',
    description: 'Plumbing service',
    sac: '995461',
    taxable: '₹2,000.00',
    total: '₹2,360.00',
    supplier: {
      name: 'Sample Platform Private Limited',
      address: '3 Sample Avenue, Bengaluru, KA 560002',
      gstin: '29AAACS1234A1Z1',
      pan: 'AAACS1234A',
      cin: 'U00000KA2026PTC000000',
    },
    issuedBy: null,
    serviceProvider: { name: 'Sample Plumbing Works' },
    recipient: { name: null, reference: 'usr_SAMPLE', address: null, gstin: null },
    original: null,
    reverseCharge: false,
    signature: { name: 'Sample Platform Private Limited' },
    irn: null,
    hasLines: false,
    discounted: false,
    levied: false,
    lines: [],
    taxes: [
      { name: 'CGST', amount: '₹180.00' },
      { name: 'SGST', amount: '₹180.00' },
    ],
  },
  {
    // FG-05: a seller's debit note against its goods invoice, issued on its behalf, without an IRN.
    number: 'SAMPLE/2627/0004',
    credit: false,
    debit: true,
    issuedOn: '2026-10-28',
    placeOfSupply: '29',
    reference: 'hld_SAMPLE4',
    description: 'Debit note against SAMPLE/2627/0000: steel price revised',
    sac: '7214',
    taxable: '₹500.00',
    total: '₹590.00',
    supplier: {
      name: 'Sample Steel LLP',
      address: '4 Sample Road, Bengaluru, KA 560001',
      gstin: '29ABCDE1234F1Z5',
      pan: null,
      cin: null,
    },
    issuedBy: { name: 'Sample Platform Private Limited', gstin: '29AAACS1234A1Z1' },
    serviceProvider: null,
    recipient: { name: null, reference: 'usr_SAMPLE', address: null, gstin: null },
    original: { number: 'SAMPLE/2627/0000', issuedOn: '2026-10-20' },
    reverseCharge: false,
    signature: { name: 'Sample Steel LLP' },
    irn: null,
    hasLines: true,
    discounted: false,
    levied: false,
    lines: [
      {
        description: 'TMT bar 12 mm',
        hsn: '7214',
        quantity: '0',
        unit: 'KGS',
        discount: '₹0.00',
        taxable: '₹500.00',
        gstRate: '18%',
        gst: '₹90.00',
        levies: [],
      },
    ],
    taxes: [
      { name: 'CGST', amount: '₹45.00' },
      { name: 'SGST', amount: '₹45.00' },
    ],
  },
];

const invoiceKind = (kind: string, label: string): DocumentKind => ({
  kind,
  label,
  statutory: true,
  version: 1,
  variables: INVOICE_VARIABLES,
  escape: e,
  shipped: INVOICE_SHIPPED,
  samples: INVOICE_SAMPLES as unknown as Readonly<Record<string, unknown>>[],
});

/**
 * The invoice kinds (§6.4) and which of Payments' invoices each is: {Brand}'s own (commission,
 * platform fee, s.9(5)), its ad invoices (platform fee for sponsored placement) and Pro
 * subscriptions; a supplier's invoices it issues on their behalf and their credit and debit notes
 * (FG-05); and a
 * vendor's own invoices and credit notes from the toolkit.
 */
export const INVOICE_DOCUMENT_KINDS: readonly DocumentKind[] = [
  invoiceKind('invoice.platform', 'Platform invoice (commission, platform fee, s.9(5))'),
  invoiceKind('invoice.ads', 'Ad invoice'),
  invoiceKind('invoice.subscription', 'Pro subscription invoice'),
  invoiceKind('invoice.supply', 'Invoice issued on a supplier’s behalf'),
  invoiceKind('credit_note', 'Credit note'),
  invoiceKind('debit_note', 'Debit note (incl. a supplementary invoice)'),
  invoiceKind('toolkit.invoice', 'Vendor’s own invoice or credit note (toolkit)'),
];

export const invoiceDocumentKind = (kind: string): DocumentKind | undefined =>
  INVOICE_DOCUMENT_KINDS.find((k) => k.kind === kind);
