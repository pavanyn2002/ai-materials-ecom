// A seller's month of payouts (seller-hub.md §9 Q9; as Pro's statement, pro-app.md §4): every
// release with its deductions, TCS as collected, the delivery charge the platform kept beside it,
// every payout, and the totals, as Payments reported them. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { istDate, istDateTime, rupeesPlain, text, toCsv } from './csv';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P]['get'] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type StatementView = Ok<'/v1/orgs/{orgId}/network/statement'>;
export type GstReportView = Ok<'/v1/orgs/{orgId}/network/gst-report'>;

/** The statement as CSV in rupees: releases, then payouts, then the totals. */
export function statementCsv(s: StatementView, label: (purposeRef: string) => string): string {
  const head = [
    'Released (IST)',
    'Order',
    'Goods with GST',
    'Taxable',
    'Commission',
    'GST on commission',
    'TCS CGST',
    'TCS SGST',
    'TCS IGST',
    'TDS',
    'Net to you',
    'Delivery kept by us',
  ];
  return toCsv([
    head.map(text),
    ...s.releases.map((r) => [
      text(istDateTime(r.releasedAt)),
      text(label(r.purposeRef)),
      rupeesPlain(r.gross.amountPaise),
      rupeesPlain(r.supplyTaxable.amountPaise),
      rupeesPlain(r.commission.amountPaise),
      rupeesPlain(r.commissionGst.amountPaise),
      rupeesPlain(r.tcsCgst.amountPaise),
      rupeesPlain(r.tcsSgst.amountPaise),
      rupeesPlain(r.tcsIgst.amountPaise),
      rupeesPlain(r.tds.amountPaise),
      rupeesPlain(r.net.amountPaise),
      rupeesPlain(BigInt(r.platformFee.amountPaise) + BigInt(r.platformFeeGst.amountPaise)),
    ]),
    [],
    ['Payout', 'Created (IST)', 'Amount', 'Status', 'Bank reference', 'UTR', 'Settled (IST)'].map(
      text,
    ),
    ...s.payouts.map((p) => [
      text(p.id),
      text(istDateTime(p.createdAt)),
      rupeesPlain(p.amount.amountPaise),
      text(p.status),
      text(p.transferRef ?? ''),
      // FG-12 (money-edges.md M3): the bank's own reference, where reported.
      text(p.utr ?? ''),
      text(p.settledAt ? istDateTime(p.settledAt) : ''),
    ]),
    [],
    // FG-12 (M2): refunds owed back after a payout, taken from this month's payouts.
    ...(s.setOffs.length > 0
      ? [
          ['Set off (IST)', 'Refunded order', 'Taken from order', 'Amount', 'Why'].map(text),
          ...s.setOffs.map((o) => [
            text(istDateTime(o.recoveredAt)),
            text(label(o.holdId)),
            text(label(o.recoveredFromHoldId)),
            rupeesPlain(o.amount.amountPaise),
            text(o.reason),
          ]),
          [],
        ]
      : []),
    [
      'Totals',
      'Goods with GST',
      'Commission',
      'GST on commission',
      'TDS',
      'TCS',
      'Net',
      'Paid out',
      'In transit',
      'Set off',
    ].map(text),
    [
      text(s.month),
      rupeesPlain(s.totals.gross.amountPaise),
      rupeesPlain(s.totals.commission.amountPaise),
      rupeesPlain(s.totals.commissionGst.amountPaise),
      rupeesPlain(s.totals.tds.amountPaise),
      rupeesPlain(s.totals.tcs.amountPaise),
      rupeesPlain(s.totals.net.amountPaise),
      rupeesPlain(s.totals.paidOut.amountPaise),
      rupeesPlain(s.totals.inTransit.amountPaise),
      rupeesPlain(s.totals.setOff.amountPaise),
    ],
  ]);
}

export const GST_SECTIONS = ['supplies', 'hsn', 'tcs'] as const;
export type GstSection = (typeof GST_SECTIONS)[number];

const RATE = (bps: number) => (bps / 100).toFixed(2);

/**
 * One section of the GST month as CSV: `supplies` (a row per invoice and credit note line, a
 * credit note's amounts negative, GSTR-1's B2B or B2C by the buyer's GSTIN), `hsn` (the HSN
 * summary, net of credit notes) or `tcs` (what the platform collected per release, GSTR-8).
 */
export function gstCsv(report: GstReportView, section: GstSection): string {
  if (section === 'hsn') {
    return toCsv([
      ['HSN', 'Unit', 'GST rate %', 'Quantity', 'Taxable', 'CGST', 'SGST', 'IGST'].map(text),
      ...report.hsnSummary.map((h) => [
        text(h.hsnCode),
        text(h.unit),
        RATE(h.gstRateBps),
        h.quantity,
        rupeesPlain(h.taxable.amountPaise),
        rupeesPlain(h.cgst.amountPaise),
        rupeesPlain(h.sgst.amountPaise),
        rupeesPlain(h.igst.amountPaise),
      ]),
    ]);
  }
  if (section === 'tcs') {
    return toCsv([
      ['Released (IST)', 'Your GSTIN', 'Taxable', 'TCS CGST', 'TCS SGST', 'TCS IGST'].map(text),
      ...report.tcs.map((t) => [
        text(istDateTime(t.releasedAt)),
        text(t.gstin),
        rupeesPlain(t.taxable.amountPaise),
        rupeesPlain(t.tcsCgst.amountPaise),
        rupeesPlain(t.tcsSgst.amountPaise),
        rupeesPlain(t.tcsIgst.amountPaise),
      ]),
    ]);
  }
  const signed = (kind: string, paise: string) =>
    rupeesPlain(kind === 'credit_note' ? -BigInt(paise) : BigInt(paise));
  return toCsv([
    [
      'Document',
      'Number',
      'Date (IST)',
      'Against invoice',
      'Type',
      'Buyer GSTIN',
      'Place of supply',
      'Line',
      'Description',
      'HSN',
      'Quantity',
      'Unit',
      'GST rate %',
      'Taxable',
      'CGST',
      'SGST',
      'IGST',
      'Total',
    ].map(text),
    ...report.documents.flatMap((d) =>
      d.lines.map((l) => [
        // FG-05: a debit note adds, as an invoice does.
        text(
          d.kind === 'credit_note'
            ? 'Credit note'
            : d.kind === 'debit_note'
              ? 'Debit note'
              : 'Tax invoice',
        ),
        text(d.number),
        text(istDate(d.issuedAt)),
        text(d.creditsNumber ?? ''),
        text(d.recipientGstin ? 'B2B' : 'B2C'),
        text(d.recipientGstin ?? ''),
        text(d.placeOfSupply),
        String(l.lineNo),
        text(l.description),
        text(l.hsnCode),
        l.quantity,
        text(l.unit),
        RATE(l.gstRateBps),
        signed(d.kind, l.taxable.amountPaise),
        signed(d.kind, l.cgst.amountPaise),
        signed(d.kind, l.sgst.amountPaise),
        signed(d.kind, l.igst.amountPaise),
        signed(d.kind, l.total.amountPaise),
      ]),
    ),
  ]);
}
