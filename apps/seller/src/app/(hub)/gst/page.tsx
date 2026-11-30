// A seller's GST month (seller-hub.md §9 Q9): the tax invoices and credit notes we issued on its
// behalf (its GSTR-1 inputs) with the HSN summary, the TCS we collected from its payouts (what
// our GSTR-8 reports for its GSTIN, which it claims in its own return) and the commission invoices
// we issued to it. Owners only; each section downloads as CSV for its accountant. In the app's
// look (TF-UI-40): the month's switch and figures, then one white list card per section, and
// the counter's own panel (PosGst) last.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  CELL_MAIN,
  CELL_SUB,
  Figures,
  HINT,
  HubHead,
  ListCard,
  Muted,
  NotDone,
  Page,
  TABLE,
  TableBox,
  cn,
  hubCta,
} from '../../../components/ds';
import { PosGst } from '../../../components/pos/pos-gst';
import { monthOf, nextMonth, previousMonth, thisMonth } from '../../../lib/csv';
import { day, rupees } from '../../../lib/format';
import { coreApi, requireSeller } from '../../../lib/session';

export const metadata: Metadata = { title: 'GST reports' };

type Search = Promise<{ month?: string }>;
type GstReport =
  CoreApiPaths['/v1/orgs/{orgId}/network/gst-report']['get']['responses'][200]['content']['application/json'];

/** A list's words when it is empty, inside its card. */
// i18n-ignore: class names
const EMPTY = cn(HINT, 'px-5 py-4');

/** A list of lines in a card, one under the other. */
// i18n-ignore: class names
const LINES = 'divide-border flex flex-col divide-y';

/** One line of such a list. */
// i18n-ignore: class names
const LINE = 'text-ink px-5 py-3 text-sm [overflow-wrap:anywhere]';

const monthName = (month: string) =>
  new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
const tax = (m: {
  cgst: { amountPaise: string };
  sgst: { amountPaise: string };
  igst: { amountPaise: string };
}) => BigInt(m.cgst.amountPaise) + BigInt(m.sgst.amountPaise) + BigInt(m.igst.amountPaise);

/** A section's CSV for the accountant. */
function Download({ href }: { href: string }) {
  return (
    <a href={href} className={hubCta('outline', 'sm')} download>
      Download (CSV)
    </a>
  );
}

/** The months before and after the one shown; never past this month. */
function MonthSwitch({ month }: { month: string }) {
  return (
    <nav data-ds aria-label="Month" className="flex flex-wrap items-center gap-3">
      <Link href={`/gst?month=${previousMonth(month)}`} className={hubCta('outline', 'sm')}>
        ← {monthName(previousMonth(month))}
      </Link>
      <strong className="text-sm font-semibold text-ink">{monthName(month)}</strong>
      {month < thisMonth() ? (
        <Link href={`/gst?month=${nextMonth(month)}`} className={hubCta('outline', 'sm')}>
          {monthName(nextMonth(month))} →
        </Link>
      ) : null}
    </nav>
  );
}

