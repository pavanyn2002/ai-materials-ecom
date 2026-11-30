// `pnpm kpis:metabase` (R1-46, docs/design/kpis.md §4): local only, after `pnpm kpis:load`. Sets
// up the local Metabase (`docker compose --profile kpis up -d`) through its API: the first admin,
// the `analytics` database as `metabase_ro`, one question per KPI in a "KPIs" collection, and the
// KPIs dashboard. Safe to rerun: it signs in again and updates what is there by name.
import { brand } from '../packages/brand-config/src/index';
import { ANALYTICS_DB, metabaseSecrets, READER } from './kpis-kit';
import { port } from './local-env';

const BASE = `http://localhost:${port('METABASE_PORT', 3010)}`;
const NAME = 'KPIs';
const percent = (column: string) => ({
  column_settings: { [JSON.stringify(['name', column])]: { number_style: 'percent' } },
});
const series = (x: string, ...y: string[]) => ({ 'graph.dimensions': [x], 'graph.metrics': y });

interface Question {
  name: string;
  /** The analytics events it counts (fromDomainEvent in packages/analytics). */
  description: string;
  display: 'line' | 'bar' | 'scalar' | 'table';
  sql: string;
  settings?: Record<string, unknown>;
  size: [number, number];
}

const monthly = (columns: string) =>
  `SELECT starts_on AS month, ${columns} FROM kpis WHERE period = 'month' ORDER BY month`;
const PROMOTION_COLUMNS =
  'promotion_cost_paise / 100.0 AS cost_rupees, promoted_checkout_share, promotion_uplift';
/** The last eight IST weeks (from Monday), the R2 exit criteria's trend window (R2-69). */
const weekly = (columns: string) =>
  `SELECT * FROM (SELECT starts_on AS week, ${columns} FROM kpis WHERE period = 'week'
     ORDER BY week DESC LIMIT 8) w ORDER BY week`;

