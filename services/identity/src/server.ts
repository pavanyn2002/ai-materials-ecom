// `pnpm start`: runs the Identity service. Migrations are a separate step (`pnpm db:migrate`).
import { startTelemetry, telemetryFromEnv } from '@platform/telemetry';
import { SQSClient } from '@aws-sdk/client-sqs';
import { domainsFor } from '@brand/config';
import { createServiceDb } from '@platform/db-kit';
import { systemClock } from '@platform/kernel';
import { createLogger, emitMetric } from '@platform/kernel/logger';
import { runUntilAborted, sqsRoutes, startEventRelay } from '@platform/outbox';
import { buildApp, SERVICE_NAME } from './app';
import { createServiceTokenSigner } from './auth/service-tokens';
import { commsMessenger } from './comms-messenger';
import { loadConfig, staffSsoConfig, testHooks } from './config';
import { createCrypto } from './crypto';
import { logMessenger } from './messenger';
import { createRetention } from './retention';
import { createIdentitySettings, unconfirmedIdentitySettings } from './settings';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { selfServeKindsFor } from './orgs/service';

const config = loadConfig();
const logger = createLogger({ service: SERVICE_NAME, level: config.LOG_LEVEL });
const telemetry = startTelemetry(telemetryFromEnv(SERVICE_NAME));
const service = createServiceDb({ connectionString: config.DATABASE_URL, schema: SERVICE_NAME });
const signer = await createServiceTokenSigner(
  Buffer.from(config.IDENTITY_SIGNING_KEY, 'base64').toString('utf8'),
  systemClock,
);
const messenger =
  config.OTP_SENDER === 'comms'
    ? commsMessenger({
        commsUrl: config.COMMS_URL as string,
        signer,
        invitationsUrl: `${domainsFor(config.APP_ENV).web}/invitations`,
      })
    : logMessenger();

// The register's values, read with Identity's own short-lived token; sign-in never waits on them.
const coreApi = config.CORE_API_URL
  ? createCoreApiClient({
      baseUrl: config.CORE_API_URL,
      getToken: () =>
        signer.sign({
          clientId: 'identity',
          // The register's values, and a vendor business's seats (pro-subscription.md P8).
          permissions: ['config:internal:read', 'network:entitlements:read'],
        }),
      timeoutMs: 3_000,
    })
  : undefined;
const settings = coreApi
  ? createIdentitySettings({
      clock: systemClock,
      read: async (keys) => {
        const res = await coreApi.GET('/internal/settings/values', {
          params: { query: { keys: keys.join(',') } },
        });
        if (!res.data) throw new Error(`settings read failed: HTTP ${res.response.status}`);
        return res.data.values;
      },
      onError: (err) => logger.warn({ err }, 'identity settings read failed; last values kept'),
      onUnknown: (keys) => {
        if (keys.length > 0) logger.error({ keys }, 'core-api does not know these settings');
      },
    })
  : undefined;
// The register's values before taking traffic, so the first consents and invitations after a deploy
// use them, not the shipped ones; core-api not answering in time never stops sign-in (§7).
const SETTINGS_BOOT_WAIT_MS = 5_000;
if (!settings) {
  logger.warn('CORE_API_URL is not set: shipped settings, and no retention purge');
} else if (!(await settings.ready(SETTINGS_BOOT_WAIT_MS))) {
  logger.warn('identity settings not read before start; shipped values until core-api answers');
}

logger.info(
  { platformMode: config.PLATFORM_MODE, platformEdition: config.PLATFORM_EDITION },
  'deployment mode and edition',
);
const app = await buildApp({
  db: service.db,
  // platform-mode.md §2: a company deployment opens vendors and sellers itself (/admin/orgs).
  // editions.md E-D9: and only the kinds of business this edition has.
  selfServeKinds: selfServeKindsFor(config.PLATFORM_MODE, config.PLATFORM_EDITION),
  edition: config.PLATFORM_EDITION,
  ...(settings ? { settings } : {}),
  crypto: createCrypto({ hmacKey: config.IDENTITY_HMAC_KEY, dataKey: config.IDENTITY_DATA_KEY }),
  clock: systemClock,
  messenger,
  signer,
  logger,
  ...(config.OTP_IP_MAX_PER_HOUR
    ? { otpPolicy: { perIp: { max: config.OTP_IP_MAX_PER_HOUR, windowMs: 3_600_000 } } }
    : {}),
  ...(staffSsoConfig(config) ? { staffSso: staffSsoConfig(config) } : {}),
  // A vendor business's seats on its plan (pro-subscription.md P8); the team cap alone without,
  // which only a local or test run may be (CORE_API_URL is required in production).
  ...(coreApi
    ? {
        seats: async (orgId: string) => {
          const res = await coreApi.GET('/internal/network/orgs/{orgId}/entitlements', {
            params: { path: { orgId } },
          });
          if (!res.data) throw new Error(`entitlements read failed: HTTP ${res.response.status}`);
          return res.data.seats;
        },
      }
    : {}),
  ...testHooks(config),
});

const sqs = new SQSClient({});
const relay = startEventRelay({
  db: service.db,
  routes: sqsRoutes(config.EVENT_ROUTES, sqs),
  onError: (err) => logger.error({ err }, 'outbox relay failed'),
  onLag: (seconds) =>
    emitMetric(logger, {
      namespace: 'platform/outbox',
      name: 'OutboxLagSeconds',
      value: seconds,
      unit: 'Seconds',
      dimensions: { service: SERVICE_NAME },
    }),
});

// Erases sign-in data a year old. One run drains every table, so the loop always rests a full
// interval after it. Without core-api nothing is erased: no retention is confirmed (§7).
const retention = createRetention({
  db: service.db,
  clock: systemClock,
  logger,
  settings: settings ?? unconfirmedIdentitySettings,
});
const jobs = new AbortController();
const jobsDone = runUntilAborted({
  signal: jobs.signal,
  work: async () => {
    await retention.purge(jobs.signal);
    return 0;
  },
  onError: (err) => logger.error({ err }, 'retention purge failed'),
  idleMs: config.RETENTION_INTERVAL_MS,
});

const shutdown = async (signal: string) => {
  logger.info({ signal }, 'shutting down');
  await app.close();
  jobs.abort();
  await jobsDone;
  await relay.stop();
  sqs.destroy();
  await service.close();
  await telemetry.shutdown();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: '0.0.0.0', port: config.PORT });
