// `pnpm start`: runs payments. Migrations are a separate step (`pnpm db:migrate`).
import { startTelemetry, telemetryFromEnv } from '@platform/telemetry';
import {
  GetSecretValueCommand,
  ResourceNotFoundException,
  SecretsManagerClient,
} from '@aws-sdk/client-secrets-manager';
import { SQSClient } from '@aws-sdk/client-sqs';
import { remoteAuthenticator, serviceTokenProvider } from '@platform/authz';
import { createServiceDb } from '@platform/db-kit';
import { AppError, systemClock } from '@platform/kernel';
import { createLogger, emitMetric } from '@platform/kernel/logger';
import {
  cachedSecrets,
  envSecrets as providerEnvSecrets,
  secretsManagerSecrets,
} from '@platform/kernel/providers';
import { runUntilAborted, sqsRoutes, startEventRelay } from '@platform/outbox';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { buildApp, SERVICE_NAME } from './app';
import { loadConfig } from './config';
import { envSecrets, GspEInvoiceProvider } from './einvoice/gsp';
import { MockEInvoiceProvider } from './einvoice/mock';
import type { EInvoiceProvider } from './einvoice/types';
import type { DocumentTemplates } from './invoices/document';
import { startPaymentJobs } from './jobs';
import { createPaymentsProviders } from './provider-instances';
import { MockEscrowBank } from './providers/escrow-bank-mock';
import { MockWagePayouts } from './wage-payouts/provider';
import { MockProvider } from './providers/mock';
import { parseRazorpayOffers, RazorpayProvider } from './providers/razorpay';
import type { PaymentProvider } from './providers/types';
import { createPayloadRetention } from './retention';
import { createServices, type PaymentsDeps } from './services';
import { unavailableSettings, type SettingsSource } from './settings';

const config = loadConfig();
const logger = createLogger({ service: SERVICE_NAME, level: config.LOG_LEVEL });
logger.info({ platformEdition: config.PLATFORM_EDITION }, 'deployment edition');
const telemetry = startTelemetry(telemetryFromEnv(SERVICE_NAME));
const service = createServiceDb({ connectionString: config.DATABASE_URL, schema: SERVICE_NAME });
const serviceToken = serviceTokenProvider({
  identityUrl: config.IDENTITY_URL,
  clientId: config.PAYMENTS_CLIENT_ID,
  clientSecret: config.PAYMENTS_CLIENT_SECRET,
});
// loadConfig guarantees the secrets the chosen provider needs.
const provider: PaymentProvider =
  config.PAYMENTS_PROVIDER === 'razorpay'
    ? new RazorpayProvider({
        keyId: config.RAZORPAY_KEY_ID ?? '',
        keySecret: config.RAZORPAY_KEY_SECRET ?? '',
        webhookSecret: config.RAZORPAY_WEBHOOK_SECRET ?? '',
        offers: parseRazorpayOffers(config.RAZORPAY_OFFERS),
      })
    : new MockProvider(config.MOCK_WEBHOOK_SECRET ?? '', {
        // A local launch rehearsal reconciles against what the mock aggregator did (RECONCILE_TODAY).
        keepsReport: config.RECONCILE_TODAY,
      });
// Bank escrow (bank-escrow.md): none until the owner signs a partner (D25); the mock locally.
const escrowBank =
  config.ESCROW_BANK_PROVIDER === 'mock'
    ? new MockEscrowBank(config.ESCROW_MOCK_WEBHOOK_SECRET ?? '')
    : undefined;
// Workers' wage payouts (wage-payouts.md §6): none until a company's provider; the mock locally.
const wagePayouts = config.WAGE_PAYOUT_PROVIDER === 'mock' ? new MockWagePayouts() : undefined;
// E-invoicing (adaptability.md §4.4): none until the owner chooses a GSP (D39); the mock locally.
const einvoice: EInvoiceProvider | undefined =
  config.EINVOICE_PROVIDER === 'mock'
    ? new MockEInvoiceProvider(config.EINVOICE_MOCK_SIGNING_KEY ?? '', systemClock)
    : config.EINVOICE_PROVIDER === 'gsp'
      ? new GspEInvoiceProvider({
          baseUrl: config.EINVOICE_GSP_BASE_URL ?? '',
          secrets: envSecrets(),
        })
      : undefined;
// Invoice PDFs go through core-api's Documents & Media (invoices-and-tax.md §4).
const coreApi = config.CORE_API_URL
  ? createCoreApiClient({ baseUrl: config.CORE_API_URL, getToken: serviceToken })
  : undefined;
// Tax settings come from core-api's register (configuration.md §6); without core-api every release
// and invoice is refused rather than issued with a guessed SAC or ceiling. A read that stalls is
// given up after a few seconds, so a release waits on core-api only that long.
const SETTINGS_TIMEOUT_MS = 3_000;
const settingsApi = config.CORE_API_URL
  ? createCoreApiClient({
      baseUrl: config.CORE_API_URL,
      getToken: serviceToken,
      timeoutMs: SETTINGS_TIMEOUT_MS,
    })
  : undefined;
const settings: SettingsSource = settingsApi
  ? async (keys, at, scope) => {
      const res = await settingsApi.GET('/internal/settings/values', {
        params: {
          query: { keys: keys.join(','), at: at.toISOString(), ...(scope ? { scope } : {}) },
        },
      });
      if (res.data) return res.data.values;
      const error = (res.error as { error?: { code?: string; message?: string } } | undefined)
        ?.error;
      if (error?.code === 'SETTING_MISSING') {
        throw new AppError('SETTING_MISSING', 422, error.message ?? 'A tax setting is missing.');
      }
      throw new Error(`settings read failed: HTTP ${res.response.status}`);
    }
  : unavailableSettings;
