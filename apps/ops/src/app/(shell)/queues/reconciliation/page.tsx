import { formatInr, Money } from '@platform/kernel';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Muted, OpsHead, Page } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Button, Card, Input, TableScroll } from '../../../../components/kit';
import { NameOrId } from '../../../../components/person';
import { istDay } from '../../../../lib/finance';
import { rupees } from '../../../../lib/money';
import { calendarDay } from '../../../../lib/orders';
import type { Names } from '../../../../lib/people';
import { can, payments, requireStaff, type Staff } from '../../../../lib/server';
import { peopleNames } from '../../../../lib/staff-names';
import { importSettlement, runReconciliation } from './actions';
import { ReconciliationQueue, type BreakRow } from './queue';

export const metadata: Metadata = { title: 'Reconciliation breaks' };

/** Finance resolves a break within three days or it escalates (payments-ledger.md §10). */
const SLA_MS = 72 * 60 * 60_000;
const AT_RISK_MS = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;

function sla(createdAt: Date, now: Date): BreakRow['sla'] {
  const left = createdAt.getTime() + SLA_MS - now.getTime();
  const hours = Math.max(1, Math.round(Math.abs(left) / HOUR));
  if (left < 0) return { state: 'breached', label: `${hours}h over` };
  return { state: left < AT_RISK_MS ? 'at_risk' : 'on_track', label: `${hours}h left` };
}

const dateTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

/** How many of the latest runs the page lists. */
const LATEST_RUNS = 10;

/** Approved write-off entries (F11) a break can be written off against, newest first. */
async function writeOffs(staff: Staff) {
  if (!can(staff, 'finance:reconciliation:resolve') || !can(staff, 'ledger:entry:read')) return [];
  const res = await payments(staff.token).GET('/v1/ledger/manual-entries', {
    params: { query: { status: 'approved' } },
  });
  if (!res.data) throw new Error(`manual entries: HTTP ${res.response.status}`);
  return res.data.manualEntries.flatMap((entry) =>
    entry.kind === 'write_off' && entry.entryId
      ? [{ value: entry.entryId, label: `${entry.description} (${entry.entryId})` }]
      : [],
  );
}

function RunsTable({ runs, names }: { runs: Run[]; names: Names }) {
  if (runs.length === 0) return <Muted className="px-5 py-4">No runs yet.</Muted>;
  return (
    <TableScroll label="Latest reconciliation runs">
      <table>
        <caption className="sr-only">Latest reconciliation runs</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col" data-align="end">
              Ledger: funds at the aggregator
            </th>
            <th scope="col" data-align="end">
              Aggregator’s escrow balance
            </th>
            <th scope="col" data-align="end">
              Trial balance
            </th>
            <th scope="col" data-align="end">
              Breaks found
            </th>
            <th scope="col">Run by</th>
            <th scope="col">Finished</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr key={run.id}>
              <td>{calendarDay(run.runDate)}</td>
              <td data-align="end">{rupees(run.ledgerFundsAtPa.amountPaise)}</td>
              <td data-align="end">
                {run.paEscrowBalance ? rupees(run.paEscrowBalance.amountPaise) : 'Not reported'}
              </td>
              <td data-align="end">{rupees(run.trialBalancePaise)}</td>
              <td data-align="end">{run.breaksFound}</td>
              <td>
                <NameOrId id={run.startedBy} name={names.get(run.startedBy)} />
              </td>
              <td>{dateTime.format(new Date(run.finishedAt))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

type Run = {
  id: string;
  runDate: string;
  ledgerFundsAtPa: { amountPaise: string };
  paEscrowBalance: { amountPaise: string } | null;
  trialBalancePaise: string;
  breaksFound: number;
  startedBy: string;
  finishedAt: string;
};

function RunForms({ staff, now }: { staff: Staff; now: Date }) {
  const today = istDay(now);
  const yesterday = istDay(now, -1);
  const canRun = can(staff, 'finance:reconciliation:run');
  const canImport = can(staff, 'finance:settlement:import');
  if (!canRun && !canImport) return null;
  return (
    <Card
      title="Run"
      description="Each runs every day at 06:00 and 06:30 India time; run one again here after a fix."
    >
      <div className="flex flex-col gap-5">
        {canImport && (
          <form
            action={importSettlement}
            className="flex flex-wrap items-end gap-3"
            aria-label="Import a settlement report"
          >
            <Input
              name="reportDate"
              type="date"
              required
              label="Settlement report for"
              defaultValue={yesterday}
              max={today}
              fieldClassName="w-full sm:w-56"
            />
            <Button type="submit" variant="secondary">
              Import report
            </Button>
          </form>
        )}
        {canRun && (
          <form
            action={runReconciliation}
            className="flex flex-wrap items-end gap-3"
            aria-label="Run reconciliation"
          >
            <Input
              name="runDate"
              type="date"
              required
              label="Reconcile the day"
              defaultValue={today}
              max={today}
              fieldClassName="w-full sm:w-56"
            />
            <Button type="submit">Run reconciliation</Button>
          </form>
        )}
      </div>
    </Card>
  );
}

export default async function ReconciliationPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'finance:reconciliation:read')) notFound();
  const query = await searchParams;
  const api = payments(staff.token);
  const [res, runs, entries] = await Promise.all([
    api.GET('/v1/reconciliation/breaks', { params: { query: { status: 'open' } } }),
    api.GET('/v1/reconciliation/runs'),
    writeOffs(staff),
  ]);
  if (!res.data) throw new Error(`breaks: HTTP ${res.response.status}`);
  if (!runs.data) throw new Error(`runs: HTTP ${runs.response.status}`);
  const latestRuns = runs.data.runs.slice(0, LATEST_RUNS);
  // Who started each run, by name where the viewer may read names (FI-15); it never rejects.
  const names = await peopleNames(
    staff,
    latestRuns.map((r) => r.startedBy),
  );
  const now = new Date();
  const rows: BreakRow[] = res.data.breaks
    .map((b) => ({
      id: b.id,
      kind: b.kind,
      amount: formatInr(Money.ofPaise(BigInt(b.amount.amountPaise))),
      ref: b.providerRef ?? b.ledgerRef ?? b.holdId ?? b.id,
      holdId: b.holdId,
      note: b.note,
      createdAt: dateTime.format(new Date(b.createdAt)),
      sla: sla(new Date(b.createdAt), now),
      opened: new Date(b.createdAt).getTime(),
    }))
    // Oldest first: the closest to breaching is at the top.
    .sort((a, b) => a.opened - b.opened)
    .map(({ opened: _opened, ...row }) => row);
  return (
    <Page>
      <OpsHead
        title="Reconciliation breaks"
        lede="Where the books and the payment aggregator disagree. Oldest first."
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ReconciliationQueue
        rows={rows}
        canResolve={can(staff, 'finance:reconciliation:resolve')}
        writeOffs={entries}
      />
      {/* Running it again beside the latest runs; one column until a wide screen. */}
      <div className="grid min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <RunForms staff={staff} now={now} />
        <Card title="Latest runs" flush>
          <RunsTable runs={latestRuns} names={names} />
        </Card>
      </div>
    </Page>
  );
}