function Supplies({ r, month, csv }: { r: GstReport; month: string; csv: string }) {
  return (
    <ListCard id="supplies" title="Tax invoices and credit notes" action={<Download href={csv} />}>
      {r.documents.length === 0 ? (
        <p className={EMPTY}>None issued in {monthName(month)}.</p>
      ) : (
        <TableBox label="Tax invoices and credit notes">
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>Tax invoices and credit notes</caption>
            <thead>
              <tr>
                <th scope="col" className={TABLE.th}>
                  Document
                </th>
                <th scope="col" className={TABLE.th}>
                  Buyer
                </th>
                <th scope="col" className={cn(TABLE.th, 'text-right')}>
                  Taxable
                </th>
                <th scope="col" className={cn(TABLE.th, 'text-right')}>
                  GST
                </th>
              </tr>
            </thead>
            <tbody>
              {r.documents.map((d) => (
                <tr key={d.id}>
                  <td className={cn(TABLE.td, 'min-w-56')}>
                    <span className={CELL_MAIN}>
                      {DOCUMENT_TEXT[d.kind]} {d.number}
                    </span>
                    <span className={CELL_SUB}>
                      {day(d.issuedAt)}
                      {d.creditsNumber ? ` · against ${d.creditsNumber}` : ''}
                      {` · HSN ${[...new Set(d.lines.map((l) => l.hsnCode))].join(', ')}`}
                    </span>
                  </td>
                  <td className={cn(TABLE.td, 'min-w-48')}>
                    {d.recipientGstin ? `Business, GSTIN ${d.recipientGstin}` : 'Consumer (B2C)'}
                    <span className={CELL_SUB}>Place of supply {d.placeOfSupply}</span>
                  </td>
                  <td className={cn(TABLE.td, TABLE.num)}>
                    {d.kind === 'credit_note' ? '−' : ''}
                    {rupees(d.taxable.amountPaise)}
                  </td>
                  <td className={cn(TABLE.td, TABLE.num)}>
                    {d.kind === 'credit_note' ? '−' : ''}
                    {rupees(tax(d))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      )}
    </ListCard>
  );
}

function HsnSummary({ r, csv }: { r: GstReport; csv: string }) {
  return (
    <ListCard id="hsn" title="HSN summary" action={<Download href={csv} />}>
      {r.hsnSummary.length === 0 ? (
        <p className={EMPTY}>Nothing to summarise.</p>
      ) : (
        <TableBox label="HSN summary">
          <table className={TABLE.table}>
            <caption className={TABLE.caption}>HSN summary</caption>
            <thead>
              <tr>
                <th scope="col" className={TABLE.th}>
                  HSN
                </th>
                <th scope="col" className={cn(TABLE.th, 'text-right')}>
                  Quantity
                </th>
                <th scope="col" className={cn(TABLE.th, 'text-right')}>
                  Rate
                </th>
                <th scope="col" className={cn(TABLE.th, 'text-right')}>
                  Taxable
                </th>
                <th scope="col" className={cn(TABLE.th, 'text-right')}>
                  GST
                </th>
              </tr>
            </thead>
            <tbody>
              {r.hsnSummary.map((h) => (
                <tr key={`${h.hsnCode}-${h.unit}-${h.gstRateBps}`}>
                  <td className={TABLE.td}>{h.hsnCode}</td>
                  <td className={cn(TABLE.td, TABLE.num)}>
                    {h.quantity} {h.unit}
                  </td>
                  <td className={cn(TABLE.td, TABLE.num)}>{h.gstRateBps / 100}%</td>
                  <td className={cn(TABLE.td, TABLE.num)}>{rupees(h.taxable.amountPaise)}</td>
                  <td className={cn(TABLE.td, TABLE.num)}>{rupees(tax(h))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      )}
    </ListCard>
  );
}

function Tcs({ r, month, csv }: { r: GstReport; month: string; csv: string }) {
  return (
    <ListCard
      id="tcs"
      title="TCS collected from you"
      lede="Collected on the taxable value when an order is paid out, at the rate in force then, so it falls in the month of the payout, which may be after the invoice’s month."
      action={<Download href={csv} />}
    >
      {r.tcs.length === 0 ? (
        <p className={EMPTY}>No TCS collected in {monthName(month)}.</p>
      ) : (
        <ul className={LINES}>
          {r.tcs.map((t) => (
            <li key={t.holdId} className={LINE}>
              {day(t.releasedAt)}: {rupees(t.taxable.amountPaise)} taxable, TCS{' '}
              {rupees(
                BigInt(t.tcsCgst.amountPaise) +
                  BigInt(t.tcsSgst.amountPaise) +
                  BigInt(t.tcsIgst.amountPaise),
              )}{' '}
              (GSTIN {t.gstin})
            </li>
          ))}
        </ul>
      )}
    </ListCard>
  );
}

function Commission({ r }: { r: GstReport }) {
  return (
    <ListCard id="commission" title="Our commission invoices to you">
      <ul className={LINES}>
        {r.commissionInvoices.map((i) => (
          <li key={i.id} className={LINE}>
            {i.number}, {day(i.issuedAt)}: {rupees(i.total.amountPaise)} with GST {rupees(tax(i))},
            which you may claim as input credit
          </li>
        ))}
      </ul>
    </ListCard>
  );
}

function Report({ r, month }: { r: GstReport; month: string }) {
  const csv = (section: string) => `/gst/report.csv?month=${month}&section=${section}`;
  return (
    <>
      <Figures
        label={`GST for ${monthName(month)}`}
        items={[
          {
            key: 'taxable',
            label: 'Taxable supplies, net of credit notes',
            value: rupees(r.totals.taxable.amountPaise),
          },
          { key: 'tax', label: 'GST on them', value: rupees(r.totals.tax.amountPaise) },
          {
            key: 'tcs',
            label: 'TCS collected from you',
            value: rupees(r.totals.tcs.amountPaise),
          },
          {
            key: 'commission',
            label: 'GST on our commission',
            value: rupees(r.totals.commissionGst.amountPaise),
          },
        ]}
      />
      <Supplies r={r} month={month} csv={csv('supplies')} />
      <HsnSummary r={r} csv={csv('hsn')} />
      <Tcs r={r} month={month} csv={csv('tcs')} />
      {r.commissionInvoices.length > 0 ? <Commission r={r} /> : null}
    </>
  );
}

/** What each document of the month is (a debit note, FG-05, adds as an invoice does). */
const DOCUMENT_TEXT: Record<string, string> = {
  supply: 'Tax invoice',
  credit_note: 'Credit note',
  debit_note: 'Debit note',
};

export default async function GstPage({ searchParams }: { searchParams: Search }) {
  const query = await searchParams;
  const month = monthOf(query.month) ?? thisMonth();
  const seller = await requireSeller(`/gst?month=${month}`);
  if (!seller.isOwner) {
    return (
      <Page>
        <HubHead title="GST reports" />
        <Muted>Only the business’s owners see its tax reports.</Muted>
      </Page>
    );
  }
  const { data: r } = await coreApi(seller.token).GET('/v1/orgs/{orgId}/network/gst-report', {
    params: { path: { orgId: seller.org.id }, query: { month } },
  });

  return (
    <Page>
      <HubHead
        title="GST reports"
        lede={`What to file for ${monthName(month)}: the tax invoices we issued in your name, and the TCS we collected from your payouts and reported against your GSTIN. Your accountant files your return; these are its inputs.`}
      />
      <MonthSwitch month={month} />
      {!r ? (
        <NotDone text="Your GST report is unavailable for a moment; refresh to try again." />
      ) : (
        <Report r={r} month={month} />
      )}
      <PosGst token={seller.token} orgId={seller.org.id} month={month} />
    </Page>
  );
}
