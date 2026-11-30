// Payment recoveries (marketplace-orders.md §11, plan TD-07): paid orders whose stock had
// gone when the payment arrived, and payments an order cannot take. Those that need a person come
// first; Ops close one in review with what was done. In the admin's look (TF-UI-40).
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
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Select,
  TableScroll,
  TextArea,
} from '../../../../components/kit';
import {
  isRecoveryStatus,
  RECOVERY_STATUS,
  recoveryRow,
  type RecoveryRow,
  type RecoveryStatus,
} from '../../../../lib/checkout-recoveries';
import { can, coreApi, requireStaff, type Staff } from '../../../../lib/server';
import { closeRecovery } from './actions';

export const metadata: Metadata = { title: 'Payment recoveries' };

const PAGE = '/marketplace/recoveries';
const STATUS_OPTIONS = Object.entries(RECOVERY_STATUS).map(([value, s]) => ({
  value,
  label: s.label,
}));

async function recoveries(staff: Staff, status: RecoveryStatus | undefined) {
  const res = await coreApi(staff.token)
    .GET('/admin/seller-orders/recoveries', {
      params: { query: status ? { status } : {} },
    })
    .catch(() => null);
  return res?.data ? res.data.recoveries : null;
}

function CloseForm({ row }: { row: RecoveryRow }) {
  return (
    <form action={closeRecovery} className="mt-2 flex flex-col items-start gap-2">
      <input type="hidden" name="orderId" value={row.orderId} />
      <input type="hidden" name="kind" value={row.kind} />
      <TextArea
        label="What was done"
        name="note"
        required
        minLength={3}
        maxLength={500}
        rows={2}
        fieldClassName="w-full"
      />
      <Button type="submit" variant="secondary">
        Close
      </Button>
    </form>
  );
}

function RecoveriesTable({ rows, mayClose }: { rows: RecoveryRow[]; mayClose: boolean }) {
  return (
    <TableScroll label={`Payment recoveries: ${rows.length}`}>
      <table>
        <caption>Payment recoveries: {rows.length}</caption>
        <thead>
          <tr>
            <th scope="col">Order</th>
            <th scope="col">Seller</th>
            <th scope="col">What happened</th>
            <th scope="col">State</th>
            <th scope="col" data-align="end">
              Amount
            </th>
            <th scope="col" data-align="end">
              Opened (IST)
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.orderId}:${r.kind}`} data-slot="recovery" data-kind={r.kind}>
              <td>
                <Link href={`/marketplace/orders/${r.orderId}`} className={ROW_LINK}>
                  <code className={CODE}>{r.orderId}</code>
                </Link>
                <p className={cn(HINT, 'mt-1')}>{r.orderStatus}</p>
              </td>
              <td>{r.seller}</td>
              <td>
                <p>{r.what}</p>
                {r.hold ? (
                  <p className={cn(HINT, 'mt-1')}>
                    Hold <code className={CODE}>{r.hold}</code>
                  </p>
                ) : null}
                {r.otherHolds.map((hold) => (
                  <p key={hold} className={cn(HINT, 'mt-1')}>
                    Also hold <code className={CODE}>{hold}</code>
                  </p>
                ))}
                {r.next ? <p className={cn(HINT, 'mt-1')}>{r.next}</p> : null}
                {r.note ? <p className={cn(HINT, 'mt-1')}>Ops’ note: {r.note}</p> : null}
                {r.closable && mayClose ? <CloseForm row={r} /> : null}
              </td>
              <td>
                <Badge tone={r.status.tone}>{r.status.label}</Badge>
                <p className={cn(HINT, 'mt-1')}>{r.tries}</p>
              </td>
              <td data-align="end">{r.amount}</td>
              <td data-align="end">
                {r.opened}
                {r.waiting ? <p className={cn(HINT, 'mt-1')}>Waiting {r.waiting}</p> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

export default async function RecoveriesPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'commerce:read')) notFound();
  const query = await searchParams;
  const raw = one(query.status) ?? '';
  const status = isRecoveryStatus(raw) ? raw : undefined;
  const listed = await recoveries(staff, status);
  const now = new Date();
  const rows = listed?.map((r) => recoveryRow(r, now)) ?? null;
  return (
    <Page>
      <OpsHead
        title="Payment recoveries"
        lede="Paid orders the system could not fulfil as paid: the stock had gone when the payment arrived, or Payments holds money an order cannot take. The system cancels and refunds a short order by itself; what it could not do waits here for a person."
        counts={
          listed
            ? [
                {
                  key: 'review',
                  value: listed.filter((r) => r.status === 'review').length,
                  label: 'need a person',
                },
              ]
            : []
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard
        id="recoveries"
        title="Recoveries"
        toolbar={
          <form
            method="get"
            aria-label="Filter payment recoveries"
            className="flex w-full flex-wrap items-end gap-3"
          >
            <Select
              label="State"
              name="status"
              options={STATUS_OPTIONS}
              placeholder="Every state"
              defaultValue={status ?? ''}
              fieldClassName="w-full lg:w-64"
            />
            <Button type="submit">Filter</Button>
            {status ? (
              <Link href={PAGE} className={opsCta('ghost')}>
                Clear
              </Link>
            ) : null}
            <Link href="/marketplace" className={opsCta('ghost')}>
              Marketplace orders
            </Link>
          </form>
        }
      >
        {rows === null ? (
          <div className="p-5">
            <ErrorState title="Recoveries did not load" body="Refresh the page in a moment." />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title="Nothing to recover"
            body={
              status
                ? 'No recovery is in this state. Clear the filter to see them all.'
                : 'A recovery appears here when a payment arrives for stock that has gone, or for an order that cannot take it.'
            }
          />
        ) : (
          <RecoveriesTable rows={rows} mayClose={can(staff, 'commerce:manage')} />
        )}
      </ListCard>
    </Page>
  );
}