// Document templates (adaptability.md §6.4, R3-30): the register's items in force at an invoice's
// issue. A core-api a release behind, which does not know the kind, answers it as unknown: the
// shipped template applies. Any other failure leaves the PDF for the next run.
const templates: DocumentTemplates | undefined = settingsApi
  ? async (at) => {
      const res = await settingsApi.GET('/internal/customise/items', {
        params: { query: { kinds: 'document_template', at: at.toISOString() } },
      });
      if (!res.data) throw new Error(`document templates read failed: HTTP ${res.response.status}`);
      return res.data.items.flatMap((item) => {
        const html = (item.body as { html?: unknown } | null)?.html;
        return typeof html === 'string'
          ? [
              {
                key: item.key,
                html,
                ref: {
                  kind: item.kind,
                  key: item.key,
                  itemId: item.itemId,
                  revision: item.revision,
                },
              },
            ]
          : [];
      });
    }
  : undefined;
// Provider instances from the console (adaptability.md §8, R3-32): core-api's `provider_instance`
// items of Payments' kinds, each built with its secrets read by name through the task role
// (Terraform grants `<env>/providers/<Payments' kinds>/*`), cached five minutes, never logged.
const production = config.NODE_ENV === 'production' && config.APP_ENV !== 'staging';
const secretsSource = config.PROVIDER_SECRETS ?? (config.NODE_ENV === 'production' ? 'aws' : 'env');
const secretsManager = secretsSource === 'aws' ? new SecretsManagerClient({}) : undefined;
/** Each read goes to the source: the test connection reads the secret as it is now (§8). */
const secretsNow = secretsManager
  ? secretsManagerSecrets(async (name) => {
      try {
        const answer = await secretsManager.send(new GetSecretValueCommand({ SecretId: name }));
        return answer.SecretString;
      } catch (error) {
        // A secret not made yet, or with no value yet: the instance is not ready.
        if (error instanceof ResourceNotFoundException) return undefined;
        throw error;
      }
    })
  : providerEnvSecrets();
const providerSecrets = cachedSecrets(secretsNow);
const providerInstances = createPaymentsProviders({
  read: async () => {
    if (!settingsApi) return [];
    const res = await settingsApi.GET('/internal/customise/items', {
      params: { query: { kinds: 'provider_instance' } },
    });
    if (!res.data) throw new Error(`provider instances read failed: HTTP ${res.response.status}`);
    return res.data.items;
  },
  secrets: providerSecrets,
  clock: systemClock,
  env: config.APP_ENV,
  production,
  logger,
});
await providerInstances.start();
const deps: PaymentsDeps = {
  settings,
  templates,
  ...(coreApi
    ? {
        documents: async (input) => {
          const res = await coreApi.POST('/internal/documents', { body: input });
          if (!res.data) throw new Error(`document request failed: HTTP ${res.response.status}`);
          return res.data.id;
        },
        // An e-invoice's recipient as Network has it (adaptability.md §4.4.1).
        registrations: async (orgId: string) => {
          const res = await coreApi.GET('/internal/network/orgs/{orgId}/registration', {
            params: { path: { orgId } },
          });
          if (!res.data) throw new Error(`registration read failed: HTTP ${res.response.status}`);
          return res.data.registration;
        },
      }
    : {}),
  db: service.db,
  clock: systemClock,
  auth: remoteAuthenticator({ identityUrl: config.IDENTITY_URL, serviceToken }),
  provider,
  escrowBank,
  wagePayouts,
  einvoice,
  providers: {
    instances: providerInstances,
    // The internal test route reads the secret now, not the instances' cached copy.
    secrets: secretsNow,
    env: config.APP_ENV,
    production,
  },
  keys: { dataKey: config.PAYMENTS_DATA_KEY, hmacKey: config.PAYMENTS_HMAC_KEY },
  edition: config.PLATFORM_EDITION,
  intentTtlMs: config.INTENT_TTL_MINUTES * 60_000,
  reconcileToday: config.RECONCILE_TODAY,
  mockAutoConfirm: config.MOCK_AUTO_CONFIRM,
  bankTransferWindowMs: config.BANK_TRANSFER_WINDOW_HOURS * 3_600_000,
  logger,
};
const services = createServices(deps);
// Which aggregator instances may take intents (adaptability.md §8, D41), before the first request.
await services.readiness.check();
const app = await buildApp(deps, services);
const jobs = startPaymentJobs({
  services,
  intervalMs: config.JOBS_INTERVAL_MS,
  onError: (err) => logger.error({ err }, 'payments job failed'),
});

// Erases raw webhook bodies past retention (90 days unless the register says otherwise). One run
// drains the backlog, so the loop always rests a
// full interval after it.
const retention = createPayloadRetention({
  db: service.db,
  clock: systemClock,
  logger,
  limits: services.limits,
});
const retentionJobs = new AbortController();
const retentionDone = runUntilAborted({
  signal: retentionJobs.signal,
  work: async () => {
    await retention.purge(retentionJobs.signal);
    return 0;
  },
  onError: (err) => logger.error({ err }, 'retention purge failed'),
  idleMs: config.RETENTION_INTERVAL_MS,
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

const shutdown = async (signal: string) => {
  logger.info({ signal }, 'shutting down');
  await app.close();
  await relay.stop();
  await jobs.stop();
  providerInstances.stop();
  secretsManager?.destroy();
  retentionJobs.abort();
  await retentionDone;
  sqs.destroy();
  await service.close();
  await telemetry.shutdown();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: '0.0.0.0', port: config.PORT });
