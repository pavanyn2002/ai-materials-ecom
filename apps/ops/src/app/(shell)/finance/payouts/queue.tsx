'use client';
import Link from 'next/link';
import {
  CODE,
  DecisionStep,
  Facts,
  HINT,
  Muted,
  ROW_LINK,
  STEP_FORM,
} from '../../../../components/ds';
import {
  Badge,
  Button,
  EmptyState,
  TextArea,
  type Column,
  type Tone,
} from '../../../../components/kit';
import { NameOrId } from '../../../../components/person';
import { WorkQueue, type QueueView } from '../../../../components/work-queue';
import type { CsvColumn } from '../../../../lib/csv';
import type { RetryAction } from '../../../../lib/finance';
import { approvePayoutRetry, rejectPayoutRetry, requestPayoutRetry } from './actions';

export interface PayoutRow {
  id: string;
  status: string;
  statusLabel: string;
  tone: Tone;
  holdId: string;
  payeeRef: string;
  /** The payee's legal name where the page could read it; null: the id is shown (FI-07). */
  payeeName: string | null;
  payeeKind: string;
  amount: string;
  attempts: number;
  failureCode: string | null;
  /** Why the last instruction did not go through, or why the payout waits for its payee. */
  lastError: string | null;
  /** SVC-8: one Finance person asks to retry, a second approves. */
  retry: RetryAction;
  retryRequestedBy: string | null;
  retryRequestedByName: string | null;
  retryRequested: string | null;
  transferRef: string | null;
  /** The bank's own reference for the credit, where the aggregator reported one (FG-12 M3). */
  utr: string | null;
  created: string;
  settled: string | null;
}

const columns: Column<PayoutRow>[] = [
  {
    key: 'status',
    header: 'State',
    render: (row) => <Badge tone={row.tone}>{row.statusLabel}</Badge>,
    width: '13rem',
  },
  {
    key: 'payee',
    header: 'Payee',
    render: (row) => <NameOrId id={row.payeeRef} name={row.payeeName} />,
  },
  { key: 'reason', header: 'Failure', render: (row) => row.failureCode ?? '—' },
  { key: 'created', header: 'Created', render: (row) => row.created, width: '11rem' },
  { key: 'amount', header: 'Amount', render: (row) => row.amount, align: 'end', width: '9rem' },
];

const csv: CsvColumn<PayoutRow>[] = [
  { header: 'Payout', value: (row) => row.id },
  { header: 'State', value: (row) => row.statusLabel },
  { header: 'Payee', value: (row) => row.payeeRef },
  { header: 'Payee name', value: (row) => row.payeeName },
  { header: 'Payee kind', value: (row) => row.payeeKind },
  { header: 'Hold', value: (row) => row.holdId },
  { header: 'Amount', value: (row) => row.amount },
  { header: 'Attempts', value: (row) => row.attempts },
  { header: 'Failure', value: (row) => row.failureCode },
  { header: 'Retry asked by', value: (row) => row.retryRequestedBy },
  { header: 'Transfer', value: (row) => row.transferRef },
  { header: 'UTR', value: (row) => row.utr },
  { header: 'Created', value: (row) => row.created },
  { header: 'Settled', value: (row) => row.settled },
];

const byStatus = (key: string, label: string): QueueView<PayoutRow> => ({
  key,
  label,
  matches: (row) => row.status === key,
});

const views: QueueView<PayoutRow>[] = [
  byStatus('failed', 'Failed'),
  { key: 'retry', label: 'Retry asked', matches: (row) => row.retryRequestedBy !== null },
  byStatus('pending', 'Pending'),
  byStatus('instructed', 'Sent to the aggregator'),
  byStatus('settled', 'Settled'),
  { key: 'all', label: 'All', matches: () => true },
];

