// `pnpm kpis:load` (R1-46, docs/design/kpis.md §4): local only. Copies the analytics JSONL sink
// into the `analytics` database the local Metabase reads, once per event id, and recomputes the
// KPIs per IST day, week (from Monday, R2-69), month and over everything with kpisOf: the
// definitions infra/athena/kpis.sql mirrors in AWS. Metabase reads both tables as `metabase_ro`.
import pg from 'pg';
import {
  addDays,
  kpisOf,
  weekStart,
  type AnalyticsEvent,
  type Kpis,
} from '../packages/analytics/src/index';
import { istDate } from '../packages/kernel/src/clock';
import { ANALYTICS_DB, metabaseSecrets, READER, readSink } from './kpis-kit';
import { localAdminUrl } from './local-env';

const ADMIN_URL = localAdminUrl('kpis:load');
const BATCH = 500;

const EVENTS_TABLE = `
  CREATE TABLE IF NOT EXISTS events (
    id text PRIMARY KEY,
    event text NOT NULL,
    actor_type text NOT NULL,
    actor_id text,
    org text,
    props jsonb NOT NULL,
    at timestamptz NOT NULL,
    request_id text
  );
  CREATE INDEX IF NOT EXISTS events_event_at_idx ON events (event, at);`;

/** Derived, so rebuilt on every load: its columns always match kpisOf. */
const KPIS_TABLE = `
  DROP TABLE IF EXISTS kpis;
  CREATE TABLE kpis (
    period text NOT NULL CHECK (period IN ('day', 'week', 'month', 'all')),
    starts_on date NOT NULL,
    events integer NOT NULL,
    gmv_paise bigint NOT NULL,
    transacting_customers integer NOT NULL,
    leads integer NOT NULL,
    requests integer NOT NULL,
    inspections integer NOT NULL,
    contracts integer NOT NULL,
    on_time_milestone_rate double precision,
    dispatch_accept_minutes double precision,
    payout_hours double precision,
    materials_attach_rate double precision,
    tickets_per_100 double precision,
    marketplace_conversion double precision,
    accepted_on_time_rate double precision,
    delivered_on_time_rate double precision,
    unaccepted_per_100 double precision,
    platform_score_customers double precision,
    platform_score_vendors double precision,
    platform_ratings integer NOT NULL,
    samples_delivered integer NOT NULL,
    sample_conversion double precision,
    repeat_purchase_rate double precision,
    active_pro_accounts integer NOT NULL,
    promotion_cost_paise bigint NOT NULL,
    promoted_checkout_share double precision,
    promotion_uplift double precision,
    amc_renewals integer NOT NULL,
    amc_plans_ended integer NOT NULL,
    amc_renewal_rate double precision,
    pos_bills integer NOT NULL,
    pos_sellers integer NOT NULL,
    pos_adoption double precision,
    PRIMARY KEY (period, starts_on)
  );`;

/** The database and its read-only login, made once. */
async function provision(readerPassword: string) {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  try {
    const db = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [ANALYTICS_DB]);
    if (!db.rowCount) await admin.query(`CREATE DATABASE ${ANALYTICS_DB}`);
    const role = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [READER]);
    const verb = role.rowCount ? 'ALTER' : 'CREATE';
    await admin.query(
      `${verb} ROLE ${READER} LOGIN PASSWORD ${admin.escapeLiteral(readerPassword)}`,
    );
    await admin.query(`GRANT CONNECT ON DATABASE ${ANALYTICS_DB} TO ${READER}`);
  } finally {
    await admin.end();
  }
}

/** Inserts the sink's events; ones already loaded (same id: a redelivery or a rerun) are skipped. */
async function insertEvents(db: pg.Client, events: readonly AnalyticsEvent[]) {
  let inserted = 0;
  for (let i = 0; i < events.length; i += BATCH) {
    const batch = events.slice(i, i + BATCH);
    const values = batch.map(
      (_, row) => `(${Array.from({ length: 8 }, (__, col) => `$${row * 8 + col + 1}`).join(', ')})`,
    );
    const result = await db.query(
      `INSERT INTO events (id, event, actor_type, actor_id, org, props, at, request_id)
       VALUES ${values.join(', ')} ON CONFLICT (id) DO NOTHING`,
      batch.flatMap((e) => [
        e.id,
        e.event,
        e.actor.type,
        e.actor.id,
        e.org,
        JSON.stringify(e.props),
        e.at,
        e.requestId,
      ]),
    );
    inserted += result.rowCount ?? 0;
  }
  return inserted;
}

