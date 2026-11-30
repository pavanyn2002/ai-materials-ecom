// Suppliers' performance corrections (docs/design/supplier-statements.md S10; plan TD-18): a
// supplier asked that one order be left out of one figure, with its reason. Ops read the order
// and the supplier's figures, then accept or reject once with a note. The order's own records are
// never edited here.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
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
  Button,
  EmptyState,
  ErrorState,
  Select,
  TableScroll,
  TextArea,
} from '../../../../components/kit';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import {
  CORRECTION_STATUS,
  METRIC_TITLE,
  type Correction,
} from '../../../../lib/supplier-performance';
import { decideCorrection } from './actions';

export const metadata: Metadata = { title: 'Performance corrections' };

const STATUSES = ['open', 'accepted', 'rejected'] as const;
const DECISIONS = [
  { value: 'accepted', label: 'Accept: leave the order out of this figure' },
  { value: 'rejected', label: 'Reject: the order still counts' },
];
const moment = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(iso));

function DecisionForm({ row }: { row: Correction }) {
  return (
    <form action={decideCorrection} className="mt-2 flex flex-col items-start gap-2">
      <input type="hidden" name="id" value={row.id} />
      <Select label="Decision" name="decision" options={DECISIONS} defaultValue="accepted" />
      <TextArea
        label="Why"
        name="note"
        required
        minLength={3}
        maxLength={500}
        rows={2}
        fieldClassName="w-full"
      />
      <Button type="submit" variant="secondary">
        Decide
      </Button>
    </form>
  );
}

export default async function CorrectionsPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const query = await searchParams;
  const raw = one(query.status);
  const status = STATUSES.find((s) => s === raw) ?? 'open';
  const res = await coreApi(staff.token)
    .GET('/admin/performance-corrections', { params: { query: { status } } })
    .catch(() => null);
  const rows = res?.data ? res.data.corrections : null;
  const mayDecide = can(staff, 'commerce:manage');
  return (
    <Page>
      <OpsHead
        title="Performance corrections"
        lede="A supplier asks that one order be left out of one of its performance figures, with its reason (the carrier was late, the site was closed). Check the order’s records, then accept or reject once. An accepted order is left out of that figure only and counted as corrected."
        counts={
          rows && status === 'open' ? [{ key: 'open', value: rows.length, label: 'waiting' }] : []
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard
        id="corrections"
        title="Corrections"
        toolbar={
          <nav aria-label="State" className="flex flex-wrap gap-2">
            {STATUSES.map((s) => (
              <Link
                key={s}
                href={`/marketplace/corrections?status=${s}`}
                className={opsCta(s === status ? 'outline' : 'ghost')}
                aria-current={s === status ? 'page' : undefined}
              >
                {CORRECTION_STATUS[s]}
              </Link>
            ))}
            <Link href="/marketplace" className={opsCta('ghost')}>
              Marketplace orders
            </Link>
          </nav>
        }
      >
        {rows === null ? (
          <div className="p-5">
            <ErrorState title="Corrections did not load" body="Refresh the page in a moment." />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState title="None" body="No correction is in this state." />
        ) : (
          <TableScroll label={`Corrections: ${rows.length}`}>
            <table>
              <caption>Corrections: {rows.length}</caption>
              <thead>
                <tr>
                  <th scope="col">Order</th>
                  <th scope="col">Supplier</th>
                  <th scope="col">Figure and reason</th>
                  <th scope="col" data-align="end">
                    Asked (IST)
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} data-slot="correction">
                    <td>
                      <Link href={`/marketplace/orders/${r.orderId}`} className={ROW_LINK}>
                        <code className={CODE}>{r.orderId}</code>
                      </Link>
                    </td>
                    <td>
                      <Link href={`/marketplace/suppliers/${r.sellerOrgId}`} className={ROW_LINK}>
                        Its account and figures
                      </Link>
                    </td>
                    <td>
                      <p>{METRIC_TITLE[r.metric]}</p>
                      <p className={cn(HINT, 'mt-1')}>The supplier says: {r.reason}</p>
                      <p className={cn(HINT, 'mt-1')}>
                        {CORRECTION_STATUS[r.status]}
                        {r.decisionNote ? `. ${r.decisionNote}` : ''}
                      </p>
                      {r.status === 'open' && mayDecide ? <DecisionForm row={r} /> : null}
                    </td>
                    <td data-align="end">{moment(r.requestedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
    </Page>
  );
}
