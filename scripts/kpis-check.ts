// `pnpm kpis:check [--day=YYYY-MM-DD]` (R1-46's verify, docs/design/kpis.md §2): local only. For an
// IST day (today by default), GMV and paying customers from the analytics sink, by kpisOf, against
// the ledger's captures that day (F1, payments-ledger.md §5). A duplicate or late payment posts F1
// as well, but is refunded at once with a break and raises no capture event: it is not GMV, so
// captures named by such a break are left out. Exits 1 when they differ.
import pg from 'pg';
import { kpisOf } from '../packages/analytics/src/index';
import { istDate } from '../packages/kernel/src/clock';
import { readSink } from './kpis-kit';
import { localAdminUrl } from './local-env';

const ADMIN_URL = localAdminUrl('kpis:check');
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const asked = /^--day=(\d{4}-\d{2}-\d{2})$/.exec(args[0] ?? '')?.[1];
// A day it cannot read is refused, never swapped for today: a clean match must be for the day asked.
if (args.length > 1 || (args.length === 1 && !asked)) {
  process.stderr.write('Usage: pnpm kpis:check [--day=YYYY-MM-DD]\n');
  process.exit(2);
}
const day = asked ?? istDate(new Date());

const LEDGER = `
  SELECT coalesce(sum(funds.amount_paise), 0)::text AS gmv_paise,
    count(DISTINCT held.party_ref)::int AS customers,
    count(*)::int AS captures
  FROM payments.journal_entries e
  JOIN payments.postings funds ON funds.entry_id = e.id AND funds.account_code = 'funds_at_pa'
  JOIN payments.postings held ON held.entry_id = e.id AND held.account_code = 'customer_holds'
  WHERE e.kind = 'capture'
    AND (e.effective_at AT TIME ZONE 'Asia/Kolkata')::date = $1::date
    AND NOT EXISTS (
      SELECT 1 FROM payments.reconciliation_breaks b
      WHERE b.ledger_ref = e.id AND b.kind IN ('DUPLICATE_PAYMENT', 'LATE_PAYMENT'))`;

async function main() {
  const { events } = readSink();
  const ofDay = events.filter((e) => istDate(new Date(e.at)) === day);
  const kpis = kpisOf(ofDay);
  const captures = new Set(ofDay.filter((e) => e.event === 'payment_captured').map((e) => e.id));

  const db = new pg.Client({ connectionString: ADMIN_URL });
  await db.connect();
  const ledger = await db
    .query<{ gmv_paise: string; customers: number; captures: number }>(LEDGER, [day])
    .finally(() => db.end());
  const row = ledger.rows[0]!;

  const lines = [
    ['GMV (paise)', String(kpis.gmvPaise), row.gmv_paise],
    ['Paying customers', String(kpis.transactingCustomers), String(row.customers)],
    ['Captures', String(captures.size), String(row.captures)],
  ];
  process.stdout.write(`KPIs for ${day} (IST): analytics events, then the ledger\n`);
  for (const [name, events, ledgerValue] of lines) {
    process.stdout.write(
      `  ${name!.padEnd(18)} ${events!.padStart(14)} ${ledgerValue!.padStart(14)}` +
        `${events === ledgerValue ? '' : '  MISMATCH'}\n`,
    );
  }
  if (lines.some(([, a, b]) => a !== b)) process.exit(1);
  if (row.captures === 0) process.stdout.write('No captures that day: nothing to compare.\n');
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : error}\n`);
  process.exit(1);
});
