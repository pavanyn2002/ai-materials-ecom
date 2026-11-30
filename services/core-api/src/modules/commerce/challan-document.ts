// A part's delivery challan as the `challan.delivery` document kind (docs/design/own-delivery.md C4,
// FG-14; adaptability.md §6.4): today's frame is its shipped template; the company may restyle it
// on the definition register. The fields are those CGST Rules r.55(2) names as read here (an
// engineering reading for the CA to confirm): date and number, the consignor's name, address and
// GSTIN, the consignee's name and address, HSN, description, quantity, taxable value, the tax rate
// and amount, the place of supply, and a signature line. Not a tax invoice. Pure.
import { formatInr, Money } from '@platform/kernel';
import {
  escapeNumeric,
  renderDocument,
  type DocumentKind,
  type Scope,
} from '@platform/templating/documents';
import { challanTotals, type ChallanLine } from './challan-rules';

const inr = (paise: bigint) => formatInr(Money.ofPaise(paise));
const rate = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;

export interface ChallanFacts {
  number: string;
  date: string;
  orderId: string;
  invoiceNumber: string | null;
  partSeq: number;
  consignor: { name: string; gstin: string | null; address: string | null };
  consignee: { name: string; address: string | null; gstin: string | null };
  placeOfSupply: string | null;
  vehicleNumber: string | null;
  ewayBillNumber: string | null;
  lines: readonly ChallanLine[];
}

export interface ChallanVariables {
  number: string;
  date: string;
  orderId: string;
  invoiceNumber: string | null;
  partSeq: number;
  consignor: { name: string; gstin: string | null; address: string | null };
  consignee: { name: string; address: string | null; gstin: string | null };
  placeOfSupply: string | null;
  vehicleNumber: string | null;
  ewayBillNumber: string | null;
  lines: {
    description: string;
    hsn: string;
    quantity: string;
    batch: string | null;
    taxable: string;
    rate: string;
    gst: string;
  }[];
  totals: { taxable: string; gst: string; total: string };
}

export function challanVariables(c: ChallanFacts): ChallanVariables {
  const totals = challanTotals(c.lines);
  return {
    number: c.number,
    date: c.date,
    orderId: c.orderId,
    invoiceNumber: c.invoiceNumber,
    partSeq: c.partSeq,
    consignor: c.consignor,
    consignee: c.consignee,
    placeOfSupply: c.placeOfSupply,
    vehicleNumber: c.vehicleNumber,
    ewayBillNumber: c.ewayBillNumber,
    lines: c.lines.map((l) => ({
      description: l.description,
      hsn: l.hsn,
      quantity: `${l.quantity} ${l.unit}`,
      batch: l.batch,
      taxable: inr(l.taxablePaise),
      rate: rate(l.gstRateBps),
      gst: inr(l.gstPaise),
    })),
    totals: {
      taxable: inr(totals.taxablePaise),
      gst: inr(totals.gstPaise),
      total: inr(totals.totalPaise),
    },
  };
}

const CHALLAN_VARIABLES: Scope = {
  scalars: [
    'number',
    'date',
    'orderId',
    'invoiceNumber',
    'partSeq',
    'consignor.name',
    'consignor.gstin',
    'consignor.address',
    'consignee.name',
    'consignee.address',
    'consignee.gstin',
    'placeOfSupply',
    'vehicleNumber',
    'ewayBillNumber',
    'totals.taxable',
    'totals.gst',
    'totals.total',
  ],
  blocks: [
    'invoiceNumber',
    'consignor.gstin',
    'consignor.address',
    'consignee.address',
    'consignee.gstin',
    'placeOfSupply',
    'vehicleNumber',
    'ewayBillNumber',
  ],
  lists: {
    lines: {
      scalars: ['description', 'hsn', 'quantity', 'batch', 'taxable', 'rate', 'gst'],
      blocks: ['batch'],
    },
  },
};

