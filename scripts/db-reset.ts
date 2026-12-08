// `pnpm db:reset` (R0-14): local only. Drops and recreates every service schema and role (and
// clears local analytics), runs migrations, seeds staff, a demo customer, the edition's demo
// businesses (a vendor with Projects, a seller with Materials; every seed reads PLATFORM_EDITION), service
// clients, the ledger chart and the platform message templates, then writes .local/env.json,
// which `pnpm dev` reads.
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import {
  CreateBucketCommand,
  PutBucketCorsCommand,
  PutBucketPolicyCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import pg from 'pg';
import { parseEdition } from '../packages/kernel/src/edition';
import { provisionService } from '../packages/db-kit/src/provision';
import { eventRoutesSetting } from './event-routes';
import { ANALYTICS_DB } from './kpis-kit';
import { localAdminUrl, port, ROOT, setting } from './local-env';

const ADMIN_URL = localAdminUrl('db:reset');
const admin = new URL(ADMIN_URL);

/** Package, Postgres schema, and port of each service. */
const SERVICES = [
  { name: 'identity', schema: 'identity', port: 4001 },
  { name: 'core-api', schema: 'core_api', port: 4002 },
  { name: 'comms', schema: 'comms', port: 4003 },
  { name: 'payments', schema: 'payments', port: 4004 },
] as const;
type ServiceName = (typeof SERVICES)[number]['name'] | 'workers' | 'search';
/** The content CMS (R1-44) is an app with its own schema, migrated by Payload. */
const CMS = { name: 'cms', schema: 'cms', port: 3004 } as const;

const key32 = () => randomBytes(32).toString('base64');
/** Sponsored results' click tokens: Search signs them, core-api checks them (R3-05). */
const ADS_CLICK_KEY = key32();
const password = (schema: string) => `${schema}_local`;
const dbUrl = (schema: string) =>
  `postgres://${schema}_rw:${password(schema)}@${admin.host}${admin.pathname}`;
const url = (port: number) => `http://localhost:${port}`;
const SQS = `http://localhost:${port('SQS_PORT', 9324)}`;
const S3 = `http://localhost:${port('S3_PORT', 4566)}`;
/** The `search` profile's OpenSearch (docs/design/search.md). */
const OPENSEARCH = `http://localhost:${port('SEARCH_PORT', 9200)}`;
const MEDIA_BUCKET = 'brand-media';
/** ElasticMQ's queues; each producer's routes to them (`EVENT_ROUTES`) are AWS's too. */
const QUEUES = `${SQS}/000000000000`;

function run(service: ServiceName | 'cms', script: string, env: Record<string, string>): string {
  const pkg = service === 'cms' ? '@app/cms' : `@svc/${service}`;
  const result = spawnSync('pnpm', ['--silent', '--filter', pkg, script], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    process.stderr.write(result.stdout + result.stderr);
    throw new Error(`${service} ${script} failed`);
  }
  return result.stdout;
}

/** Web push keys (messaging.md §6): a P-256 pair as the VAPID spec writes them, base64url. */
function vapidKeys() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = publicKey.export({ format: 'jwk' });
  const priv = privateKey.export({ format: 'jwk' });
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(pub.x ?? '', 'base64url'),
    Buffer.from(pub.y ?? '', 'base64url'),
  ]);
  return { publicKey: point.toString('base64url'), privateKey: priv.d ?? '' };
}
const vapid = vapidKeys();

const signingKey = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();

/** Every service exports traces to the local Jaeger (R0-13). */
const tracing = { OTEL_EXPORTER_OTLP_ENDPOINT: `http://localhost:${port('OTLP_PORT', 4318)}` };
const aws = {
  AWS_REGION: 'ap-south-1',
  // LocalStack checks S3 signatures against its default key; ElasticMQ accepts any.
  AWS_ACCESS_KEY_ID: 'test',
  AWS_SECRET_ACCESS_KEY: 'test',
  AWS_ENDPOINT_URL_SQS: SQS,
  AWS_ENDPOINT_URL_S3: S3,
  ...tracing,
};
/** The CMS tells `web` to refresh its cache with this (docs/design/content.md C4). */
const WEB_REVALIDATE_SECRET = randomBytes(24).toString('hex');
/** The mock e-sign provider's and the mock aggregator's webhook secrets: `web` hosts their pages. */
const ESIGN_WEBHOOK_SECRET = randomBytes(24).toString('hex');
const PAYMENTS_MOCK_SECRET = randomBytes(24).toString('hex');
/** The smoke run's second Ops member: the mock IdP signs in one person, approvals take two. */
const SECOND_STAFF = { email: 'ops2@brand.example', secret: randomBytes(24).toString('hex') };
/**
 * The deployment mode (docs/design/platform-mode.md): `saas` unless the root .env or the shell says
 * `PLATFORM_MODE=company`. Identity and core-api read it; the apps learn it from core-api.
 */
