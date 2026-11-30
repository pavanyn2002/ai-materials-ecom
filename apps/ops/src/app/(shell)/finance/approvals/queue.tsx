'use client';
import Link from 'next/link';
import { CODE, DecisionStep, Facts, Muted, ROW_LINK, STEP_FORM } from '../../../../components/ds';
import { EntryLines, type EntryLineView } from '../../../../components/entry-lines';
import { Badge, Button, EmptyState, TextArea, type Column } from '../../../../components/kit';
import { WorkQueue, type QueueView } from '../../../../components/work-queue';
import type { CsvColumn } from '../../../../lib/csv';
import type { Approval } from '../../../../lib/finance';
import { approveEntry, approveRefund, rejectEntry, rejectRefund } from './actions';

export interface ApprovalRow {
  id: string;
  type: 'refund' | 'entry';
  what: string;
  amount: string;
  detail: string;
  holdId: string | null;
  requestedBy: string;
  /** The asker's name, for viewers who may read the staff list; else their id is shown. */
  requestedByName?: string | undefined;
  requestedAt: string;
  requested: string;
  approval: Approval;
  lines: EntryLineView[];
}

const STATE: Record<Approval, { label: string; tone: 'warning' | 'neutral' | 'info' }> = {
  decide: { label: 'For you to decide', tone: 'warning' },
  own: { label: 'Waiting for another person', tone: 'info' },
  view: { label: 'Waiting for Finance', tone: 'neutral' },
};

const columns: Column<ApprovalRow>[] = [
  {
    key: 'state',
    header: 'State',
    render: (row) => <Badge tone={STATE[row.approval].tone}>{STATE[row.approval].label}</Badge>,
    width: '14rem',
  },
  { key: 'what', header: 'What', render: (row) => <strong>{row.what}</strong> },
  { key: 'detail', header: 'Reason', render: (row) => row.detail },
  { key: 'requested', header: 'Asked', render: (row) => row.requested, width: '11rem' },
  { key: 'amount', header: 'Amount', render: (row) => row.amount, align: 'end', width: '9rem' },
];

const csv: CsvColumn<ApprovalRow>[] = [
  { header: 'Id', value: (row) => row.id },
  { header: 'What', value: (row) => row.what },
  { header: 'Amount', value: (row) => row.amount },
  { header: 'Reason', value: (row) => row.detail },
  { header: 'Hold', value: (row) => row.holdId },
  { header: 'Asked by', value: (row) => row.requestedByName ?? row.requestedBy },
  { header: 'Asked', value: (row) => row.requested },
  { header: 'State', value: (row) => STATE[row.approval].label },
];

const views: QueueView<ApprovalRow>[] = [
  { key: 'all', label: 'All waiting', matches: () => true },
  { key: 'decide', label: 'For me to decide', matches: (row) => row.approval === 'decide' },
  { key: 'refunds', label: 'Refunds', matches: (row) => row.type === 'refund' },
  { key: 'entries', label: 'Manual entries', matches: (row) => row.type === 'entry' },
  { key: 'mine', label: 'Asked by me', matches: (row) => row.approval === 'own' },
];

function Decide({ row }: { row: ApprovalRow }) {
  const idName = row.type === 'refund' ? 'refundId' : 'manualEntryId';
  const approve = row.type === 'refund' ? approveRefund : approveEntry;
  const reject = row.type === 'refund' ? rejectRefund : rejectEntry;
  return (
    <>
      <DecisionStep
        id="approve-title"
        title="Approve"
        hint={
          row.type === 'refund'
            ? 'The refund goes to the customer’s payment method through the aggregator.'
            : 'The entry posts to the ledger as shown.'
        }
      >
        <form action={approve}>
          <input type="hidden" name={idName} value={row.id} />
          <Button type="submit">Approve</Button>
        </form>
      </DecisionStep>
      <DecisionStep id="reject-title" title="Reject">
        <form action={reject} className={STEP_FORM}>
          <input type="hidden" name={idName} value={row.id} />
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
            Reject
          </Button>
        </form>
      </DecisionStep>
    </>
  );
}

function Preview({ row }: { row: ApprovalRow }) {
  return (
    <>
      <Facts
        className="sm:grid-cols-1"
        items={[
          { key: 'what', label: 'What', value: row.what },
          { key: 'amount', label: 'Amount', value: row.amount },
          { key: 'reason', label: 'Reason', value: row.detail },
          ...(row.holdId
            ? [
                {
                  key: 'hold',
                  label: 'Hold',
                  value: (
                    <Link href={`/finance/holds/${row.holdId}`} className={ROW_LINK}>
                      <code className={CODE}>{row.holdId}</code>
                    </Link>
                  ),
                },
              ]
            : []),
          {
            key: 'by',
            label: 'Asked by',
            value: row.requestedByName ? (
              <span title={row.requestedBy}>{row.requestedByName}</span>
            ) : (
              <code className={CODE}>{row.requestedBy}</code>
            ),
          },
          { key: 'asked', label: 'Asked', value: row.requested },
        ]}
      />
      {row.lines.length > 0 && <EntryLines lines={row.lines} caption={`Lines of ${row.id}`} />}
      {row.approval === 'decide' && <Decide key={row.id} row={row} />}
      {row.approval === 'own' && (
        <p data-ds className="text-sm leading-relaxed text-ink" role="note">
          <Badge tone="info">Waiting for another person</Badge> You asked for this, so someone else
          in Finance approves or rejects it.
        </p>
      )}
      {row.approval === 'view' && (
        <div data-ds>
          <Muted>Your role can see this but not decide on it.</Muted>
        </div>
      )}
    </>
  );
}

export function ApprovalsQueue({ rows }: { rows: ApprovalRow[] }) {
  return (
    <WorkQueue
      title="Approvals"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      views={views}
      bulk={{ csv }}
      empty={
        <EmptyState
          title="Nothing waiting"
          body="No refund or manual entry is waiting for a second person."
        />
      }
      preview={(row) => <Preview row={row} />}
    />
  );
}
