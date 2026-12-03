// Tax returns: the inputs to GSTR-8 (by state), the quarterly TDS statement and the labour levies,
// each reconciled with the ledger and downloadable as CSV. The labour levies fall on Projects' work
// payouts (labour, editions.md §2.2): without Projects they are neither read nor shown.
// In the admin's look (TF-UI-40): one card per return, its period in a form at its top, its
// tables bordered inside the card.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { CODE, HINT, OpsHead, Page, SUB_TITLE, opsCta } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Button, Card, Input, Select, TableScroll } from '../../../../components/kit';
import {
  isFinancialYear,
  isMonth,
  isQuarter,
  istQuarter,
  lastIstMonth,
  quarterStart,
} from '../../../../lib/finance';
import { errorCode, withQuery } from '../../../../lib/messages';
import { rupees } from '../../../../lib/money';
import { can, edition, payments, publicSettingsAt, requireStaff } from '../../../../lib/server';
import { STATE_OPTIONS } from '../../../../lib/cities';
import {
  GSTR1_TABLE_LABELS,
  gstr8Totals,
  isGstin,
  isStateCode,
  ratePercent,
  tdsDescription,
  tdsLabelsOf,
  tdsTitle,
  tdsTotals,
  type Gstr1,
  type Gstr1Table,
  type Gstr8,
  type LabourLevies,
  type LevyReturn,
  type Tds194o,
  type TdsLabels,
  type Withholdings,
} from '../../../../lib/tax';
import { stateName } from '@platform/contracts/cities';

export const metadata: Metadata = { title: 'Tax returns' };

/** A return's period form: its fields side by side from a phone's width up. */
// i18n-ignore: class names
const PERIOD_FORM = 'grid grid-cols-1 items-end gap-3 sm:flex sm:flex-wrap';

/** A period field's width beside the others. */
// i18n-ignore: class names
const PERIOD_FIELD = 'sm:w-48';

/** A line of what a report says, its reconciliation badge first. */
// i18n-ignore: class names
const REPORT_LINE = 'text-sm leading-relaxed text-ink';

const QUARTERS = [
  { value: '1', label: 'Q1: April–June' },
  { value: '2', label: 'Q2: July–September' },
  { value: '3', label: 'Q3: October–December' },
  { value: '4', label: 'Q4: January–March' },
];

function Reconciled({ ok }: { ok: boolean }) {
  return ok ? (
    <Badge tone="success">Agrees with the ledger</Badge>
  ) : (
    <Badge tone="danger">Differs from the ledger: check before filing</Badge>
  );
}