const PLATFORM_MODE = process.env.PLATFORM_MODE ?? setting('PLATFORM_MODE') ?? 'saas';
/**
 * The edition (docs/design/editions.md E1): `materials` unless the shell says `EDITION` or
 * `PLATFORM_EDITION`, or the root .env says `PLATFORM_EDITION`. Every service reads it; the apps
 * learn it from core-api. Anything else stops here, as it would stop each service at start.
 */
const PLATFORM_EDITION = parseEdition(
  process.env.EDITION || process.env.PLATFORM_EDITION || setting('PLATFORM_EDITION'),
);
const env: Record<
  ServiceName | 'ops' | 'cms' | 'web' | 'pro' | 'seller',
  Record<string, string>
> = {
  identity: {
    NODE_ENV: 'development',
    PORT: '4001',
    DATABASE_URL: dbUrl('identity'),
    IDENTITY_HMAC_KEY: key32(),
    IDENTITY_DATA_KEY: key32(),
    IDENTITY_SIGNING_KEY: Buffer.from(signingKey).toString('base64'),
    STAFF_SSO_ISSUER: `http://localhost:${port('IDP_PORT', 8090)}/default`,
    STAFF_SSO_CLIENT_ID: 'ops-local',
    STAFF_SSO_CLIENT_SECRET: 'ops-local-secret',
    STAFF_SSO_REDIRECT_URI: `${url(4001)}/v1/auth/staff/callback`,
    STAFF_SSO_RETURN_URLS: `${url(3003)}/auth/callback,${url(CMS.port)}/auth/callback`,
    STAFF_EMAIL_DOMAINS: 'brand.example',
    STAFF_SSO_REQUIRE_MFA: 'false',
    // The mock IdP has no account chooser: it answers prompt=select_account with a login form.
    STAFF_SSO_ACCOUNT_CHOOSER: 'false',
    APP_ENV: 'development',
    // Where the links in messages open (FI-13); a deployed install rewrites these to its own
    // addresses.
    WEB_URL: url(3000),
    PRO_URL: url(3001),
    SELLER_URL: url(3002),
    OPS_URL: url(3003),
    PLATFORM_MODE,
    PLATFORM_EDITION,
    // Codes go through Comms to Mailpit, as in production; the smoke suite reads them there.
    OTP_SENDER: 'comms',
    // The smoke and end-to-end suites sign in many times an hour from this machine.
    OTP_IP_MAX_PER_HOUR: '1000',
    STAFF_TEST_EMAIL: SECOND_STAFF.email,
    STAFF_TEST_SECRET: SECOND_STAFF.secret,
    COMMS_URL: url(4003),
    // The settings Identity reads from the register (configuration.md S3).
    CORE_API_URL: url(4002),
    EVENT_ROUTES: eventRoutesSetting('identity', QUEUES),
    ...aws,
  },
  'core-api': {
    PLATFORM_MODE,
    PLATFORM_EDITION,
    MEDIA_BUCKET,
    MEDIA_PUBLIC_BASE_URL: `${S3}/${MEDIA_BUCKET}`,
    NODE_ENV: 'development',
    PORT: '4002',
    DATABASE_URL: dbUrl('core_api'),
    IDENTITY_URL: url(4001),
    PAYMENTS_URL: url(4004),
    COMMS_URL: url(4003),
    // Lead phone numbers and emails are sealed; numbers are matched by keyed hash (crm.md L2).
    CORE_API_DATA_KEY: key32(),
    CORE_API_HMAC_KEY: key32(),
    ADS_CLICK_KEY,
    EVENTS_QUEUE_URL: `${QUEUES}/core-api-events`,
    // Ad lead forms and tracked calls come through mocks until procurement (crm.md §11).
    LEAD_ADS_PROVIDER: 'mock',
    LEAD_ADS_WEBHOOK_SECRET: randomBytes(24).toString('hex'),
    CALL_PROVIDER: 'mock',
    CALL_WEBHOOK_SECRET: randomBytes(24).toString('hex'),
    // Contracts are signed through the mock until e-sign procurement (milestones.md §5).
    ESIGN_PROVIDER: 'mock',
    ESIGN_WEBHOOK_SECRET,
    ESIGN_LINK_BASE_URL: url(3000),
    // Shipments go through the mock carrier until procurement (logistics.md Q1); its tracking
    // moves on its own through the poll. Freight at cost (Q6).
    LOGISTICS_PROVIDER: 'mock',
    LOGISTICS_WEBHOOK_SECRET: randomBytes(24).toString('hex'),
    // Project financing goes through the mock lender until procurement (financing.md Q1).
    LENDING_PROVIDER: 'mock',
    // Wage slips to workers' phones (wage-payouts.md W6): the mock records them; the switch is off.
    WAGE_SLIP_SENDER: 'mock',
    LENDING_WEBHOOK_SECRET: randomBytes(24).toString('hex'),
    // Background-check results and payout accounts are polled; quick locally for the smoke suite.
    JOBS_INTERVAL_MS: '2000',
    // The seller e2e suite's webhook receiver on this machine (seller-api.md W1): development only.
    WEBHOOK_INSECURE_HOSTS: '127.0.0.1:4799,localhost:4799',
    EVENT_ROUTES: eventRoutesSetting('core-api', QUEUES),
    ...aws,
  },
  comms: {
    NODE_ENV: 'development',
    PORT: '4003',
    PLATFORM_EDITION,
    DATABASE_URL: dbUrl('comms'),
    IDENTITY_URL: url(4001),
    CORE_API_URL: url(4002),
    COMMS_HMAC_KEY: key32(),
    EMAIL_PROVIDER: 'smtp',
    SMTP_HOST: 'localhost',
    SMTP_PORT: String(port('SMTP_PORT', 1025)),
    FINANCE_ALERT_EMAILS: 'finance@brand.example',
    PRESALES_ALERT_EMAILS: 'presales@brand.example',
    // WhatsApp goes through the mock provider (messaging.md §6); SMS keeps logging, so phone
    // sign-in codes still work locally without registered templates.
    WHATSAPP_PROVIDER: 'mock',
    COMMS_DATA_KEY: key32(),
    MESSAGING_WEBHOOK_SECRET: randomBytes(24).toString('hex'),
    PUSH_PROVIDER: 'webpush',
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
    VAPID_SUBJECT: 'mailto:ops@brand.example',
    APP_ENV: 'development',
    // Where the links in messages open (FI-13); a deployed install rewrites these to its own
    // addresses.
    WEB_URL: url(3000),
    PRO_URL: url(3001),
    SELLER_URL: url(3002),
    OPS_URL: url(3003),
    EVENTS_QUEUE_URL: `${QUEUES}/comms-events`,
    EVENT_ROUTES: eventRoutesSetting('comms', QUEUES),
    ...aws,
  },
  payments: {
    NODE_ENV: 'development',
    PORT: '4004',
    PLATFORM_EDITION,
    DATABASE_URL: dbUrl('payments'),
    IDENTITY_URL: url(4001),
    PAYMENTS_PROVIDER: 'mock',
    CORE_API_URL: url(4002),
    MOCK_WEBHOOK_SECRET: PAYMENTS_MOCK_SECRET,
    // A launch rehearsal (docs/rehearsals/) reconciles the day it ran, today: `REHEARSAL=1 pnpm
    // db:reset` lets Finance do so on this local stack only (Payments refuses it in production).
    ...(process.env.REHEARSAL === '1' ? { RECONCILE_TODAY: 'true' } : {}),
    // The mock escrow bank (bank-escrow.md): core-api's switch keeps every project on the
    // aggregator until it is turned on, so this changes nothing until then.
    ESCROW_BANK_PROVIDER: 'mock',
    // Workers' wage payouts (wage-payouts.md §6): the mock pays at once; core-api's switch is off.
    WAGE_PAYOUT_PROVIDER: 'mock',
    ESCROW_MOCK_WEBHOOK_SECRET: randomBytes(24).toString('hex'),
    // Payees' PANs are sealed and onboarding requests hashed with a key (SVC-13).
    PAYMENTS_DATA_KEY: key32(),
    PAYMENTS_HMAC_KEY: key32(),
    EVENT_ROUTES: eventRoutesSetting('payments', QUEUES),
    ...aws,
  },
  workers: {
    NODE_ENV: 'development',
    PORT: '4005',
    PLATFORM_EDITION,
    IDENTITY_URL: url(4001),
    ANALYTICS_SINK: 'jsonl',
    ANALYTICS_DIR: '.local/analytics',
    ANALYTICS_QUEUE_URL: `${QUEUES}/analytics-events`,
    MEDIA_QUEUE_URL: `${QUEUES}/media-jobs`,
    MEDIA_BUCKET,
    CORE_API_URL: url(4002),
    // Surface finding on customers' room photos (own-photo-visualiser.md §5): the mock locally.
    SEGMENTATION_PROVIDER: 'mock',
    ...aws,
  },
  // Product search (R1-06): runs without OpenSearch and answers 503 until
  // `docker compose --profile search up -d` starts it (docs/design/search.md §7).
  search: {
    NODE_ENV: 'development',
    PORT: '4006',
    PLATFORM_EDITION,
    IDENTITY_URL: url(4001),
    CORE_API_URL: url(4002),
    OPENSEARCH_URL: OPENSEARCH,
    SEARCH_INDEX_ALIAS: 'products',
    SEARCH_EVENTS_QUEUE_URL: `${QUEUES}/search-events`,
    // Search by photo with the mock's colour and texture vectors, from LocalStack's catalogue
    // images (docs/design/visual-search.md §6).
    IMAGE_EMBEDDINGS_PROVIDER: 'mock',
    MEDIA_PUBLIC_BASE_URL: `${S3}/${MEDIA_BUCKET}`,
    // Sponsored results in search (sponsored-placement.md §4), with core-api's key.
    ADS_CLICK_KEY,
    ...aws,
  },
  ops: {
    PORT: '3003',
    IDENTITY_URL: url(4001),
    CORE_API_URL: url(4002),
    COMMS_URL: url(4003),
    PAYMENTS_URL: url(4004),
    OPS_URL: url(3003),
    MEDIA_ORIGIN: S3,
  },
  cms: {
    PORT: String(CMS.port),
    DATABASE_URL: dbUrl(CMS.schema),
    PAYLOAD_SECRET: key32(),
    CMS_URL: url(CMS.port),
    IDENTITY_URL: url(4001),
    CORE_API_URL: url(4002),
    WEB_URL: url(3000),
    WEB_REVALIDATE_SECRET,
    MEDIA_BUCKET,
    MEDIA_PUBLIC_BASE_URL: `${S3}/${MEDIA_BUCKET}`,
    ...aws,
  },
  web: {
    PORT: '3000',
    WEB_URL: url(3000),
    CMS_URL: url(CMS.port),
    CORE_API_URL: url(4002),
    IDENTITY_URL: url(4001),
    // Notification preferences (docs/design/notification-preferences.md §7).
    COMMS_URL: url(4003),
    PAYMENTS_URL: url(4004),
    // The shop's category and search pages, and consenting customers' events (storefront.md §6).
    SEARCH_URL: url(4006),
    WORKERS_URL: url(4005),
    // Media's links (LocalStack's plain-http origin), which the CSP's img-src allows.
    MEDIA_ORIGIN: S3,
    WEB_REVALIDATE_SECRET,
    // The customer area's stand-ins for the e-sign provider's and the aggregator's pages
    // (docs/design/project-home.md §6); refused in production.
    MOCK_ESIGN_WEBHOOK_SECRET: ESIGN_WEBHOOK_SECRET,
    MOCK_PAYMENTS_WEBHOOK_SECRET: PAYMENTS_MOCK_SECRET,
    // Where the mock signing page sends a vendor back to (Pro's own PRO_URL below).
    PRO_URL: url(3001),
    APP_ENV: 'development',
  },
  // Pro, the vendors' app (docs/design/pro-app.md): photos go from the phone straight to S3.
  pro: {
    PORT: '3001',
    PRO_URL: url(3001),
    WEB_URL: url(3000),
    CORE_API_URL: url(4002),
    IDENTITY_URL: url(4001),
    COMMS_URL: url(4003),
    MEDIA_UPLOAD_ORIGIN: S3,
    APP_ENV: 'development',
  },
  // Seller Hub, the sellers' app (docs/design/seller-hub.md): sign-in through Identity's codes,
  // everything else through core-api.
  seller: {
    PORT: '3002',
    SELLER_URL: url(3002),
    WEB_URL: url(3000),
    CORE_API_URL: url(4002),
    IDENTITY_URL: url(4001),
    COMMS_URL: url(4003),
    MEDIA_ORIGIN: S3,
    APP_ENV: 'development',
  },
};

