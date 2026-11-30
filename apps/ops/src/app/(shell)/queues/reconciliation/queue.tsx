'use client';
import Link from 'next/link';
import {
  CHECK,
  CHECK_BOX,
  CODE,
  DecisionStep,
  FIELDSET,
  Facts,
  HINT,
  LEGEND,
  STEP_FORM,
  TEXT_LINK,
} from '../../../../components/ds';
import {
  Badge,
  Button,
  EmptyState,
  Select,
  SlaBadge,
  TextArea,
  type Column,
  type SelectOption,
  type SlaState,
} from '../../../../components/kit';
import { WorkQueue, type QueueView } from '../../../../components/work-queue';
import type { CsvColumn } from '../../../../lib/csv';
import { resolveBreak } from './actions';

export interface BreakRow {
  id: string;
  kind: string;
  amount: string;
  ref: string;
  holdId: string | null;
  note: string | null;
  createdAt: string;
  sla: { state: SlaState; label: string };
}

const KIND_LABEL: Record<string, string> = {
  AMOUNT_MISMATCH: 'Amount mismatch',
  AMOUNT_DIFFERS: 'Amount differs',
  MISSING_IN_LEDGER: 'Missing in ledger',
  MISSING_IN_REPORT: 'Missing in report',
  DUPLICATE_PAYMENT: 'Duplicate payment',
  LATE_PAYMENT: 'Late payment',
  ESCROW_BALANCE: 'Escrow balance',
  TRIAL_BALANCE: 'Trial balance',
  // A payout pending a day, usually waiting for its payee's account (payments-ledger.md §4.3).
  PAYOUT_WAITING: 'Payout waiting',
  // A release named a withholding head Payments cannot post: held, never posted (R3-17).
  WITHHOLDING_HEAD_UNKNOWN: 'Withholding head unknown',
  // A payee's year by head disagrees with its TDS/TCS year totals after a recompute (R3-17).
  WITHHOLDING_TOTALS_DIFFER: 'Withholding totals differ',
  // A s.9(5) invoice's levy disagrees with its release's levy_payable postings (R3-16).
  LEVY_POSTING_DIFFERS: 'Levy posting differs',
};
const label = (kind: string) => KIND_LABEL[kind] ?? kind;

const columns: Column<BreakRow>[] = [
  {
    key: 'sla',
    header: 'SLA',
    render: (row) => <SlaBadge state={row.sla.state} due={row.sla.label} />,
    width: '11rem',
  },
  { key: 'kind', header: 'Break', render: (row) => <strong>{label(row.kind)}</strong> },
  { key: 'ref', header: 'Reference', render: (row) => <code className={CODE}>{row.ref}</code> },
  { key: 'amount', header: 'Amount', render: (row) => row.amount, align: 'end', width: '9rem' },
];

const csv: CsvColumn<BreakRow>[] = [
  { header: 'Break', value: (row) => row.id },
  { header: 'Kind', value: (row) => label(row.kind) },
  { header: 'Reference', value: (row) => row.ref },
  { header: 'Amount', value: (row) => row.amount },
  { header: 'Hold', value: (row) => row.holdId },
  { header: 'Opened', value: (row) => row.createdAt },
  { header: 'SLA', value: (row) => row.sla.label },
  { header: 'What we know', value: (row) => row.note },
];

const views: QueueView<BreakRow>[] = [
  { key: 'all', label: 'All open', matches: () => true },
  { key: 'breached', label: 'Past SLA', matches: (row) => row.sla.state === 'breached' },
  {
    key: 'payments',
    label: 'Payments vs ledger',
    matches: (row) => row.kind !== 'TRIAL_BALANCE' && row.kind !== 'ESCROW_BALANCE',
  },
  {
    key: 'books',
    label: 'Balances',
    matches: (row) => row.kind === 'TRIAL_BALANCE' || row.kind === 'ESCROW_BALANCE',
  },
];

/** F2: clear a break in words, or write it off against an approved write-off entry. */
function ResolveForm({ row, writeOffs }: { row: BreakRow; writeOffs: SelectOption[] }) {
  return (
    <DecisionStep
      id="resolve-break-title"
      title="Clear this break"
      hint="Explain what happened, or write the amount off against an approved write-off entry. Recorded with your name."
    >
      <form action={resolveBreak} className={STEP_FORM}>
        <input type="hidden" name="breakId" value={row.id} />
        <fieldset className={FIELDSET}>
          <legend className={LEGEND}>How</legend>
          <label className={CHECK}>
            <input
              type="radio"
              name="action"
              value="explain"
              className={CHECK_BOX}
              required
              defaultChecked
            />
            <span>Explain</span>
          </label>
          <label className={CHECK}>
            <input type="radio" name="action" value="write_off" className={CHECK_BOX} />
            <span>Write off</span>
          </label>
        </fieldset>
        <TextArea
          label="Explanation"
          name="note"
          required
          minLength={3}
          maxLength={1000}
          rows={3}
          fieldClassName="w-full"
        />
        <Select
          label="Write-off entry (for a write-off)"
          name="entryId"
          placeholder={writeOffs.length > 0 ? 'Choose an approved entry' : 'No approved write-offs'}
          options={writeOffs}
          fieldClassName="w-full"
        />
        <p className={HINT}>
          No entry yet?{' '}
          <Link href="/finance/entries" className={TEXT_LINK}>
            Propose a write-off in Manual entries
          </Link>
          ; another Finance person approves it, then it can be chosen here.
        </p>
        <Button type="submit">Clear break</Button>
      </form>
    </DecisionStep>
  );
}

function Preview({
  row,
  canResolve,
  writeOffs,
}: {
  row: BreakRow;
  canResolve: boolean;
  writeOffs: SelectOption[];
}) {
  return (
    <>
      <Facts
        className="sm:grid-cols-1"
        items={[
          {
            key: 'break',
            label: 'Break',
            value: (
              <Badge tone={row.sla.state === 'breached' ? 'danger' : 'warning'}>
                {label(row.kind)}
              </Badge>
            ),
          },
          { key: 'amount', label: 'Amount', value: row.amount },
          { key: 'ref', label: 'Reference', value: <code className={CODE}>{row.ref}</code> },
          ...(row.holdId
            ? [{ key: 'hold', label: 'Hold', value: <code className={CODE}>{row.holdId}</code> }]
            : []),
          { key: 'opened', label: 'Opened', value: row.createdAt },
          { key: 'note', label: 'What we know', value: row.note ?? '—' },
        ]}
      />
      {canResolve && <ResolveForm key={row.id} row={row} writeOffs={writeOffs} />}
    </>
  );
}

export function ReconciliationQueue({
  rows,
  canResolve,
  writeOffs,
}: {
  rows: BreakRow[];
  canResolve: boolean;
  writeOffs: SelectOption[];
}) {
  return (
    <WorkQueue
      title="Reconciliation breaks"
      columns={columns}
      rows={rows}
      getRowId={(row) => row.id}
      views={views}
      bulk={{ csv }}
      empty={
        <EmptyState
          title="Books agree"
          body="No open reconciliation breaks. New ones appear after the 06:30 run."
        />
      }
      preview={(row) => <Preview row={row} canResolve={canResolve} writeOffs={writeOffs} />}
    />
  );
}