function ReportTable({
  caption,
  head,
  rows,
  foot,
}: {
  caption: string;
  head: string[];
  rows: ReactNode[][];
  foot: ReactNode[];
}) {
  // The first column is text; the rest are amounts or counts, aligned to the end.
  const align = (i: number) => (i === 0 ? undefined : 'end');
  return (
    <TableScroll label={caption} className="rounded-control border border-border">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} scope="col" data-align={align(i)}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={head.length} className="text-ink-muted">
                Nothing in this period.
              </td>
            </tr>
          ) : (
            rows.map((cells, r) => (
              <tr key={r}>
                {cells.map((cell, i) => (
                  <td key={i} data-align={align(i)}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
        <tfoot>
          <tr>
            {foot.map((cell, i) => (
              <th key={i} scope={i === 0 ? 'row' : undefined} data-align={align(i)}>
                {cell}
              </th>
            ))}
          </tr>
        </tfoot>
      </table>
    </TableScroll>
  );
}

function Gstr8Report({ report }: { report: Gstr8 }) {
  const totals = gstr8Totals(report);
  return (
    <>
      <p className={REPORT_LINE}>
        <Reconciled ok={report.reconciled} /> TCS on the report{' '}
        {rupees(report.reportedTcs.amountPaise)}; posted in the ledger{' '}
        {rupees(report.postedTcs.amountPaise)}.
      </p>
      {/* Each state's return, under the platform's registration there (cities.md C6). */}
      <ReportTable
        caption={`GSTR-8 by state for ${report.month}`}
        head={['State', 'Platform GSTIN', 'Suppliers', 'Net taxable value', 'TCS', 'Ledger']}
        rows={report.states.map((s) => [
          `${stateName(s.stateCode)} (${s.stateCode})`,
          s.platformGstin ? (
            <code key="g" className={CODE}>
              {s.platformGstin}
            </code>
          ) : (
            <Badge key="g" tone="danger">
              Not registered
            </Badge>
          ),
          s.suppliers,
          rupees(s.taxable.amountPaise),
          rupees(s.reportedTcs.amountPaise),
          s.reconciled ? 'Agrees' : 'Differs',
        ])}
        foot={['All states', '', '', '', rupees(report.reportedTcs.amountPaise), '']}
      />
      <ReportTable
        caption={`GSTR-8 for ${report.month}`}
        head={[
          'Supplier GSTIN',
          'State',
          'Party',
          'Net taxable value',
          'TCS CGST',
          'TCS SGST',
          'TCS IGST',
        ]}
        rows={report.suppliers.map((s) => [
          <code key="g" className={CODE}>
            {s.gstin}
          </code>,
          s.stateCode,
          <code key="p" className={CODE}>
            {s.partyRef}
          </code>,
          rupees(s.taxable.amountPaise),
          rupees(s.tcsCgst.amountPaise),
          rupees(s.tcsSgst.amountPaise),
          rupees(s.tcsIgst.amountPaise),
        ])}
        foot={[
          'Total',
          '',
          '',
          rupees(totals.taxable),
          rupees(totals.cgst),
          rupees(totals.sgst),
          rupees(totals.igst),
        ]}
      />
    </>
  );
}

/** A GSTR-1 table's download, for the month and registration shown. */
function Gstr1Download({
  month,
  gstin,
  table,
}: {
  month: string;
  gstin: string | undefined;
  table: Gstr1Table;
}) {
  return (
    <a
      href={withQuery('/api/finance/tax', {
        report: 'gstr1',
        month,
        table,
        ...(gstin ? { gstin } : {}),
      })}
      className={opsCta('outline', 'sm')}
    >
      {GSTR1_TABLE_LABELS[table]} (CSV)
    </a>
  );
}

const GSTR1_AMOUNTS = ['Taxable value', 'IGST', 'CGST', 'SGST', 'Cess'];
type Gstr1Amounts = Pick<Gstr1['table14'][number], 'taxable' | 'igst' | 'cgst' | 'sgst' | 'cess'>;
const amountCells = (r: Gstr1Amounts) => [
  rupees(r.taxable.amountPaise),
  rupees(r.igst.amountPaise),
  rupees(r.cgst.amountPaise),
  rupees(r.sgst.amountPaise),
  rupees(r.cess.amountPaise),
];
const gstinCell = (gstin: string | null) =>
  gstin ? (
    <code key="g" className={CODE}>
      {gstin}
    </code>
  ) : (
    'Unregistered'
  );
/** A table's foot: empty cells, one per column (the totals are on the registration's line). */
const blank = (columns: number) => Array.from({ length: columns }, () => '');

/**
 * FG-05 (gst-documents.md §5): the platform's own GSTR-1 tables per registration, and the
 * operator's Tables 14 and 15, each downloadable; the field mappings are the CA's to confirm.
 */
function Gstr1Report({ report, gstin }: { report: Gstr1; gstin: string | undefined }) {
  const month = report.month;
  return (
    <>
      <p className={REPORT_LINE}>
        <Badge tone="warning">CA to confirm</Badge> The tables follow the GSTR-1 format as read
        here; a chartered accountant confirms each field before filing. B2C large invoices are those
        above {rupees(report.b2clThreshold.amountPaise)}.
        {report.awaitingIrn > 0
          ? ` ${report.awaitingIrn} of the platform’s invoices wait for their IRN and are in no table yet.`
          : ''}
      </p>
      {report.registrations.length === 0 && (
        <p className={HINT}>The platform issued no invoice of its own in {month}.</p>
      )}
      {report.registrations.map((g) => (
        <div
          key={g.gstin}
          className="flex min-w-0 flex-col gap-3 border-t border-border pt-4 first:border-t-0 first:pt-0"
        >
          <h3 className={SUB_TITLE}>
            {stateName(g.stateCode)} <code className={CODE}>{g.gstin}</code>
          </h3>
          <p className={REPORT_LINE}>
            {g.totals.documents} documents; taxable value {rupees(g.totals.taxable.amountPaise)}.
          </p>
          <ReportTable
            caption={GSTR1_TABLE_LABELS.b2b}
            head={['Recipient GSTIN', 'Invoice', 'Date', 'Place', 'Rate %', ...GSTR1_AMOUNTS]}
            rows={g.b2b.map((r) => [
              gstinCell(r.recipientGstin),
              r.number,
              r.issuedOn,
              r.placeOfSupply,
              ratePercent(r.rateBps),
              ...amountCells(r),
            ])}
            foot={blank(10)}
          />
          <ReportTable
            caption={GSTR1_TABLE_LABELS.b2cl}
            head={['Invoice', 'Date', 'Place', 'Rate %', ...GSTR1_AMOUNTS]}
            rows={g.b2cl.map((r) => [
              r.number,
              r.issuedOn,
              r.placeOfSupply,
              ratePercent(r.rateBps),
              ...amountCells(r),
            ])}
            foot={blank(9)}
          />
          <ReportTable
            caption={GSTR1_TABLE_LABELS.b2cs}
            head={['Place', 'Supply', 'Rate %', ...GSTR1_AMOUNTS]}
            rows={g.b2cs.map((r) => [
              `${stateName(r.placeOfSupply)} (${r.placeOfSupply})`,
              r.supplyType === 'intra' ? 'Intra-state' : 'Inter-state',
              ratePercent(r.rateBps),
              ...amountCells(r),
            ])}
            foot={blank(8)}
          />
          <ReportTable
            caption="Table 9B: credit and debit notes"
            head={['Note', 'Type', 'Recipient GSTIN', 'Against', 'Rate %', ...GSTR1_AMOUNTS]}
            rows={[...g.cdnr, ...g.cdnur].map((r) => [
              r.number,
              r.noteType === 'C' ? 'Credit' : 'Debit',
              gstinCell(r.recipientGstin),
              r.originalNumber ?? '—',
              ratePercent(r.rateBps),
              ...amountCells(r),
            ])}
            foot={blank(10)}
          />
          <ReportTable
            caption={GSTR1_TABLE_LABELS.hsn}
            head={['HSN or SAC', 'Section', 'Rate %', 'Documents', ...GSTR1_AMOUNTS]}
            rows={g.hsn.map((r) => [
              r.code,
              r.section.toUpperCase(),
              ratePercent(r.rateBps),
              r.documents,
              ...amountCells(r),
            ])}
            foot={blank(9)}
          />
          <ReportTable
            caption={GSTR1_TABLE_LABELS.docs}
            head={['Series', 'Nature', 'From', 'To', 'Total', 'Cancelled', 'Net']}
            rows={g.docs.map((r) => [
              r.series,
              r.nature.replace('_', ' '),
              r.from,
              r.to,
              r.total,
              r.cancelled,
              r.net,
            ])}
            foot={blank(7)}
          />
          <div className="flex flex-wrap gap-2">
            {(['b2b', 'b2cl', 'b2cs', 'cdnr', 'cdnur', 'hsn', 'docs'] as const).map((table) => (
              <Gstr1Download key={table} month={month} gstin={gstin} table={table} />
            ))}
          </div>
        </div>
      ))}
      <ReportTable
        caption={GSTR1_TABLE_LABELS.table14}
        head={['Supplier GSTIN', 'State', 'Documents', ...GSTR1_AMOUNTS]}
        rows={report.table14.map((r) => [
          gstinCell(r.supplierGstin),
          r.stateCode,
          r.documents,
          ...amountCells(r),
        ])}
        foot={blank(8)}
      />
      <ReportTable
        caption={GSTR1_TABLE_LABELS.table15}
        head={['Supplier GSTIN', 'Recipient GSTIN', 'Invoice', 'Place', 'Rate %', ...GSTR1_AMOUNTS]}
        rows={report.table15.map((r) => [
          gstinCell(r.supplierGstin),
          r.recipientGstin ? gstinCell(r.recipientGstin) : 'Consumers',
          r.number ?? '—',
          r.placeOfSupply,
          ratePercent(r.rateBps),
          ...amountCells(r),
        ])}
        foot={blank(10)}
      />
      <div className="flex flex-wrap gap-2">
        <Gstr1Download month={month} gstin={gstin} table="table14" />
        <Gstr1Download month={month} gstin={gstin} table="table15" />
      </div>
    </>
  );
}

function TdsReport({ report, labels }: { report: Tds194o; labels: TdsLabels }) {
  const totals = tdsTotals(report);
  return (
    <>
      <p className={REPORT_LINE}>
        <Reconciled ok={report.reconciled} /> TDS on the report{' '}
        {rupees(report.reportedTds.amountPaise)}; posted in the ledger{' '}
        {rupees(report.postedTds.amountPaise)}.
      </p>
      <ReportTable
        caption={`${tdsTitle(labels)} for ${report.financialYear} Q${report.quarter}`}
        head={['Party', 'PAN', 'Gross', 'TDS deducted', 'Exempt releases']}
        rows={report.payees.map((p) => [
          <code key="p" className={CODE}>
            {p.partyRef}
          </code>,
          p.pan ?? 'Not on file',
          rupees(p.gross.amountPaise),
          rupees(p.tds.amountPaise),
          p.exemptReleases,
        ])}
        foot={['Total', '', rupees(totals.gross), rupees(totals.tds), '']}
      />
    </>
  );
}

/** R3-16 (FS-04): each levy besides GST on the month's invoices, in its return column. */
function LevyReturnReport({ report }: { report: LevyReturn }) {
  if (report.levies.length === 0) {
    return <p className={HINT}>No levy besides GST was charged in {report.month}.</p>;
  }
  return (
    <>
      <p className={REPORT_LINE}>
        <Reconciled ok={report.reconciled} /> Levies on the report{' '}
        {rupees(report.reported.amountPaise)}; posted in the ledger{' '}
        {rupees(report.posted.amountPaise)}.
      </p>
      <ReportTable
        caption={`Levies for ${report.month}`}
        head={[
          'Levy',
          'Return column',
          'On the platform’s invoices',
          'Ledger',
          'On suppliers’ invoices',
        ]}
        rows={report.levies.map((l) => [
          <span key="l">
            {l.label} <code className={CODE}>{l.code}</code>
          </span>,
          l.returnColumn,
          rupees(l.reported.amountPaise),
          l.reconciled ? 'Agrees' : `Differs: ${rupees(l.posted.amountPaise)}`,
          rupees(l.suppliers.amountPaise),
        ])}
        foot={['Total', '', rupees(report.reported.amountPaise), '', '']}
      />
    </>
  );
}

/** R3-17 (FS-04): each withholding head per payee for the quarter, reconciled with its postings. */
function WithholdingsReport({ report }: { report: Withholdings }) {
  if (report.heads.length === 0) {
    return <p className={HINT}>Nothing was withheld in this quarter.</p>;
  }
  return (
    <>
      {report.heads.map((head) => (
        <div
          key={head.head}
          className="flex min-w-0 flex-col gap-3 border-t border-border pt-4 first:border-t-0 first:pt-0"
        >
          <h3 className={SUB_TITLE}>
            <code className={CODE}>{head.head}</code>
          </h3>
          <p className={REPORT_LINE}>
            <Reconciled ok={head.reconciled} /> On the report {rupees(head.reported.amountPaise)};
            posted in the ledger {rupees(head.posted.amountPaise)}.
          </p>
          <ReportTable
            caption={`${head.head} by payee`}
            head={[
              'Party',
              'GSTIN',
              'Releases',
              'Gross',
              'Base',
              'Withheld',
              'CGST',
              'SGST',
              'IGST',
              'Exempt releases',
            ]}
            rows={head.payees.map((p) => [
              <code key="p" className={CODE}>
                {p.partyRef}
              </code>,
              p.gstin ?? '—',
              p.releases,
              rupees(p.gross.amountPaise),
              rupees(p.base.amountPaise),
              rupees(p.withheld.amountPaise),
              rupees(p.cgst.amountPaise),
              rupees(p.sgst.amountPaise),
              rupees(p.igst.amountPaise),
              p.exemptReleases,
            ])}
            foot={['Total', '', '', '', '', rupees(head.reported.amountPaise), '', '', '', '']}
          />
        </div>
      ))}
    </>
  );
}

/**
 * TC-07: each labour levy the quarter's releases carried, per payee, vendor- and platform-borne
 * apart, reconciled with the ledger: what Finance remits to the board (not a remittance itself).
 */
function LabourLevyReport({ report }: { report: LabourLevies }) {
  if (report.levies.length === 0) {
    return (
      <p className={HINT}>
        No labour levy fell on a payout this quarter (every levy is off until a lawyer confirms it).
      </p>
    );
  }
  return (
    <>
      {report.levies.map((levy) => (
        <div
          key={levy.head}
          className="flex min-w-0 flex-col gap-3 border-t border-border pt-4 first:border-t-0 first:pt-0"
        >
          <h3 className={SUB_TITLE}>
            <code className={CODE}>{levy.head}</code>
          </h3>
          <p className={REPORT_LINE}>
            <Reconciled ok={levy.reconciled} /> On the report {rupees(levy.reported.amountPaise)};
            posted in the ledger {rupees(levy.posted.amountPaise)}. Deducted from vendors{' '}
            {rupees(levy.vendorBorne.amountPaise)}; borne by the platform{' '}
            {rupees(levy.platformBorne.amountPaise)}.
          </p>
          <ReportTable
            caption={`${levy.head} by payee`}
            head={['Party', 'Releases', 'Base', 'Levy']}
            rows={levy.payees.map((p) => [
              <code key="p" className={CODE}>
                {p.partyRef}
              </code>,
              p.releases,
              rupees(p.base.amountPaise),
              rupees(p.amount.amountPaise),
            ])}
            foot={['Total', '', '', rupees(levy.reported.amountPaise)]}
          />
        </div>
      ))}
    </>
  );
}

export default async function TaxPage({ searchParams }: { searchParams: SearchParams }) {
  const [staff, { parts }] = await Promise.all([requireStaff(), edition()]);
  if (!can(staff, 'payments:tax:read')) notFound();
  const hasLabour = parts.labour;
  const query = await searchParams;
  const now = new Date();
  const current = istQuarter(now);
  const month = one(query.month) ?? lastIstMonth(now);
  // One state's return, or every state (cities.md C6).
  const state = isStateCode(one(query.state)) ? one(query.state) : undefined;
  // FG-05: one of the platform's registrations for GSTR-1, or every one.
  const gstin = isGstin(one(query.gstin)) ? one(query.gstin) : undefined;
  const fy = one(query.fy) ?? current.fy;
  const quarter = one(query.quarter) ?? String(current.quarter);
  const monthOk = isMonth(month);
  const quarterOk = isFinancialYear(fy) && isQuarter(quarter);
  const api = payments(staff.token);
  // The section, return and certificate in force when the quarter began (TC-02): the 1961 Act's
  // for a quarter before April 2026, the 2025 Act's after, as the register dates them.
  const [gstr8, tds, labelValues, levies, levyReturn, withholdings, gstr1] = await Promise.all([
    monthOk
      ? api.GET('/v1/tax/gstr8', { params: { query: { month, ...(state ? { state } : {}) } } })
      : null,
    quarterOk
      ? api.GET('/v1/tax/tds-194o', { params: { query: { fy, quarter: Number(quarter) } } })
      : null,
    quarterOk
      ? publicSettingsAt(
          // A quarter not yet begun reads what is in force now (the register refuses the future).
          new Date(
            Math.min(quarterStart(fy, Number(quarter)).getTime(), now.getTime()),
          ).toISOString(),
        )
      : ({} as Record<string, unknown>),
    // TC-07: the labour levies for the same quarter.
    quarterOk && hasLabour
      ? api.GET('/v1/tax/labour-levies', { params: { query: { fy, quarter: Number(quarter) } } })
      : null,
    // R3-16 and R3-17 (FS-04): the levies' return input for the month, the withholding heads' for
    // the quarter.
    monthOk ? api.GET('/v1/tax/levies', { params: { query: { month } } }) : null,
    quarterOk
      ? api.GET('/v1/tax/withholdings', { params: { query: { fy, quarter: Number(quarter) } } })
      : null,
    // FG-05: the platform's own GSTR-1 input for the same month.
    monthOk
      ? api.GET('/v1/tax/gstr1', { params: { query: { month, ...(gstin ? { gstin } : {}) } } })
      : null,
  ]);
  const labels = tdsLabelsOf(labelValues);
  const problem =
    one(query.error) ??
    (!monthOk ? 'month' : undefined) ??
    (!quarterOk ? 'quarter' : undefined) ??
    (gstr8 && !gstr8.data ? errorCode(gstr8.error) : undefined) ??
    (tds && !tds.data ? errorCode(tds.error) : undefined) ??
    (levies && !levies.data ? errorCode(levies.error) : undefined) ??
    (levyReturn && !levyReturn.data ? errorCode(levyReturn.error) : undefined) ??
    (withholdings && !withholdings.data ? errorCode(withholdings.error) : undefined);
  return (
    <Page>
      <OpsHead
        title="Tax returns"
        lede="The inputs to GSTR-8 (TCS) and the quarterly TDS statement from the ledger, in India months and quarters. Each says whether it agrees with the ledger’s postings."
      />
      <Flash error={problem} />
      <Card
        title="GSTR-8"
        description="TCS collected from suppliers, by GSTIN, for a month: one return per state, filed under the platform’s GSTIN there."
      >
        <form method="get" className={PERIOD_FORM} aria-label="Choose the GSTR-8 month">
          <input type="hidden" name="fy" value={fy} />
          <input type="hidden" name="quarter" value={quarter} />
          <Input
            label="Month"
            name="month"
            type="month"
            required
            defaultValue={month}
            fieldClassName={PERIOD_FIELD}
          />
          <Select
            label="State"
            name="state"
            options={STATE_OPTIONS}
            placeholder="Every state"
            defaultValue={state ?? ''}
            fieldClassName={PERIOD_FIELD}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="secondary">
              Show
            </Button>
            {gstr8?.data && (
              <a
                href={withQuery('/api/finance/tax', {
                  report: 'gstr8',
                  month,
                  ...(state ? { state } : {}),
                })}
                className={opsCta('brand')}
              >
                Download CSV
              </a>
            )}
          </div>
        </form>
        {gstr8?.data && <Gstr8Report report={gstr8.data} />}
      </Card>
      <Card
        id="gstr1"
        title="GSTR-1 (the platform’s own)"
        description="The platform’s own outward supplies (commission, fees, inspections, subscriptions) in GSTR-1’s tables per registration, with the operator’s Table 14 (supplies made through it, by supplier) and Table 15 (supplies it pays tax on under s.9(5))."
      >
        <form method="get" className={PERIOD_FORM} aria-label="Choose the GSTR-1 month">
          <input type="hidden" name="fy" value={fy} />
          <input type="hidden" name="quarter" value={quarter} />
          {state && <input type="hidden" name="state" value={state} />}
          <Input
            label="Month"
            name="month"
            type="month"
            required
            defaultValue={month}
            fieldClassName={PERIOD_FIELD}
          />
          <Input
            label="Registration (GSTIN)"
            name="gstin"
            defaultValue={gstin ?? ''}
            placeholder="Every registration"
            fieldClassName={PERIOD_FIELD}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="secondary">
              Show
            </Button>
          </div>
        </form>
        {gstr1 && !gstr1.data && <Flash error={errorCode(gstr1.error)} />}
        {gstr1?.data && <Gstr1Report report={gstr1.data} gstin={gstin} />}
      </Card>
      <Card title={tdsTitle(labels)} description={tdsDescription(labels)}>
        <form method="get" className={PERIOD_FORM} aria-label="Choose the TDS quarter">
          <input type="hidden" name="month" value={month} />
          <Input
            label="Financial year"
            name="fy"
            required
            defaultValue={fy}
            pattern="\d{4}-\d{2}"
            placeholder="2026-27"
            fieldClassName={PERIOD_FIELD}
          />
          <Select
            label="Quarter"
            name="quarter"
            options={QUARTERS}
            defaultValue={quarter}
            fieldClassName={PERIOD_FIELD}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="secondary">
              Show
            </Button>
            {tds?.data && (
              <a
                href={withQuery('/api/finance/tax', { report: 'tds', fy, quarter })}
                className={opsCta('brand')}
              >
                Download CSV
              </a>
            )}
          </div>
        </form>
        {tds?.data && <TdsReport report={tds.data} labels={labels} />}
      </Card>
      {hasLabour ? (
        <Card
          title="Labour levies"
          description="Welfare fees and cesses on work paid through the platform (the Karnataka gig workers’ fee, the construction workers’ cess), accumulated for the quarter chosen above, per payee. Each is off until a lawyer confirms it."
        >
          {levies?.data && <LabourLevyReport report={levies.data} />}
        </Card>
      ) : null}
      <Card
        id="levies"
        title="Levies besides GST"
        description="Cess and other levies in the month chosen for GSTR-8, by the return column each is reported in: the platform’s own invoices against the ledger, and what suppliers charged on theirs."
      >
        {levyReturn?.data && <LevyReturnReport report={levyReturn.data} />}
      </Card>
      <Card
        id="withholdings"
        title="Withholding heads"
        description="Every head withheld from payees (TDS and GST TCS) in the quarter chosen above, per payee, with the base and the GST halves where the head splits."
      >
        {withholdings?.data && <WithholdingsReport report={withholdings.data} />}
      </Card>
    </Page>
  );
}