/** Today's frame, as a template. */
export const CHALLAN_SHIPPED = `<!doctype html><html><head><meta charset="utf-8"><title>Delivery challan {{number}}</title>
<style>body{font:12px/1.5 system-ui,sans-serif;color:#222}h1{font-size:18px;margin:0 0 4px}
table{width:100%;border-collapse:collapse;margin-top:16px}td,th{border:1px solid #ccc;padding:6px;text-align:left}
.n{text-align:right}.muted{color:#666}.cols{display:flex;gap:24px}.cols>div{flex:1}</style></head><body>
<h1>Delivery challan</h1>
<p><strong>{{number}}</strong> · {{date}} · Order {{orderId}}, part {{partSeq}}{{#if invoiceNumber}} · Tax invoice {{invoiceNumber}}{{/if}}</p>
<div class="cols"><div><strong>Consignor</strong><br>{{consignor.name}}{{#if consignor.address}}<br>{{consignor.address}}{{/if}}{{#if consignor.gstin}}<br>GSTIN {{consignor.gstin}}{{/if}}</div>
<div><strong>Consignee</strong><br>{{consignee.name}}{{#if consignee.address}}<br>{{consignee.address}}{{/if}}{{#if consignee.gstin}}<br>GSTIN {{consignee.gstin}}{{/if}}</div></div>
<p>{{#if placeOfSupply}}Place of supply: {{placeOfSupply}}{{/if}}{{#if vehicleNumber}} · Vehicle {{vehicleNumber}}{{/if}}{{#if ewayBillNumber}} · E-way bill {{ewayBillNumber}}{{/if}}</p>
<table><thead><tr><th>Description</th><th>HSN</th><th class="n">Quantity</th><th class="n">Taxable value</th><th class="n">GST rate</th><th class="n">GST</th></tr></thead><tbody>{{#each lines}}<tr><td>{{description}}{{#if batch}} (batch {{batch}}){{/if}}</td><td>{{hsn}}</td><td class="n">{{quantity}}</td><td class="n">{{taxable}}</td><td class="n">{{rate}}</td><td class="n">{{gst}}</td></tr>{{/each}}
<tr><th colspan="3">Total</th><th class="n">{{totals.taxable}}</th><th></th><th class="n">{{totals.gst}}</th></tr>
</tbody></table>
<p>Value of goods in this part: <strong>{{totals.total}}</strong></p>
<p class="muted">A lot of a supply invoiced whole (CGST Rules r.55(5)). Not a tax invoice.</p>
<p style="margin-top:40px">Signature of the consignor or its authorised representative</p>
</body></html>`;

const SAMPLE: ChallanVariables = {
  number: 'DC/2627/000007',
  date: '2026-11-27',
  orderId: 'mto_SAMPLE',
  invoiceNumber: 'ST/2627/0042',
  partSeq: 2,
  consignor: {
    name: 'Sample Tiles',
    gstin: '29AAACS1234Q1Z5',
    address: '12 Old Madras Road, Bengaluru 560016',
  },
  consignee: { name: 'Sample Builders', address: 'Tower B, Whitefield, Bengaluru', gstin: null },
  placeOfSupply: 'Karnataka (29)',
  vehicleNumber: 'KA01AB1234',
  ewayBillNumber: null,
  lines: [
    {
      description: 'Vitrified tile 600x600',
      hsn: '6907',
      quantity: '4 BOX',
      batch: 'B7',
      taxable: '₹4,000.00',
      rate: '18%',
      gst: '₹720.00',
    },
  ],
  totals: { taxable: '₹4,000.00', gst: '₹720.00', total: '₹4,720.00' },
};

export const DELIVERY_CHALLAN_DOCUMENT: DocumentKind = {
  kind: 'challan.delivery',
  label: 'Delivery challan (a part of a supplier’s own delivery)',
  statutory: false,
  version: 1,
  variables: CHALLAN_VARIABLES,
  escape: escapeNumeric,
  shipped: CHALLAN_SHIPPED,
  samples: [
    SAMPLE,
    {
      ...SAMPLE,
      invoiceNumber: null,
      consignor: { ...SAMPLE.consignor, gstin: null, address: null },
      consignee: { ...SAMPLE.consignee, address: null },
      placeOfSupply: null,
      vehicleNumber: null,
      lines: [{ ...SAMPLE.lines[0]!, batch: null }],
    },
  ] as unknown as Readonly<Record<string, unknown>>[],
};

/** The challan as a self-contained page, with `template` or the shipped one. */
export function challanHtml(c: ChallanFacts, template: string | null = null): string {
  return renderDocument(DELIVERY_CHALLAN_DOCUMENT, template, { ...challanVariables(c) });
}
