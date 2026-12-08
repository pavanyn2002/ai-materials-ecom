// `pnpm start`: runs Communications. Migrations are a separate step (`pnpm db:migrate`).
import { startTelemetry, telemetryFromEnv } from '@platform/telemetry';
import {
  GetSecretValueCommand,
  ResourceNotFoundException,
  SecretsManagerClient,
} from '@aws-sdk/client-secrets-manager';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { SQSClient } from '@aws-sdk/client-sqs';
import { remoteAuthenticator, serviceTokenProvider } from '@platform/authz';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { createServiceDb } from '@platform/db-kit';
import { systemClock } from '@platform/kernel';
import { createLogger, emitMetric } from '@platform/kernel/logger';
import {
  cachedSecrets,
  createAdapterRegistry,
  envSecrets,
  secretsManagerSecrets,
} from '@platform/kernel/providers';
import { createIdentityClient } from '@platform/contracts/clients/identity';
import {
  consumeEvent,
  runUntilAborted,
  sqsRoutes,
  startEventRelay,
  startQueueConsumer,
} from '@platform/outbox';
import { buildApp, SERVICE_NAME } from './app';
import { createBrandCache } from './brand';
import { createBreaker, logChannel, sesEmailChannel, type Channel } from './channels';
import { createDispatcher } from './dispatch';
import { createNotifier } from './notify';
import { createCommsProviders } from './provider-instances';
import { followMarketingConsent } from './preferences';
import { forgetSessionDevices } from './push-devices';
import { mockMessagingProvider, type MessagingProvider, type PhoneChannel } from './providers';
import { webPushChannel } from './push';
import { identityResolver } from './recipients';
import { createRegistrations } from './registrations';
import { createRetention } from './retention';
import { createCommsSettings } from './settings';
import { smtpEmailChannel } from './smtp';
import { httpSns } from './sns';
import { createPublicSettingsCache } from './template-settings';
import { appDomains, loadConfig } from './config';
import { handleTemplateEvent, syncTemplates } from './read-model';
import { createSealer } from './seal';
import { senderAdapters } from './sender-adapters';
import { environmentSenders } from './senders';
import { createWhatsappBot, type CataloguePort, type OnboardingPort } from './whatsapp-bot';

const config = loadConfig();
// Where every link in a message opens: this deployment's app addresses (FI-13).
const domains = appDomains(config);
const logger = createLogger({ service: SERVICE_NAME, level: config.LOG_LEVEL });
logger.info({ platformEdition: config.PLATFORM_EDITION }, 'deployment edition');
const telemetry = startTelemetry(telemetryFromEnv(SERVICE_NAME));
const service = createServiceDb({ connectionString: config.DATABASE_URL, schema: SERVICE_NAME });
const serviceToken = serviceTokenProvider({
  identityUrl: config.IDENTITY_URL,
  clientId: config.COMMS_CLIENT_ID,
  clientSecret: config.COMMS_CLIENT_SECRET,
});

// The brand to send under is core-api's (R2-75): the product's name and the sender, refreshed every
// 30 seconds; the shipped brand until the first read. A read gives up after 3 seconds, so a stalled
// core-api cannot hold the refresh, and a sender outside the SES identity's domain is refused.
const coreApi = createCoreApiClient({ baseUrl: config.CORE_API_URL, getToken: serviceToken });
const brandApi = createCoreApiClient({
  baseUrl: config.CORE_API_URL,
  getToken: serviceToken,
  timeoutMs: 3_000,
});
const brand = createBrandCache({
  clock: systemClock,
  source: async (keys) => {
    const { data, response } = await brandApi.GET('/internal/settings/values', {
      params: { query: { keys: keys.join(',') } },
    });
    if (!data) throw new Error(`brand settings read failed: HTTP ${response.status}`);
    return data.values;
  },
  mailDomain: config.MAIL_DOMAIN,
  onError: (err) =>
    logger.warn({ err }, 'brand settings read failed; sending under the last values'),
  onRefused: (address, mailDomain) =>
    logger.warn(
      { address, mailDomain },
      'brand.email.from_address is outside the mail domain; sending from the last good sender',
    ),
});
// The first messages after a deploy go under the deployment's brand, not the shipped one.
const BRAND_BOOT_WAIT_MS = 10_000;
await brand.ready(BRAND_BOOT_WAIT_MS);
const from = brand.from;
const email: Channel =
  config.EMAIL_PROVIDER === 'ses'
    ? sesEmailChannel({
        client: new SESv2Client({ region: config.SES_REGION }),
        from,
        ...(config.SES_CONFIGURATION_SET ? { configurationSet: config.SES_CONFIGURATION_SET } : {}),
      })
    : config.EMAIL_PROVIDER === 'smtp'
      ? smtpEmailChannel({ host: config.SMTP_HOST, port: config.SMTP_PORT, from })
      : logChannel('email');
