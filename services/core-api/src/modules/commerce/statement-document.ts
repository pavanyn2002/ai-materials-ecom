// The monthly trade statement's page (docs/design/trade-extras.md E2) as the `statement.trade`
// document kind (adaptability.md §6.4, R3-30): today's frame is its shipped template; the company
// may restyle it or write it in another language on the definition register. A statement is not a
// tax document (each invoice and credit note in it is the seller's own): nothing is locked, and
// one person activates. Pure.
import { formatInr, Money } from '@platform/kernel';
import {
  escapeNumeric,
  renderDocument,
  type DocumentKind,
  type Scope,
} from '@platform/templating/documents';
import type { StatementTotals } from './statement-rules';
import type { TradeStatement } from './statements';

const inr = (paise: bigint) =>
  paise < 0n ? `−${formatInr(Money.ofPaise(-paise))}` : formatInr(Money.ofPaise(paise));
const istDay = (at: Date) => new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const gstOf = (t: StatementTotals) => t.cgstPaise + t.sgstPaise + t.igstPaise;

interface Amounts {
  taxable: string;
  gst: string;
  total: string;
}

/** The statement's variables (v1): credit notes as negative amounts, amounts formatted. */
export interface StatementVariables {
  orgId: string;
  month: string;
  legalName: string | null;
  gstin: string | null;
  documents: (Amounts & {
    date: string;
    number: string;
    credit: boolean;
    seller: string;
    client: string | null;
    project: string | null;
  })[];
  totals: Amounts;
  clients: (Amounts & { named: boolean; client: string | null; documents: number })[];
}

export function statementVariables(s: TradeStatement): StatementVariables {
  return {
    orgId: s.orgId,
    month: s.month,
    legalName: s.legalName,
    gstin: s.gstin,
    documents: s.documents.map((e) => {
      const sign = e.kind === 'credit_note' ? -1n : 1n;
      return {
        date: istDay(e.issuedAt),
        number: e.number,
        credit: e.kind === 'credit_note',
        seller: e.sellerName,
        client: e.clientLabel,
        project: e.projectLabel,
        taxable: inr(sign * e.taxablePaise),
        gst: inr(sign * e.totalPaise - sign * e.taxablePaise),
        total: inr(sign * e.totalPaise),
      };
    }),
    totals: {
      taxable: inr(s.totals.taxablePaise),
      gst: inr(gstOf(s.totals)),
      total: inr(s.totals.totalPaise),
    },
    clients: s.byClient.map((c) => ({
      named: c.client !== null,
      client: c.client,
      documents: c.documents,
      taxable: inr(c.totals.taxablePaise),
      gst: inr(gstOf(c.totals)),
      total: inr(c.totals.totalPaise),
    })),
  };
}

const AMOUNTS = ['taxable', 'gst', 'total'];

const STATEMENT_VARIABLES: Scope = {
  scalars: ['orgId', 'month', 'legalName', 'gstin', 'totals.taxable', 'totals.gst', 'totals.total'],
  blocks: ['legalName', 'gstin'],
  lists: {
    documents: {
      scalars: ['date', 'number', 'seller', 'client', 'project', ...AMOUNTS],
      blocks: ['credit', 'client', 'project'],
    },
    clients: {
      scalars: ['client', 'documents', ...AMOUNTS],
      blocks: ['named'],
    },
  },
};

/** Today's frame (`statementHtml` before R3-30), as a template. */
export const STATEMENT_SHIPPED = `<!doctype html><html><head><meta charset="utf-8"><title>Trade statement {{month}}</title>
<style>body{font:12px/1.5 system-ui,sans-serif;color:#222}h1{font-size:18px;margin:0 0 4px}
table{width:100%;border-collapse:collapse;margin-top:16px}td,th{border:1px solid #ccc;padding:6px;text-align:left}
.n{text-align:right}.muted{color:#666}</style></head><body>
<h1>Trade statement</h1>
<p>{{#if legalName}}<strong>{{legalName}}</strong>{{else}}{{orgId}}{{/if}}{{#if gstin}} · GSTIN {{gstin}}{{/if}} · {{month}}</p>
<table><thead><tr><th>Date</th><th>Number</th><th>Kind</th><th>Seller</th><th>Client</th><th>Project</th><th class="n">Taxable value</th><th class="n">GST</th><th class="n">Total</th></tr></thead><tbody>{{#each documents}}<tr><td>{{date}}</td><td>{{number}}</td><td>{{#if credit}}Credit note{{else}}Invoice{{/if}}</td><td>{{seller}}</td><td>{{client}}</td><td>{{project}}</td><td class="n">{{taxable}}</td><td class="n">{{gst}}</td><td class="n">{{total}}</td></tr>{{/each}}
<tr><th colspan="6">Total</th><th class="n">{{totals.taxable}}</th><th class="n">{{totals.gst}}</th><th class="n">{{totals.total}}</th></tr>
</tbody></table>
<table><thead><tr><th>Client</th><th class="n">Documents</th><th class="n">Taxable value</th><th class="n">GST</th><th class="n">Total</th></tr></thead><tbody>{{#each clients}}<tr><td>{{#if named}}{{client}}{{else}}No client{{/if}}</td><td class="n">{{documents}}</td><td class="n">{{taxable}}</td><td class="n">{{gst}}</td><td class="n">{{total}}</td></tr>{{/each}}</tbody></table>
<p class="muted">Credit notes subtract. Each invoice and credit note is the seller's own document.</p>
</body></html>`;

const SAMPLE: StatementVariables = {
  orgId: 'org_SAMPLE',
  month: '2026-10',
  legalName: 'Sample Builders Private Limited',
  gstin: '29AAACB9876Q1Z2',
  documents: [
    {
      date: '2026-10-05',
      number: 'ST/2627/0007',
      credit: false,
      seller: 'Sample Tiles',
      client: 'Asha',
      project: 'Villa 4',
      taxable: '₹1,000.00',
      gst: '₹180.00',
      total: '₹1,180.00',
    },
    {
      date: '2026-10-09',
      number: 'ST/2627/C001',
      credit: true,
      seller: 'Sample Tiles',
      client: null,
      project: null,
      taxable: '−₹100.00',
      gst: '−₹18.00',
      total: '−₹118.00',
    },
  ],
  totals: { taxable: '₹900.00', gst: '₹162.00', total: '₹1,062.00' },
  clients: [
    {
      named: true,
      client: 'Asha',
      documents: 1,
      taxable: '₹1,000.00',
      gst: '₹180.00',
      total: '₹1,180.00',
    },
    {
      named: false,
      client: null,
      documents: 1,
      taxable: '−₹100.00',
      gst: '−₹18.00',
      total: '−₹118.00',
    },
  ],
};

export const TRADE_STATEMENT_DOCUMENT: DocumentKind = {
  kind: 'statement.trade',
  label: 'Monthly trade statement',
  statutory: false,
  version: 1,
  variables: STATEMENT_VARIABLES,
  escape: escapeNumeric,
  shipped: STATEMENT_SHIPPED,
  samples: [
    SAMPLE,
    { ...SAMPLE, legalName: null, gstin: null, documents: [], clients: [] },
  ] as unknown as Readonly<Record<string, unknown>>[],
};

/** E2: the statement as a self-contained page for the PDF, with `template` or the shipped one. */
export function statementHtml(s: TradeStatement, template: string | null = null): string {
  return renderDocument(TRADE_STATEMENT_DOCUMENT, template, { ...statementVariables(s) });
}