async function loadedEvents(db: pg.Client): Promise<AnalyticsEvent[]> {
  const { rows } = await db.query<{
    id: string;
    event: string;
    actor_type: AnalyticsEvent['actor']['type'];
    actor_id: string | null;
    org: string | null;
    props: AnalyticsEvent['props'];
    at: Date;
    request_id: string | null;
  }>('SELECT id, event, actor_type, actor_id, org, props, at, request_id FROM events');
  return rows.map((r) => ({
    id: r.id,
    event: r.event,
    actor: { type: r.actor_type, id: r.actor_id },
    org: r.org,
    props: r.props,
    at: r.at.toISOString(),
    requestId: r.request_id,
  }));
}

/** The first day of the month after an IST date's. */
const nextMonth = (day: string) => {
  const [year, month] = day.split('-').map(Number) as [number, number];
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
};

/**
 * Events grouped by IST day, week (from Monday) and month, and all together from the first day,
 * each with its window: its dates, `until` exclusive (kpis.md §1.1).
 */
function periods(events: readonly AnalyticsEvent[]) {
  const groups = new Map<string, AnalyticsEvent[]>();
  const add = (key: string, e: AnalyticsEvent) => {
    const group = groups.get(key);
    if (group) group.push(e);
    else groups.set(key, [e]);
  };
  for (const e of events) {
    const day = istDate(new Date(e.at));
    add(`day ${day}`, e);
    add(`week ${weekStart(day)}`, e);
    add(`month ${day.slice(0, 8)}01`, e);
  }
  const days = [...groups.keys()].filter((k) => k.startsWith('day ')).sort();
  const first = days[0]?.slice(4);
  const last = days[days.length - 1]?.slice(4);
  if (first) groups.set(`all ${first}`, [...events]);
  const untilOf: Record<string, (startsOn: string) => string> = {
    day: (startsOn) => addDays(startsOn, 1),
    week: (startsOn) => addDays(startsOn, 7),
    month: nextMonth,
    all: () => addDays(last ?? '', 1),
  };
  return [...groups].map(([key, group]) => {
    const [period, startsOn] = key.split(' ') as [string, string];
    return { period, window: { from: startsOn, until: untilOf[period]!(startsOn) }, events: group };
  });
}

/** R2-69's columns (kpis.md §1.1), in the table's order. */
const r2Columns = (k: Kpis) => [
  k.repeatPurchaseRate,
  k.activeProAccounts,
  k.promotionCostPaise,
  k.promotedCheckoutShare,
  k.promotionUplift,
  k.amcRenewals,
  k.amcPlansEnded,
  k.amcRenewalRate,
  k.posBills,
  k.posSellers,
  k.posAdoption,
];

async function writeKpis(db: pg.Client, events: readonly AnalyticsEvent[]) {
  const rows = periods(events);
  await db.query('BEGIN');
  try {
    await db.query(KPIS_TABLE);
    for (const { period, window, events: group } of rows) {
      // Each period's marketplace fulfilment finds its orders' other steps in all the events.
      const k = kpisOf(group, events, window);
      const values = [
        period,
        window.from,
        group.length,
        k.gmvPaise,
        k.transactingCustomers,
        k.funnel.leads,
        k.funnel.requests,
        k.funnel.inspections,
        k.funnel.contracts,
        k.onTimeMilestoneRate,
        k.dispatchAcceptMinutes,
        k.payoutHours,
        k.materialsAttachRate,
        k.ticketsPer100,
        k.marketplaceConversion,
        k.acceptedOnTimeRate,
        k.deliveredOnTimeRate,
        k.unacceptedPer100,
        k.platformScoreCustomers,
        k.platformScoreVendors,
        k.platformRatings,
        k.samplesDelivered,
        k.sampleConversion,
        ...r2Columns(k),
      ];
      const params = values.map((_, i) => `$${i + 1}`).join(', ');
      await db.query(`INSERT INTO kpis VALUES (${params})`, values);
    }
    await db.query(`GRANT USAGE ON SCHEMA public TO ${READER}`);
    await db.query(`GRANT SELECT ON events, kpis TO ${READER}`);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
  return rows.length;
}

async function main() {
  const { events, rejected, root } = readSink();
  await provision(metabaseSecrets().readerPassword);
  const url = new URL(ADMIN_URL);
  url.pathname = `/${ANALYTICS_DB}`;
  const db = new pg.Client({ connectionString: url.toString() });
  await db.connect();
  try {
    await db.query(EVENTS_TABLE);
    const inserted = await insertEvents(db, events);
    const loaded = await loadedEvents(db);
    const rows = await writeKpis(db, loaded);
    process.stdout.write(
      `Read ${events.length} events from ${root} (${rejected} unreadable); ${inserted} new, ` +
        `${loaded.length} loaded in all; ${rows} KPI rows.\n`,
    );
  } finally {
    await db.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : error}\n`);
  process.exit(1);
});