const QUESTIONS: Question[] = [
  {
    name: 'GMV per day (₹)',
    description: 'payment_captured: captured paise per IST day; matches the ledger (kpis:check).',
    display: 'line',
    sql: `SELECT starts_on AS day, gmv_paise / 100.0 AS gmv_rupees FROM kpis WHERE period = 'day' ORDER BY day`,
    settings: series('day', 'gmv_rupees'),
    size: [24, 6],
  },
  {
    name: 'Transacting customers per month',
    description: 'payment_captured: distinct paying customers per IST month.',
    display: 'bar',
    sql: monthly('transacting_customers'),
    settings: series('month', 'transacting_customers'),
    size: [12, 6],
  },
  {
    name: 'Lead → inspection → contract, per month',
    description:
      'lead_created; then distinct projects in project_requested, inspection_completed and contract_signed.',
    display: 'bar',
    sql: monthly('leads, requests, inspections, contracts'),
    settings: series('month', 'leads', 'requests', 'inspections', 'contracts'),
    size: [12, 6],
  },
  {
    name: 'On-time milestones per month',
    description:
      "milestone_completed (v2): first completion on or before the milestone's due date.",
    display: 'line',
    sql: monthly('on_time_milestone_rate'),
    settings: {
      ...series('month', 'on_time_milestone_rate'),
      ...percent('on_time_milestone_rate'),
    },
    size: [12, 6],
  },
  {
    name: 'Quick-job dispatch: median minutes to accept',
    description: 'quick_job_assigned → quick_job_accepted, by job.',
    display: 'line',
    sql: monthly('dispatch_accept_minutes'),
    settings: series('month', 'dispatch_accept_minutes'),
    size: [12, 6],
  },
  {
    name: 'Payout time: median hours',
    description: 'hold_released → payout_settled, by hold. Target: within 2 working days.',
    display: 'line',
    sql: monthly('payout_hours'),
    settings: series('month', 'payout_hours'),
    size: [12, 6],
  },
  {
    name: 'Tickets per 100 orders',
    description:
      'support_ticket_opened per 100 quick_job_completed, materials_order_delivered and seller_order_delivered, per month.',
    display: 'line',
    sql: monthly('tickets_per_100'),
    settings: series('month', 'tickets_per_100'),
    size: [12, 6],
  },
  {
    name: 'Tickets per 100 orders, last 8 weeks',
    description:
      'The R2 exit trend (kpis.md §1.1): support_ticket_opened per 100 orders served, per IST week from Monday.',
    display: 'line',
    sql: weekly('tickets_per_100'),
    settings: series('week', 'tickets_per_100'),
    size: [12, 6],
  },
  {
    name: 'Weekly active Pro accounts',
    description:
      'Distinct vendor organisations with a quote_sent, quick_job_accepted, quick_job_completed, milestone_completed or vendor-side platform_rated in the IST week (kpis.md §1.1).',
    display: 'bar',
    sql: weekly('active_pro_accounts'),
    settings: series('week', 'active_pro_accounts'),
    size: [12, 6],
  },
  {
    name: 'Repeat-purchase rate per month',
    description:
      'Of the customers with a marketplace_checkout_paid in the month, the share for whom it was not their first checkout ever (kpis.md §1.1).',
    display: 'line',
    sql: monthly('repeat_purchase_rate'),
    settings: {
      ...series('month', 'repeat_purchase_rate'),
      ...percent('repeat_purchase_rate'),
    },
    size: [12, 6],
  },
  {
    name: 'Promotion cost and uplift per month',
    description: `${brand.names.product}'s contribution: discount_paise of marketplace_checkout_paid (v2) less contribution_paise of hold_refunded, in rupees; the promoted share of checkouts and their basket uplift (kpis.md §1.1).`,
    display: 'table',
    sql: monthly(PROMOTION_COLUMNS),
    size: [12, 6],
  },
  {
    name: 'AMC renewals per month',
    description:
      'Plans whose ends_on fell in the month (amc_activated, less amc_cancelled), the share renewed by a later amc_activated naming them in renewed_from, and the renewals paid that month (kpis.md §1.1).',
    display: 'table',
    sql: monthly('amc_plans_ended, amc_renewal_rate, amc_renewals'),
    size: [12, 6],
  },
  {
    name: 'POS adoption per week',
    description:
      'Sellers with a pos_bill_recorded (by the day billed) over the sellers active: a seller_order_paid or a counter bill in the IST week (kpis.md §1.1).',
    display: 'line',
    sql: weekly('pos_adoption, pos_sellers, pos_bills'),
    settings: { ...series('week', 'pos_adoption'), ...percent('pos_adoption') },
    size: [12, 6],
  },
  {
    name: 'Marketplace conversion per month',
    description:
      'Customers with a product_viewed (consented) who also have a marketplace_checkout_paid.',
    display: 'line',
    sql: monthly('marketplace_conversion'),
    settings: {
      ...series('month', 'marketplace_conversion'),
      ...percent('marketplace_conversion'),
    },
    size: [12, 6],
  },
  {
    name: 'Marketplace fulfilment SLA per month',
    description:
      'seller_order_accepted by the accept_by of seller_order_paid, of those accepted or cancelled by the system unaccepted; seller_order_delivered on or before the promised_date (IST).',
    display: 'line',
    sql: monthly('accepted_on_time_rate, delivered_on_time_rate'),
    settings: {
      ...series('month', 'accepted_on_time_rate', 'delivered_on_time_rate'),
      column_settings: {
        ...percent('accepted_on_time_rate').column_settings,
        ...percent('delivered_on_time_rate').column_settings,
      },
    },
    size: [12, 6],
  },
  {
    name: 'Seller orders never accepted, per 100 paid',
    description:
      "seller_order_cancelled by 'system' with no seller_order_accepted, per 100 seller_order_paid.",
    display: 'line',
    sql: monthly('unaccepted_per_100'),
    settings: series('month', 'unaccepted_per_100'),
    size: [12, 6],
  },
  {
    name: 'Platform score per month',
    description:
      'Average of platform_rated (projects.platform_rating.submitted.v1) per side, 1–5: customers and vendors at a final release (two-way-feedback.md).',
    display: 'line',
    sql: monthly('platform_score_customers, platform_score_vendors'),
    settings: series('month', 'platform_score_customers', 'platform_score_vendors'),
    size: [12, 6],
  },
  {
    name: 'Sample to order conversion per month',
    description:
      'Of the samples delivered (sample_delivered, commerce.sample.delivered.v1) in a month, the share whose product the customer then ordered and received within 90 days (sample_converted) (samples.md).',
    display: 'line',
    sql: monthly('sample_conversion, samples_delivered'),
    settings: series('month', 'sample_conversion'),
    size: [12, 6],
  },
  {
    name: 'Materials attach rate (all time)',
    description: 'Contracted projects (contract_signed) with a materials_order_paid (v2) for them.',
    display: 'scalar',
    sql: `SELECT materials_attach_rate FROM kpis WHERE period = 'all'`,
    settings: percent('materials_attach_rate'),
    size: [12, 4],
  },
  {
    name: 'On-time milestones (all time)',
    description:
      "milestone_completed (v2): first completion on or before the milestone's due date.",
    display: 'scalar',
    sql: `SELECT on_time_milestone_rate FROM kpis WHERE period = 'all'`,
    settings: percent('on_time_milestone_rate'),
    size: [12, 4],
  },
  {
    name: 'All KPIs by month',
    description: 'The kpis table: kpisOf over each IST month of analytics events.',
    display: 'table',
    sql: `SELECT * FROM kpis WHERE period = 'month' ORDER BY starts_on DESC`,
    size: [24, 6],
  },
];

let session = '';
async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-metabase-session': session },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 500)}`);
  return (text ? JSON.parse(text) : null) as T;
}