/** Ask for a retry, or decide on one someone else asked for; never one's own (SVC-8). */
function Retry({ row }: { row: PayoutRow }) {
  if (row.retry === 'ask') {
    return (
      <form
        data-ds
        action={requestPayoutRetry}
        className="flex flex-col items-start gap-3 border-t border-border pt-4"
      >
        <input type="hidden" name="payoutId" value={row.id} />
        <p className={HINT}>
          Another Finance person approves the retry before the money is sent again.
        </p>
        <Button type="submit">Ask for a retry</Button>
      </form>
    );
  }
  if (row.retry === 'own') {
    return (
      <div data-ds className="flex flex-col items-start gap-3 border-t border-border pt-4">
        <p className="text-sm leading-relaxed text-ink" role="note">
          <Badge tone="info">Waiting for another person</Badge> You asked for this retry, so someone
          else in Finance approves or declines it.
        </p>
        <form action={rejectPayoutRetry}>
          <input type="hidden" name="payoutId" value={row.id} />
          <input type="hidden" name="note" value="Withdrawn by the person who asked." />
          <Button type="submit" variant="secondary">
            Withdraw my request
          </Button>
        </form>
      </div>
    );
  }
  if (row.retry === 'view') {
    return (
      <div data-ds>
        <Muted>A retry is waiting for Finance to approve it.</Muted>
      </div>
    );
  }
  if (row.retry !== 'decide') return null;
  return (
    <>
      <DecisionStep
        id="retry-approve-title"
        title="Approve the retry"
        hint={
          <>
            Asked by{' '}
            {row.retryRequestedBy ? (
              <NameOrId id={row.retryRequestedBy} name={row.retryRequestedByName} />
            ) : (
              'someone in Finance'
            )}
            {row.retryRequested ? `, ${row.retryRequested}` : ''}. The payout is sent to the payee
            again through the aggregator.
          </>
        }
      >
        <form action={approvePayoutRetry}>
          <input type="hidden" name="payoutId" value={row.id} />
          <Button type="submit">Approve and send again</Button>
        </form>
      </DecisionStep>
      <DecisionStep id="retry-reject-title" title="Decline">
        <form action={rejectPayoutRetry} className={STEP_FORM}>
          <input type="hidden" name="payoutId" value={row.id} />
          <TextArea
            label="Why"
            name="note"
            required
            minLength={3}
            maxLength={500}
            rows={3}
            fieldClassName="w-full"
          />
          <Button type="submit" variant="secondary">
            Decline
          </Button>
        </form>
      </DecisionStep>
    </>
  );
}

function Preview({ row }: { row: PayoutRow }) {
  return (
    <>
      <Facts
        className="sm:grid-cols-1"
        items={[
          { key: 'state', label: 'State', value: row.statusLabel },
          { key: 'amount', label: 'Amount', value: row.amount },
          {
            key: 'payee',
            label: 'Payee',
            value: (
              <>
                <NameOrId id={row.payeeRef} name={row.payeeName} /> ({row.payeeKind})
              </>
            ),
          },
          {
            key: 'hold',
            label: 'Hold',
            value: (
              <Link href={`/finance/holds/${row.holdId}`} className={ROW_LINK}>
                <code className={CODE}>{row.holdId}</code>
              </Link>
            ),
          },
          { key: 'attempts', label: 'Attempts', value: row.attempts },
          ...(row.failureCode
            ? [{ key: 'failure', label: 'Failure', value: row.failureCode }]
            : []),
          ...(row.lastError && row.status !== 'settled'
            ? [{ key: 'problem', label: 'Last problem', value: row.lastError }]
            : []),
          {
            key: 'transfer',
            label: 'Transfer',
            value: row.transferRef ? <code className={CODE}>{row.transferRef}</code> : '—',
          },
          {
            key: 'utr',
            label: 'UTR',
            value: row.utr ? <code className={CODE}>{row.utr}</code> : '—',
          },
          { key: 'settled', label: 'Settled', value: row.settled ?? '—' },
        ]}
      />
      <Retry key={row.id} row={row} />
    </>
  );
}

export function PayoutsQueue({ rows }: { rows: PayoutRow[] }) {
  return (
    <WorkQueue
      title="Payouts"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      views={views}
      bulk={{ csv }}
      empty={<EmptyState title="No payouts here" body="Try another view or clear the filter." />}
      preview={(row) => <Preview row={row} />}
    />
  );
}