// SMS and WhatsApp (docs/design/messaging.md §6): the mock until the procured provider joins;
// config.ts keeps both stand-ins out of production.
const mock =
  config.SMS_PROVIDER === 'mock' || config.WHATSAPP_PROVIDER === 'mock'
    ? mockMessagingProvider({ secret: config.MESSAGING_WEBHOOK_SECRET ?? '' })
    : undefined;
const messaging: Partial<Record<PhoneChannel, MessagingProvider>> = {
  ...(config.SMS_PROVIDER === 'mock' && mock ? { sms: mock } : {}),
  ...(config.WHATSAPP_PROVIDER === 'mock' && mock ? { whatsapp: mock } : {}),
};
const phone = (kind: PhoneChannel) => messaging[kind]?.channel(kind) ?? logChannel(kind);
const vapid =
  config.PUSH_PROVIDER === 'webpush' &&
  config.VAPID_PUBLIC_KEY &&
  config.VAPID_PRIVATE_KEY &&
  config.VAPID_SUBJECT
    ? {
        publicKey: config.VAPID_PUBLIC_KEY,
        privateKey: config.VAPID_PRIVATE_KEY,
        subject: config.VAPID_SUBJECT,
      }
    : undefined;
const channels = {
  email,
  sms: phone('sms'),
  whatsapp: phone('whatsapp'),
  ...(vapid ? { push: webPushChannel(vapid) } : {}),
};
// Providers from the console (adaptability.md §8, R3-33): core-api's `provider_instance` items of
// Comms' kinds, each built with its secrets read by name through the task role (Terraform grants
// `<env>/providers/{email,sms,whatsapp,push}/*`), cached five minutes, never logged. The next
// message on a channel goes through the instance taking new work; with none, the channels above.
const production = config.NODE_ENV === 'production' && config.APP_ENV !== 'staging';
const secretsSource = config.PROVIDER_SECRETS ?? (config.NODE_ENV === 'production' ? 'aws' : 'env');
const secretsManager = secretsSource === 'aws' ? new SecretsManagerClient({}) : undefined;
const providerSecrets = cachedSecrets(
  secretsManager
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
    : envSecrets(),
);
const providerAdapters = createAdapterRegistry(senderAdapters({ from }));
const providerInstances = createCommsProviders({
  adapters: providerAdapters,
  read: async () => {
    const res = await brandApi.GET('/internal/customise/items', {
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
const senders = providerInstances.senders(environmentSenders(channels, messaging));
/** The name a phone channel's registrations are looked up under: the provider taking messages. */
const registeredName = (kind: PhoneChannel) => {
  const provider = senders.messaging(kind);
  return provider?.requiresRegisteredTemplate ? provider.name : undefined;
};
// Read at each event, so a switch takes the next one's registrations.
const registered = {
  get sms() {
    return registeredName('sms');
  },
  get whatsapp() {
    return registeredName('whatsapp');
  },
};
const registrations = createRegistrations({
  db: service.db,
  clock: systemClock,
  providers: messaging,
  senders,
});
const breaker = createBreaker({ clock: systemClock });

// `{{settings.<key>}}` in templates reads core-api's public values (configuration.md §10 S3),
// read once now and every minute after; a message naming one not read yet waits.
const publicSettings = createPublicSettingsCache({
  clock: systemClock,
  source: async () => {
    const res = await fetch(new URL('/v1/settings/public', config.CORE_API_URL), {
      signal: AbortSignal.timeout(3_000),
    });
    if (!res.ok) throw new Error(`public settings read failed: HTTP ${res.status}`);
    return ((await res.json()) as { values: Record<string, unknown> }).values;
  },
  onError: (err) => logger.warn({ err }, 'public settings read failed; keeping the last values'),
});
await publicSettings.refresh();

// The WhatsApp flows (whatsapp-onboarding.md §6.2): drafts at core-api, which may take a minute
// for a document; Catalogue's services and Network's trades for the lists.
const draftsApi = createCoreApiClient({
  baseUrl: config.CORE_API_URL,
  getToken: serviceToken,
  timeoutMs: 60_000,
});
const onboarding: OnboardingPort = {
  async saveDraft(input) {
    const { data, response } = await draftsApi.PUT('/internal/onboarding-drafts', { body: input });
    if (!data) throw new Error(`draft save failed: HTTP ${response.status}`);
    return data;
  },
  async addDocument(draftId, document) {
    const { data, response } = await draftsApi.POST('/internal/onboarding-drafts/{id}/documents', {
      params: { path: { id: draftId } },
      body: document,
    });
    if (data) return 'added';
    // core-api or Media would not take the file: the others go on (§7).
    if ([409, 413, 415, 422].includes(response.status)) return 'refused';
    throw new Error(`draft document failed: HTTP ${response.status}`);
  },
  async handover(draftId) {
    const { data, response } = await draftsApi.POST('/internal/onboarding-drafts/{id}/handover', {
      params: { path: { id: draftId } },
    });
    if (!data) throw new Error(`draft link failed: HTTP ${response.status}`);
    return data;
  },
  async discard(draftId) {
    const { data, response } = await draftsApi.POST('/internal/onboarding-drafts/{id}/discard', {
      params: { path: { id: draftId } },
    });
    // Gone already is as good as discarded.
    if (!data && response.status !== 404) {
      throw new Error(`draft discard failed: HTTP ${response.status}`);
    }
  },
};
const listsApi = createCoreApiClient({ baseUrl: config.CORE_API_URL, timeoutMs: 3_000 });
const catalogue: CataloguePort = {
  async services() {
    const { data, response } = await listsApi.GET('/v1/catalogue/services');
    if (!data) throw new Error(`services read failed: HTTP ${response.status}`);
    return data.services.map((s) => ({ code: s.code, name: s.name }));
  },
  async trades() {
    const { data, response } = await listsApi.GET('/v1/network/trades');
    if (!data) throw new Error(`trades read failed: HTTP ${response.status}`);
    return data.trades.map((t) => ({ code: t.code, name: t.name }));
  },
};
const whatsappFlows = { onboarding, catalogue, domains };
// The job loop's own view of the flows: hand-overs and the sweep.
const bot =
  config.COMMS_DATA_KEY && messaging.whatsapp
    ? createWhatsappBot({
        db: service.db,
        clock: systemClock,
        sealer: createSealer(config.COMMS_DATA_KEY),
        provider: messaging.whatsapp,
        ...whatsappFlows,
        brandName: brand.productName,
        logger,
        edition: config.PLATFORM_EDITION,
      })
    : undefined;

// Staff lists, the phone channels' order, retention and the notification centre's window on
// core-api's register (configuration.md S3): kept 30 seconds; while core-api cannot answer, the
// last values, else the shipped ones.
const settingsApi = createCoreApiClient({
  baseUrl: config.CORE_API_URL,
  getToken: serviceToken,
  timeoutMs: 3_000,
});
const settings = createCommsSettings({
  clock: systemClock,
  read: async (keys) => {
    const res = await settingsApi.GET('/internal/settings/values', {
      params: { query: { keys: keys.join(',') } },
    });
    if (!res.data) throw new Error(`settings read failed: HTTP ${res.response.status}`);
    return res.data.values;
  },
  onError: (err) => logger.warn({ err }, 'comms settings read failed; last values kept'),
  onUnknown: (keys) => {
    if (keys.length > 0) logger.error({ keys }, 'core-api does not know these settings');
  },
});

const app = await buildApp({
  db: service.db,
  clock: systemClock,
  edition: config.PLATFORM_EDITION,
  auth: remoteAuthenticator({ identityUrl: config.IDENTITY_URL, serviceToken }),
  hmacKey: config.COMMS_HMAC_KEY,
  channels,
  breaker,
  sns: httpSns(config.SES_EVENTS_TOPIC_ARN),
  messaging,
  senders,
  providers: {
    adapters: providerAdapters,
    secrets: providerSecrets,
    env: config.APP_ENV,
    production,
  },
  ...(config.COMMS_DATA_KEY ? { dataKey: config.COMMS_DATA_KEY } : {}),
  ...(vapid ? { vapidPublicKey: vapid.publicKey } : {}),
  brandName: brand.productName,
  settings: publicSettings.values,
  register: settings,
  whatsappFlows,
  domains,
  logger,
});

// Event-driven notifications: the consumer queues deliveries, the dispatcher sends them.
const identity = createIdentityClient({ baseUrl: config.IDENTITY_URL, getToken: serviceToken });
const resolver = identityResolver(
  identity,
  {
    finance: config.FINANCE_ALERT_EMAILS,
    presales: config.PRESALES_ALERT_EMAILS,
    support: config.SUPPORT_ALERT_EMAILS,
  },
  settings,
);
const notifier = createNotifier({
  clock: systemClock,
  brandName: brand.productName,
  resolver,
  channels: vapid ? ['email', 'sms', 'whatsapp', 'push'] : ['email', 'sms', 'whatsapp'],
  domains,
  registered,
  settings,
  edition: config.PLATFORM_EDITION,
  onLanguageFailed: (templateKey, err) =>
    logger.warn({ err, templateKey }, 'language template unusable; its readers get English'),
});
const dispatcher = createDispatcher({
  db: service.db,
  clock: systemClock,
  hmacKey: config.COMMS_HMAC_KEY,
  brandName: brand.productName,
  channels,
  senders,
  breaker,
  resolver,
  settings: publicSettings.values,
  logger,
  register: settings,
  domains,
});
const jobs = new AbortController();
const jobsDone = runUntilAborted({
  signal: jobs.signal,
  work: async () =>
    (await dispatcher.dispatchDue()) +
    (await registrations.refresh()) +
    ((await bot?.handOverDue()) ?? 0) +
    ((await bot?.discardDue()) ?? 0),
  onError: (err) => logger.error({ err }, 'comms job failed'),
  idleMs: config.JOBS_INTERVAL_MS,
});
// Erases inbox messages a year old (messaging.md Q3) and message variables past their retention on
// their own loop, so a backlog or a stalled core-api (each purge confirms its retention first) never
// holds up deliveries. One run drains the backlog, so the loop always rests a full interval after it.
const retention = createRetention({ db: service.db, clock: systemClock, logger, settings });
const retentionDone = runUntilAborted({
  signal: jobs.signal,
  work: async () => {
    await retention.purgeMessages(jobs.signal);
    await dispatcher.purgePayloads();
    // Idle WhatsApp flows end and keep nothing (whatsapp-onboarding.md W4).
    await bot?.sweep();
    return 0;
  },
  onError: (err) => logger.error({ err }, 'inbox retention purge failed'),
  idleMs: config.RETENTION_INTERVAL_MS,
});

// Load published templates before taking traffic; events keep the copy current afterwards. When
// core-api is not up yet (services starting together), the load is retried in the background
// until it succeeds: templates published before Comms started send no event it could catch up on,
// and without them no code or notice can be sent.
const loadTemplates = () =>
  syncTemplates(service.db, systemClock, async () => {
    const { data, response } = await coreApi.GET('/internal/templates/published', {
      params: { query: { type: 'message' } },
    });
    if (!response.ok || !data) throw new Error(`template feed failed with HTTP ${response.status}`);
    return data.templates;
  });
const TEMPLATE_RETRY_MAX_MS = 60_000;
try {
  logger.info({ loaded: await loadTemplates() }, 'templates synced');
} catch (err) {
  logger.warn({ err }, 'template sync failed; retrying in the background');
  void (async () => {
    for (
      let delay = 2_000;
      !jobs.signal.aborted;
      delay = Math.min(delay * 2, TEMPLATE_RETRY_MAX_MS)
    ) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (jobs.signal.aborted) return;
      try {
        logger.info({ loaded: await loadTemplates() }, 'templates synced');
        return;
      } catch (retryErr) {
        logger.warn({ err: retryErr, nextInMs: delay * 2 }, 'template sync failed again');
      }
    }
  })();
}

const sqs = new SQSClient({});
const consumer = startQueueConsumer({
  client: sqs,
  queueUrl: config.EVENTS_QUEUE_URL,
  onError: (err) => logger.error({ err }, 'event handling failed'),
  handle: async (raw) => {
    await consumeEvent(service.db, {
      consumer: 'comms',
      raw,
      // Identity is asked before the transaction opens (the inbox pattern).
      prepare: (event) => notifier.recipientsOf(event),
      handle: async (event, tx, recipients) => {
        await handleTemplateEvent(tx, event, systemClock);
        await followMarketingConsent(tx, event, systemClock, settings);
        await forgetSessionDevices(tx, event);
        await notifier.handle(tx, event, recipients);
      },
    });
  },
});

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
  await consumer.stop();
  jobs.abort();
  await Promise.all([jobsDone, retentionDone]);
  await relay.stop();
  providerInstances.stop();
  secretsManager?.destroy();
  sqs.destroy();
  await service.close();
  await telemetry.shutdown();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: '0.0.0.0', port: config.PORT });