const pool = new pg.Pool({ connectionString: ADMIN_URL });
try {
  for (const service of [...SERVICES, CMS]) {
    await pool.query(`drop schema if exists ${service.schema} cascade`);
    await provisionService(pool, { service: service.schema, password: password(service.schema) });
  }
  // Local analytics describe the local data (docs/design/kpis.md §4): the sink and what
  // `pnpm kpis:load` loaded from it go with it.
  await pool.query(`drop database if exists ${ANALYTICS_DB} with (force)`);
} finally {
  await pool.end();
}
rmSync(`${ROOT}/${env.workers.ANALYTICS_DIR}`, { recursive: true, force: true });
// The apps' Next data caches hold pages read from the old databases (a product's old variant
// ids): a reset that kept them served products that no longer exist.
for (const app of ['web', 'ops', 'seller', 'cms']) {
  rmSync(`${ROOT}/apps/${app}/.next/cache/fetch-cache`, { recursive: true, force: true });
}

// The product index describes the old catalogue (docs/design/search.md): drop it when the local
// OpenSearch is up. The search service creates an empty one when it next reaches OpenSearch. A
// container still starting is waited for (up to a minute): left alone, its index would keep an
// old mapping that newer writes are refused by.
const searchContainer = spawnSync(
  'docker',
  ['ps', '--filter', 'name=opensearch', '--filter', 'status=running', '--format', '{{.Names}}'],
  { encoding: 'utf8' },
);
const searchStarting = (searchContainer.stdout ?? '').trim().length > 0;
for (let attempt = 0; attempt < (searchStarting ? 30 : 1); attempt += 1) {
  try {
    const listed = await fetch(`${OPENSEARCH}/_cat/indices/products-*?format=json&h=index`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (listed.ok) {
      for (const { index } of (await listed.json()) as { index: string }[])
        await fetch(`${OPENSEARCH}/${index}`, { method: 'DELETE' });
      break;
    }
  } catch {
    // Not running (the `search` profile is optional), or not answering yet.
  }
  if (searchStarting) await new Promise((resolve) => setTimeout(resolve, 2_000));
}

// The media bucket (docs/design/media.md): browsers upload with presigned PUTs from the local
// apps, and anyone may read `public/` (catalogue images), as CloudFront serves them in AWS.
const s3 = new S3Client({
  endpoint: S3,
  forcePathStyle: true,
  region: 'ap-south-1',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
});
try {
  await s3.send(new CreateBucketCommand({ Bucket: MEDIA_BUCKET }));
} catch (error) {
  const name = (error as { name?: string }).name;
  if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') throw error;
}
await s3.send(
  new PutBucketCorsCommand({
    Bucket: MEDIA_BUCKET,
    CORSConfiguration: {
      CORSRules: [
        {
          AllowedOrigins: [
            'http://localhost:3000',
            'http://localhost:3001',
            'http://localhost:3002',
            'http://localhost:3003',
          ],
          AllowedMethods: ['PUT', 'GET'],
          AllowedHeaders: ['content-type', 'content-length'],
          MaxAgeSeconds: 600,
        },
      ],
    },
  }),
);
await s3.send(
  new PutBucketPolicyCommand({
    Bucket: MEDIA_BUCKET,
    Policy: JSON.stringify({
      Version: '2012-10-17',
      Statement: [
        {
          Effect: 'Allow',
          Principal: '*',
          Action: 's3:GetObject',
          Resource: `arn:aws:s3:::${MEDIA_BUCKET}/public/*`,
        },
      ],
    }),
  }),
);
s3.destroy();

// Identity first: the others need its service clients to start.
run('identity', 'db:migrate', env.identity);
const seed = JSON.parse(
  run('identity', 'seed:local', env.identity).trim().split('\n').at(-1) ?? '{}',
) as {
  clients: Record<string, { clientId: string; clientSecret: string }>;
  customerId: string;
  // The edition's demo businesses only (identity's demo-orgs.ts): a vendor with Projects, a seller
  // with Materials.
  vendorId?: string;
  vendorOrgId?: string;
  sellerId?: string;
  sellerOrgId?: string;
};
const client = (name: string) => seed.clients[name] ?? { clientId: '', clientSecret: '' };
Object.assign(env.payments, {
  PAYMENTS_CLIENT_ID: client('payments').clientId,
  PAYMENTS_CLIENT_SECRET: client('payments').clientSecret,
});
Object.assign(env.comms, {
  COMMS_CLIENT_ID: client('comms').clientId,
  COMMS_CLIENT_SECRET: client('comms').clientSecret,
});
Object.assign(env.workers, {
  WORKERS_CLIENT_ID: client('workers').clientId,
  WORKERS_CLIENT_SECRET: client('workers').clientSecret,
});
Object.assign(env.search, {
  SEARCH_CLIENT_ID: client('search').clientId,
  SEARCH_CLIENT_SECRET: client('search').clientSecret,
});
// The storefront reports what its pages showed (docs/design/seller-analytics.md A3).
Object.assign(env.web, {
  WEB_CLIENT_ID: client('web').clientId,
  WEB_CLIENT_SECRET: client('web').clientSecret,
});
Object.assign(env['core-api'], {
  CORE_API_CLIENT_ID: client('core-api').clientId,
  CORE_API_CLIENT_SECRET: client('core-api').clientSecret,
});

for (const service of ['core-api', 'comms', 'payments'] as const)
  run(service, 'db:migrate', env[service]);
run('core-api', 'seed:templates', env['core-api']);
run('core-api', 'seed:catalogue', env['core-api']);
// A second and a planned city with fake test GSTINs (docs/design/cities.md, D30).
run('core-api', 'seed:cities', env['core-api']);
// Payload's own CLI has exited 0 having done nothing (apps/cms/src/migrate.ts): check that every
// migration is recorded, and show the migrate's output if not.
{
  const expected = readdirSync(`${ROOT}/apps/cms/src/migrations`).filter(
    (f) => f.endsWith('.ts') && f !== 'index.ts',
  ).length;
  const check = new pg.Pool({ connectionString: ADMIN_URL });
  const recorded = () =>
    check
      .query<{ n: string }>(`select count(*) as n from cms.payload_migrations where batch > 0`)
      .then(({ rows }) => Number(rows[0]?.n))
      .catch(() => 0);
  try {
    const cmsMigrated = run('cms', 'migrate', env.cms);
    const found = await recorded();
    if (found !== expected) {
      process.stderr.write(cmsMigrated);
      throw new Error(`cms migrate recorded ${found} of ${expected} migrations`);
    }
  } finally {
    await check.end();
  }
}

mkdirSync(`${ROOT}/.local`, { recursive: true });
writeFileSync(`${ROOT}/.local/env.json`, `${JSON.stringify(env, null, 2)}\n`);
writeFileSync(
  `${ROOT}/.local/seed.json`,
  `${JSON.stringify(
    {
      smokeClient: client('smoke'),
      customerId: seed.customerId,
      vendorId: seed.vendorId,
      vendorOrgId: seed.vendorOrgId,
      sellerOrgId: seed.sellerOrgId,
      staff: [
        'admin@brand.example',
        'admin2@brand.example',
        'finance@brand.example',
        'support@brand.example',
      ],
      secondStaff: SECOND_STAFF,
    },
    null,
    2,
  )}\n`,
);
process.stdout.write(
  [
    'Local database reset.',
    '  Staff sign in through the mock IdP as admin@brand.example (no password).',
    `  Demo customer ${seed.customerId}${seed.vendorOrgId ? `, vendor organisation ${seed.vendorOrgId}` : ''}${seed.sellerOrgId ? `, seller ${seed.sellerOrgId}` : ''} (${PLATFORM_EDITION} edition).`,
    '  Wrote .local/env.json and .local/seed.json. Start everything with `pnpm dev`.',
    '',
  ].join('\n'),
);