async function ready() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const health = await fetch(`${BASE}/api/health`).catch(() => null);
    if (health?.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  throw new Error(`Metabase is not up at ${BASE}: docker compose --profile kpis up -d`);
}

/** The first run creates the admin; later runs sign in as it. */
async function signIn() {
  const { adminEmail, adminPassword } = metabaseSecrets();
  const props = await api<{ 'has-user-setup': boolean; 'setup-token': string | null }>(
    'GET',
    '/session/properties',
  );
  if (!props['has-user-setup']) {
    const created = await api<{ id: string }>('POST', '/setup', {
      token: props['setup-token'],
      user: {
        first_name: 'Local',
        last_name: 'Admin',
        email: adminEmail,
        password: adminPassword,
        site_name: `${brand.names.product} KPIs`,
      },
      prefs: { site_name: `${brand.names.product} KPIs`, site_locale: 'en', allow_tracking: false },
    });
    session = created.id;
    return;
  }
  session = (
    await api<{ id: string }>('POST', '/session', { username: adminEmail, password: adminPassword })
  ).id;
}

async function database(): Promise<number> {
  const { readerPassword } = metabaseSecrets();
  const details = {
    host: 'postgres',
    port: 5432,
    dbname: ANALYTICS_DB,
    user: READER,
    password: readerPassword,
    ssl: false,
  };
  const listed = await api<{ data: { id: number; name: string }[] }>('GET', '/database');
  const found = listed.data.find((d) => d.name === 'Analytics');
  const id = found
    ? (await api<{ id: number }>('PUT', `/database/${found.id}`, { details })).id
    : (
        await api<{ id: number }>('POST', '/database', {
          engine: 'postgres',
          name: 'Analytics',
          details,
        })
      ).id;
  await api('POST', `/database/${id}/sync_schema`);
  return id;
}

async function collection(): Promise<number> {
  const all = await api<{ id: number | string; name: string; archived?: boolean }[]>(
    'GET',
    '/collection',
  );
  const found = all.find((c) => c.name === NAME && !c.archived && typeof c.id === 'number');
  if (found) return found.id as number;
  return (await api<{ id: number }>('POST', '/collection', { name: NAME, parent_id: null })).id;
}

async function items(collectionId: number, model: 'card' | 'dashboard') {
  const listed = await api<{ data: { id: number; name: string; model: string }[] }>(
    'GET',
    `/collection/${collectionId}/items?models=${model}`,
  );
  return new Map(listed.data.filter((i) => i.model === model).map((i) => [i.name, i.id]));
}

async function questions(databaseId: number, collectionId: number) {
  const existing = await items(collectionId, 'card');
  const ids: number[] = [];
  for (const q of QUESTIONS) {
    const body = {
      name: q.name,
      description: q.description,
      display: q.display,
      visualization_settings: q.settings ?? {},
      collection_id: collectionId,
      dataset_query: {
        type: 'native',
        native: { query: q.sql, 'template-tags': {} },
        database: databaseId,
      },
    };
    const id = existing.get(q.name);
    ids.push(
      id
        ? (await api<{ id: number }>('PUT', `/card/${id}`, body)).id
        : (await api<{ id: number }>('POST', '/card', body)).id,
    );
  }
  return ids;
}

/** Lays the questions out left to right on a 24-column grid, wrapping rows. */
async function dashboard(collectionId: number, cardIds: number[]) {
  const existing = (await items(collectionId, 'dashboard')).get(NAME);
  const id =
    existing ??
    (
      await api<{ id: number }>('POST', '/dashboard', {
        name: NAME,
        collection_id: collectionId,
        description: 'R1-46: each question names its analytics events (docs/design/kpis.md).',
      })
    ).id;
  let row = 0;
  let col = 0;
  let rowHeight = 0;
  const dashcards = QUESTIONS.map((q, index) => {
    const [width, height] = q.size;
    if (col + width > 24) {
      row += rowHeight;
      col = 0;
      rowHeight = 0;
    }
    const card = {
      id: -(index + 1),
      card_id: cardIds[index],
      row,
      col,
      size_x: width,
      size_y: height,
      parameter_mappings: [],
      visualization_settings: {},
    };
    col += width;
    rowHeight = Math.max(rowHeight, height);
    return card;
  });
  await api('PUT', `/dashboard/${id}`, { dashcards });
  return id;
}

async function main() {
  await ready();
  await signIn();
  const databaseId = await database();
  const collectionId = await collection();
  const cardIds = await questions(databaseId, collectionId);
  const dashboardId = await dashboard(collectionId, cardIds);
  const { adminEmail } = metabaseSecrets();
  process.stdout.write(
    `Metabase ready: ${BASE}/dashboard/${dashboardId} (${cardIds.length} questions).\n` +
      `  Sign in as ${adminEmail}; the password is in .local/metabase.json.\n`,
  );
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : error}\n`);
  process.exit(1);
});
