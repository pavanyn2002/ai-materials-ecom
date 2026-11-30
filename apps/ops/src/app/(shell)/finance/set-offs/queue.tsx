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
import { WorkQueue, type QueueView } from '../../../../components/work-queue';
import type { CsvColumn } from '../../../../lib/csv';
import type { WriteOffAction } from '../../../../lib/set-offs';
import { approveSetOffWriteOff, rejectSetOffWriteOff, requestSetOffWriteOff } from './actions';

export interface SetOffRow {
  id: string;
  status: string;
  statusLabel: string;
  tone: Tone;
  payeeRef: string;
  payeeKind: string;
  holdId: string;
  refundId: string;
  reason: string;
  amount: string;
  recovered: string;
  writtenOff: string;
  outstanding: string;
  /** Two Finance people write one off, as a payout retry (SVC-8). */
  writeOff: WriteOffAction;
  /** The write-off asked for or done, in words; null when neither. */
  writeOffState: string | null;
  writeOffRequestedBy: string | null;
  writeOffNote: string | null;
  created: string;
}

const columns: Column<SetOffRow>[] = [
  {
    key: 'status',
    header: 'State',
    render: (row) => <Badge tone={row.tone}>{row.statusLabel}</Badge>,
    width: '13rem',
  },
  {
    key: 'payee',
    header: 'Payee',
    render: (row) => <code className={CODE}>{row.payeeRef}</code>,
  },
  { key: 'reason', header: 'Why', render: (row) => row.reason },
  {
    key: 'writeOff',
    header: 'Write-off',
    render: (row) => (row.writeOffRequestedBy ? 'Asked' : '—'),
    width: '7rem',
  },
  { key: 'amount', header: 'Amount', render: (row) => row.amount, align: 'end', width: '9rem' },
  {
    key: 'outstanding',
    header: 'Still owed',
    render: (row) => row.outstanding,
    align: 'end',
    width: '9rem',
  },
];

const csv: CsvColumn<SetOffRow>[] = [
  { header: 'Set-off', value: (row) => row.id },
  { header: 'State', value: (row) => row.statusLabel },
  { header: 'Payee', value: (row) => row.payeeRef },
  { header: 'Payee kind', value: (row) => row.payeeKind },
  { header: 'Hold', value: (row) => row.holdId },
  { header: 'Refund', value: (row) => row.refundId },
  { header: 'Why', value: (row) => row.reason },
  { header: 'Amount', value: (row) => row.amount },
  { header: 'Recovered', value: (row) => row.recovered },
  { header: 'Written off', value: (row) => row.writtenOff },
  { header: 'Still owed', value: (row) => row.outstanding },
  { header: 'Write-off asked by', value: (row) => row.writeOffRequestedBy },
  { header: 'Created', value: (row) => row.created },
];

const views: QueueView<SetOffRow>[] = [
  { key: 'all', label: 'All', matches: () => true },
  { key: 'asked', label: 'Write-off asked', matches: (row) => row.writeOffRequestedBy !== null },
  {
    key: 'decide',
    label: 'For you to approve',
    matches: (row) => row.writeOff === 'decide',
  },
];

/** Ask to write off, or decide on a request someone else made; never one's own (SVC-8). */
function WriteOff({ row }: { row: SetOffRow }) {
  if (row.writeOff === 'ask') {
    return (
      <form
        data-ds
        action={requestSetOffWriteOff}
        className="flex flex-col items-start gap-3 border-t border-border pt-4"
      >
        <input type="hidden" name="setOffId" value={row.id} />
        <p className={HINT}>
          Write off the {row.outstanding} still owed when it cannot be recovered from the payee’s
          payouts. Another Finance person approves it.
        </p>
        <TextArea
          label="Why"
          name="note"
          required
          minLength={3}
          maxLength={500}
          rows={3}
          fieldClassName="w-full"
        />
        <Button type="submit">Ask to write off</Button>
      </form>
    );
  }
  if (row.writeOff === 'own') {
    return (
      <div data-ds className="flex flex-col items-start gap-3 border-t border-border pt-4">
        <p className="text-sm leading-relaxed text-ink" role="note">
          <Badge tone="info">Waiting for a second Finance person</Badge> You asked for this
          write-off, so someone else in Finance approves or declines it.
        </p>
        <form action={rejectSetOffWriteOff}>
          <input type="hidden" name="setOffId" value={row.id} />
          <input type="hidden" name="note" value="Withdrawn by the person who asked." />
          <Button type="submit" variant="secondary">
            Withdraw my request
          </Button>
        </form>
      </div>
    );
  }
  if (row.writeOff === 'view') {
    return (
      <div data-ds>
        <Muted>A write-off is waiting for a second Finance person to approve it.</Muted>
      </div>
    );
  }
  if (row.writeOff !== 'decide') return null;
  return (
    <>
      <DecisionStep
        id="write-off-approve-title"
        title="Approve the write-off"
        hint={
          <>
            Asked by <code className={CODE}>{row.writeOffRequestedBy}</code>
            {row.writeOffNote ? `: “${row.writeOffNote}”` : ''}. The {row.outstanding} still owed is
            written off and no longer taken from the payee’s payouts.
          </>
        }
      >
        <form action={approveSetOffWriteOff}>
          <input type="hidden" name="setOffId" value={row.id} />
          <Button type="submit">Approve and write off</Button>
        </form>
      </DecisionStep>
      <DecisionStep id="write-off-reject-title" title="Decline">
        <form action={rejectSetOffWriteOff} className={STEP_FORM}>
          <input type="hidden" name="setOffId" value={row.id} />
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

export function SetOffPreview({ row }: { row: SetOffRow }) {
  return (
    <>
      <Facts
        className="sm:grid-cols-1"
        items={[
          { key: 'state', label: 'State', value: row.statusLabel },
          {
            key: 'payee',
            label: 'Payee',
            value: (
              <>
                <code className={CODE}>{row.payeeRef}</code> ({row.payeeKind})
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
          {
            key: 'refund',
            label: 'Refund to the buyer',
            value: <code className={CODE}>{row.refundId}</code>,
          },
          { key: 'reason', label: 'Why', value: row.reason },
          { key: 'amount', label: 'Amount', value: row.amount },
          { key: 'recovered', label: 'Recovered', value: row.recovered },
          { key: 'writtenOff', label: 'Written off', value: row.writtenOff },
          { key: 'outstanding', label: 'Still owed', value: row.outstanding },
          ...(row.writeOffState
            ? [{ key: 'writeOff', label: 'Write-off', value: row.writeOffState }]
            : []),
          { key: 'created', label: 'Opened', value: row.created },
        ]}
      />
      <WriteOff key={row.id} row={row} />
    </>
  );
}

export function SetOffsQueue({ rows }: { rows: SetOffRow[] }) {
  return (
    <WorkQueue
      title="Set-offs"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      views={views}
      bulk={{ csv }}
      empty={<EmptyState title="No set-offs here" body="Try another status or clear the filter." />}
      preview={(row) => <SetOffPreview row={row} />}
    />
  );
}
