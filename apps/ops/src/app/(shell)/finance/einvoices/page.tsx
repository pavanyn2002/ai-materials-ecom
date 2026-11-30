// The e-invoice queue (docs/design/adaptability.md §4.4.1; ops-logistics-finance.md, FS-04):
// {Brand}'s own documents, and suppliers' issued on their behalf (FG-06), waiting for their IRN and those the IRP refused, refused first, each with
// its attempts, next attempt and the IRP's last reason; and a look-up by invoice ID for one already
// registered (to cancel its IRN within 24 hours). Read with `payments:tax:read`.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import {
  CODE,
  HINT,
  ListCard,
  OpsHead,
  Page,
  ROW_LINK,
  cn,
  opsCta,
} from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  Select,
  TableScroll,
} from '../../../../components/kit';
import {
  EINVOICE_STATUS,
  einvoiceHref,
  EINVOICES,
  INVOICE_ID,
  INVOICE_KIND,
  irpOf,
  isQueueStatus,
  lastReason,
  supplierLine,
  type EInvoiceEntry,
} from '../../../../lib/einvoices';
import { rupees } from '../../../../lib/money';
import { moment } from '../../../../lib/orders';
import { can, payments, requireStaff } from '../../../../lib/server';

export const metadata: Metadata = { title: 'E-invoices' };

const STATUS_OPTIONS = [
  { value: 'failed', label: 'Refused' },
  { value: 'pending', label: 'Waiting for the IRN' },
];

/** Refused first (they need a person), then the oldest. */
const inOrder = (rows: readonly EInvoiceEntry[]) =>
  [...rows].sort(
    (a, b) =>
      Number(irpOf(b).status === 'failed') - Number(irpOf(a).status === 'failed') ||
      Date.parse(a.invoice.issuedAt) - Date.parse(b.invoice.issuedAt),
  );

function QueueTable({ rows }: { rows: readonly EInvoiceEntry[] }) {
  return (
    <TableScroll label={`E-invoices: ${rows.length}`}>
      <table>
        <caption>E-invoices: {rows.length}</caption>
        <thead>
          <tr>
            <th scope="col">Invoice</th>
            <th scope="col">To</th>
            <th scope="col">State</th>
            <th scope="col">Attempts</th>
            <th scope="col" data-align="end">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {inOrder(rows).map((e) => {
            const status = EINVOICE_STATUS[irpOf(e).status];
            const reason = lastReason(e);
            const supplier = supplierLine(e);
            return (
              <tr key={e.invoice.id} data-slot="einvoice">
                <td>
                  <Link href={einvoiceHref(e.invoice.id)} className={ROW_LINK}>
                    {e.invoice.number}
                  </Link>
                  <p className={cn(HINT, 'mt-1')}>
                    {INVOICE_KIND[e.invoice.kind]} · issued {moment(e.invoice.issuedAt)}
                  </p>
                  {supplier ? (
                    <p className={cn(HINT, 'mt-1')} data-slot="supplier">
                      {supplier}
                    </p>
                  ) : null}
                </td>
                <td>
                  {e.invoice.recipientName ?? (
                    <code className={CODE}>{e.invoice.recipientRef}</code>
                  )}
                  <p className={cn(HINT, 'mt-1')}>GSTIN {e.invoice.recipientGstin ?? '—'}</p>
                </td>
                <td>
                  <Badge tone={status.tone}>{status.label}</Badge>
                  {reason ? <p className={cn(HINT, 'mt-1')}>{reason}</p> : null}
                </td>
                <td>
                  {e.attempts}
                  {e.nextAttemptAt ? (
                    <p className={cn(HINT, 'mt-1')}>Next {moment(e.nextAttemptAt)}</p>
                  ) : null}
                </td>
                <td data-align="end">{rupees(e.invoice.total.amountPaise)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

export default async function EInvoicesPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'payments:tax:read')) notFound();
  const query = await searchParams;
  const lookup = (one(query.invoice) ?? '').trim();
  if (INVOICE_ID.test(lookup)) redirect(einvoiceHref(lookup));
  const raw = one(query.status) ?? '';
  const status = isQueueStatus(raw) ? raw : undefined;
  const res = await payments(staff.token)
    .GET('/v1/einvoices', { params: { query: status ? { status } : {} } })
    .catch(() => null);
  const rows = res?.data?.einvoices ?? null;
  return (
    <Page>
      <OpsHead
        title="E-invoices"
        lede="Invoices to registered businesses, the platform’s own and those it issues for suppliers above the e-invoicing threshold, wait for their IRN from the IRP before they are sent. Outages are tried again by themselves; a refusal waits here until its cause is put right and it is sent again."
        counts={
          rows
            ? [
                {
                  key: 'failed',
                  value: rows.filter((r) => irpOf(r).status === 'failed').length,
                  label: 'refused',
                },
                {
                  key: 'pending',
                  value: rows.filter((r) => irpOf(r).status === 'pending').length,
                  label: 'waiting',
                },
              ]
            : []
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? (lookup ? 'form' : undefined)} />
      <ListCard
        id="queue"
        title="Queue"
        toolbar={
          <form
            method="get"
            aria-label="Filter e-invoices"
            className="flex w-full flex-wrap items-end gap-3"
          >
            <Select
              label="State"
              name="status"
              options={STATUS_OPTIONS}
              placeholder="Refused and waiting"
              defaultValue={status ?? ''}
              fieldClassName="w-full lg:w-64"
            />
            <Button type="submit">Filter</Button>
            {status ? (
              <Link href={EINVOICES} className={opsCta('ghost')}>
                Clear
              </Link>
            ) : null}
          </form>
        }
      >
        {rows === null ? (
          <div className="p-5">
            <ErrorState title="The queue did not load" body="Refresh the page in a moment." />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title="Nothing waiting"
            body="Every e-invoice has its IRN. A registered one is opened by its invoice ID below."
          />
        ) : (
          <QueueTable rows={rows} />
        )}
      </ListCard>
      <ListCard id="lookup" title="Open an invoice">
        <form
          method="get"
          aria-label="Open an invoice"
          className="flex flex-wrap items-end gap-3 p-5"
        >
          <Input
            label="Invoice ID"
            name="invoice"
            maxLength={40}
            pattern="inv_[0-9A-HJKMNP-TV-Z]{26}"
            required
            hint="Its IRN, and cancelling it within 24 hours of registration."
          />
          <Button type="submit" variant="secondary">
            Open
          </Button>
        </form>
      </ListCard>
    </Page>
  );
}
