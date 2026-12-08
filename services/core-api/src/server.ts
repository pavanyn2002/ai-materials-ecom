// `pnpm start`: runs core-api. Migrations are a separate step (`pnpm db:migrate`).
import { reportError, startTelemetry, telemetryFromEnv } from '@platform/telemetry';
import { SQSClient } from '@aws-sdk/client-sqs';
import {
  GetSecretValueCommand,
  ResourceNotFoundException,
  SecretsManagerClient,
} from '@aws-sdk/client-secrets-manager';
import {
  anthropicAiProvider,
  bedrockAiProvider,
  mockAiProvider,
  mockTranscription,
} from '@platform/ai';
import { remoteAuthenticator, serviceTokenProvider } from '@platform/authz';
import { createServiceDb, pruneIdempotencyKeys } from '@platform/db-kit';
import { AppError, partOn, productOn, systemClock, type EditionPart } from '@platform/kernel';
import { createLogger, emitMetric } from '@platform/kernel/logger';
import {
  cachedSecrets,
  envSecrets,
  secretsManagerSecrets,
  type SecretsPort,
} from '@platform/kernel/providers';
import {
  consumeEvent,
  runUntilAborted,
  sqsRoutes,
  startEventRelay,
  startQueueConsumer,
} from '@platform/outbox';
import {
  buildApp,
  coreModules,
  createCoreCustomise,
  customFieldsFor,
  createCoreSettings,
  DB_SCHEMA,
  PROVIDER_ADAPTERS,
  PROVIDER_INSTANCE,
  SERVICE_NAME,
  type CoreApiDeps,
} from './app';
import { crmServiceFor } from './crm-wiring';
import { videoOf } from './providers-wiring';
import { createCoreProviders, type RemoteTester } from './modules/providers';
import { createMediaService, s3MediaStore } from './modules/media';
import { intentExpiry } from './modules/settings';
import { createCommsClient } from '@platform/contracts/clients/comms';
import { createIdentityClient } from '@platform/contracts/clients/identity';
import { createPaymentsClient } from '@platform/contracts/clients/payments';
import {
  createNetworkService,
  mockVerificationProvider,
  paymentsBillingGateway,
  paymentsMoneyGateway,
  paymentsPayoutGateway,
  unavailableBillingGateway,
  unavailableMoneyGateway,
  unavailablePayoutGateway,
} from './modules/network';
import { paymentsMilestones, unavailableMilestonePayments } from './modules/payments-client';
import {
  createSchedulingService,
  googleMeet,
  mockVideoMeetings,
  type Contacts,
} from './modules/scheduling';
import { mockCallTracking, mockLeadAds } from './modules/crm';
import { loadConfig } from './config';
import { MATERIALS, PROJECTS } from './editions/load';
import type { ServerDepsKit, ServerKit } from './editions/server-kit';
import { createStagingClock } from './staging-clock';
import { commsNotifier } from './automation-ports';
import type { ConsentLookup, PersonalDataPart, StepUpLookup } from './modules/privacy';
import { remotePart } from './privacy-ports';
import { mockGstServices } from './modules/gst';
import { paymentsCustomerLedger } from './modules/statement';
import {
  mockInvoiceFinancePartner,
  mockLendingPartner,
  paymentsLenderPlans,
} from './modules/financing';
import { instalmentPaise } from './modules/pricing';

const config = loadConfig();
// The fixed-clock hook (adaptability.md §10.4, ADR-0021): staging only; config refuses it
// elsewhere. The registers and the modules read its clock, moved only inside a request that asks.
const stagingClock = config.STAGING_CLOCK_HOOK ? createStagingClock(systemClock) : undefined;
const clock = stagingClock?.clock ?? systemClock;
const logger = createLogger({ service: SERVICE_NAME, level: config.LOG_LEVEL });
const telemetry = startTelemetry(telemetryFromEnv(SERVICE_NAME));
const service = createServiceDb({ connectionString: config.DATABASE_URL, schema: DB_SCHEMA });
const serviceToken = serviceTokenProvider({
  identityUrl: config.IDENTITY_URL,
  clientId: config.CORE_API_CLIENT_ID,
  clientSecret: config.CORE_API_CLIENT_SECRET,
});
const mediaStore = s3MediaStore({
  bucket: config.MEDIA_BUCKET,
  publicBaseUrl: config.MEDIA_PUBLIC_BASE_URL,
  signingEndpoint: config.MEDIA_SIGNING_ENDPOINT,
});
// shortcut: the mock is the only verification adapter until D17 procurement picks a provider;
// config.ts refuses it in production.
const verification = mockVerificationProvider();
// shortcut: likewise the GST services mock until D36 procurement; config.ts refuses it in production.
const gst = mockGstServices();
const payments = config.PAYMENTS_URL
  ? createPaymentsClient({ baseUrl: config.PAYMENTS_URL, getToken: serviceToken })
  : undefined;
const payouts = payments ? paymentsPayoutGateway(payments) : unavailablePayoutGateway();
// A vendor's statement, invoices and payment links for Pro (docs/design/pro-app.md §4).
const money = payments ? paymentsMoneyGateway(payments) : unavailableMoneyGateway();
// An intent's time to pay is the register's (configuration.md S3); `settings` loads below, before
// the app serves, and is read only when an intent is made.
const expiry = (method: 'checkout' | 'bank_transfer') =>
  intentExpiry(settings, method, systemClock.now());
const milestonePayments = payments
  ? paymentsMilestones(payments, expiry)
  : unavailableMilestonePayments();
// The Pro subscription's billing (docs/design/pro-subscription.md §6).
const billing = payments ? paymentsBillingGateway(payments) : unavailableBillingGateway();
// A customer's payments and refunds for their statement page (TF-UI-11); unset answers 503.
const customerLedger = payments ? paymentsCustomerLedger(payments, logger) : undefined;
// shortcut: the mock is the only lending partner until procurement (financing.md Q1); config.ts
// refuses it in production.
const lender =
  config.LENDING_PROVIDER === 'mock' && config.LENDING_WEBHOOK_SECRET
    ? mockLendingPartner(config.LENDING_WEBHOOK_SECRET, {
        now: () => systemClock.now(),
        instalment: instalmentPaise,
      })
    : undefined;
// shortcut: the same mock stands in for the invoice discounting lender (lender-financing.md Q1,
// TX-05) until the owner chooses one; config.ts refuses it in production.
const invoiceLender =
  config.LENDING_PROVIDER === 'mock' && config.LENDING_WEBHOOK_SECRET
    ? mockInvoiceFinancePartner(config.LENDING_WEBHOOK_SECRET, { now: () => systemClock.now() })
    : undefined;
// The lenders' EMI plans at the aggregator, for the EMI calculator in every edition (E-D7).
const lenderPlans = payments ? paymentsLenderPlans(payments, systemClock) : undefined;
// Google Calendar with Meet where configured (video-meetings.md §6, D37); the mock otherwise,
// which config.ts refuses in production.
const video =
  config.VIDEO_PROVIDER === 'google'
    ? googleMeet({
        serviceAccountEmail: config.GOOGLE_CALENDAR_SA_EMAIL!,
        privateKey: config.GOOGLE_CALENDAR_SA_PRIVATE_KEY!,
        calendarUser: config.GOOGLE_CALENDAR_USER!,
        calendarId: config.GOOGLE_CALENDAR_ID,
      })
    : mockVideoMeetings(config.VIDEO_LINK_BASE_URL);
// The CRM reads a WhatsApp or SMS thread's number from Comms (docs/design/crm.md §4).
const comms = config.COMMS_URL
  ? createCommsClient({ baseUrl: config.COMMS_URL, getToken: serviceToken })
  : undefined;
// Projects' sites live in Identity; only the customer's own come back (projects.md §6).
const identity = createIdentityClient({ baseUrl: config.IDENTITY_URL, getToken: serviceToken });
const addresses: CoreApiDeps['addresses'] = async (customerId, ids) => {
  const { data, response } = await identity
    .POST('/internal/addresses/resolve', {
      body: { owner: { kind: 'user', id: customerId }, ids: [...ids] },
    })
    .catch(() => ({ data: undefined, response: { status: 0 } }));
  if (!data) {
    logger.error({ status: response.status }, 'address lookup failed');
    throw new AppError('ADDRESS_LOOKUP_UNAVAILABLE', 503, 'Addresses are unavailable; try again.');
  }
  return data.addresses;
};
// A business's sites are its own addresses in Identity (docs/design/purchasing.md P6).
const orgAddresses: CoreApiDeps['orgAddresses'] = async (orgId, ids) => {
  const { data, response } = await identity
    .POST('/internal/addresses/resolve', {
      body: { owner: { kind: 'org', id: orgId }, ids: [...ids] },
    })
    .catch(() => ({ data: undefined, response: { status: 0 } }));
  if (!data) {
    logger.error({ status: response.status }, 'organisation address lookup failed');
    throw new AppError('ADDRESS_LOOKUP_UNAVAILABLE', 503, 'Addresses are unavailable; try again.');
  }
  return data.addresses;
};
// Growth counts a referral for new accounts only (docs/design/growth.md G1).
const subjects: CoreApiDeps['subjects'] = async (refs) => {
  const { data, response } = await identity
    .POST('/internal/subjects/facts', { body: { refs: [...refs] } })
    .catch(() => ({ data: undefined, response: { status: 0 } }));
  if (!data) {
    logger.error({ status: response.status }, 'subject facts lookup failed');
    throw new AppError('REFERRALS_UNAVAILABLE', 503, 'Referrals are unavailable; try again.');
  }
  return new Map(
    data.subjects.map((s) => [
      s.ref,
      { createdAt: new Date(s.createdAt), orgKind: s.orgKind, memberIds: s.memberIds },
    ]),
  );
};
// A business's members and roles, asked when a site's supervisor is set (pro-team.md T5), and
// their names, shown with a site's supervisor (projects.md §13 S4).
const teamMembers: CoreApiDeps['teamMembers'] = async (orgId) => {
  const { data, response } = await identity
    .POST('/internal/subjects/facts', {
      body: { refs: [orgId] },
      signal: AbortSignal.timeout(10_000),
    })
    .catch(() => ({ data: undefined, response: { status: 0 } }));
  if (!data) {
    logger.error({ status: response.status }, 'team members lookup failed');
    throw new AppError('MEMBERS_UNAVAILABLE', 503, 'The team is unavailable; try again.');
  }
  return data.subjects.find((s) => s.ref === orgId)?.members ?? [];
};
// A client's verified phone and email, asked on each review and decision, never stored
// (client-boards.md C3, C4).
const contactsOf: CoreApiDeps['contactsOf'] = async (userId) => {
  const { data, response } = await identity
    .POST('/internal/recipients', {
      body: { refs: [userId] },
      signal: AbortSignal.timeout(10_000),
    })
    .catch(() => ({ data: undefined, response: { status: 0 } }));
  if (!data) {
    logger.error({ status: response.status }, 'recipient lookup failed');
    throw new AppError('IDENTITY_UNAVAILABLE', 503, 'Sign-in details are unavailable; try again.');
  }
  const found = data.recipients.find((r) => r.userId === userId);
  return { phone: found?.phone ?? null, email: found?.email ?? null };
};
const crm: CoreApiDeps['crm'] = {
  dataKey: config.CORE_API_DATA_KEY,
  hmacKey: config.CORE_API_HMAC_KEY,
  conversations: {
    async get(conversationId) {
      if (!comms) throw new Error('COMMS_URL is not set');
      const { data, response } = await comms.GET('/internal/conversations/{id}', {
        params: { path: { id: conversationId } },
      });
      if (!data) throw new Error(`conversation lookup failed with HTTP ${response.status}`);
      return data;
    },
  },
  // L4: the alarm watches this metric (crm.md §6).
  onBreach: () =>
    emitMetric(logger, {
      namespace: 'platform/crm',
      name: 'LeadSlaBreached',
      value: 1,
      unit: 'Count',
      dimensions: { service: SERVICE_NAME },
    }),
  // shortcut: mocks until voice and ad-platform procurement (crm.md Q3); config.ts refuses them
  // in production.
  leadAds:
    config.LEAD_ADS_PROVIDER === 'mock' && config.LEAD_ADS_WEBHOOK_SECRET
      ? mockLeadAds(config.LEAD_ADS_WEBHOOK_SECRET)
      : undefined,
  calls:
    config.CALL_PROVIDER === 'mock' && config.CALL_WEBHOOK_SECRET
      ? mockCallTracking(config.CALL_WEBHOOK_SECRET)
      : undefined,
};
/**
 * Comms' answer to a thread call: a client error (a reused message id, a vendor before the
 * contract) keeps its code and status; anything else is an outage, which the routes call 503.
 */
function threadFailure(
  doing: string,
  status: number,
  error: { error?: { code?: string; message?: string } } | undefined,
): Error {
  const code = error?.error?.code;
  if (status >= 400 && status < 500 && code) {
    return new AppError(code, status, error.error?.message ?? 'The message was refused.');
  }
  return new Error(`thread ${doing} failed with HTTP ${status}`);
}
// A project-thread message withheld under a takedown order (intermediary-takedowns.md §5): Comms
// replaces its text and returns the original once; a message it does not know is not found.
const takedownMessages: CoreApiDeps['takedownMessages'] = comms && {
  async withhold(messageId) {
    const { data, error, response } = await comms.POST(
      '/internal/project-threads/messages/{messageId}/withhold',
      { params: { path: { messageId } } },
    );
    if (response.status === 404) return { found: false };
    if (!data) throw threadFailure('withhold', response.status, error);
    return { found: true, withheld: data.withheld, original: data.original };
  },
};
// The AI gateway's provider (docs/design/ai-gateway.md §6, D24); `off` leaves every purpose off.
const aiProvider =
  config.AI_PROVIDER === 'mock'
    ? mockAiProvider()
    : config.AI_PROVIDER === 'anthropic'
      ? anthropicAiProvider({ apiKey: config.ANTHROPIC_API_KEY })
      : config.AI_PROVIDER === 'bedrock'
        ? bedrockAiProvider({ region: config.AI_AWS_REGION })
        : undefined;
// Data rights (docs/design/data-rights.md §4.2, §6): when the person's session last confirmed a
// step-up code, and each service's part through its client, Identity last. A service this
// deployment cannot reach fails its part, so the request waits for a person instead of skipping it.
const stepUp: StepUpLookup = async (userId, sessionId) => {
  const { data, response } = await identity.GET('/internal/sessions/{sessionId}/step-up', {
    params: { path: { sessionId }, query: { userId } },
    signal: AbortSignal.timeout(10_000),
  });
  if (!data) throw new Error(`step-up lookup failed with HTTP ${response.status}`);
  return data.stepUpAt ? new Date(data.stepUpAt) : null;
};
// The account consent a data request acts under (dpdp-loose-ends.md A3): its id and version only.
const consentOf: ConsentLookup = async (userId) => {
  const { data, response } = await identity.GET('/internal/personal-data/{userId}/consent', {
    params: { path: { userId } },
    signal: AbortSignal.timeout(10_000),
  });
  if (!data) throw new Error(`consent lookup failed with HTTP ${response.status}`);
  return data.consent && { id: data.consent.id, noticeVersion: data.consent.noticeVersion };
};
const onUser = (userId: string) => ({
  params: { path: { userId } },
  // An erase is idempotent, so a call cut off here is simply tried again (§7).
  signal: AbortSignal.timeout(60_000),
});
const unconfigured = (name: string): PersonalDataPart => {
  const fail = async (): Promise<never> => {
    throw Object.assign(new Error(`${name} is not configured`), {
      code: `${name.toUpperCase()}_UNCONFIGURED`,
    });
  };
  return { name, export: fail, blockers: fail, erase: fail };
};
const serviceParts: PersonalDataPart[] = [
  payments
    ? remotePart('payments', {
        export: (userId) => payments.GET('/internal/personal-data/{userId}', onUser(userId)),
        blockers: (userId) =>
          payments.GET('/internal/personal-data/{userId}/blockers', onUser(userId)),
        erase: (userId, requestId) =>
          payments.POST('/internal/personal-data/{userId}/erase', {
            ...onUser(userId),
            body: { requestId },
          }),
      })
    : unconfigured('payments'),
  comms
    ? remotePart('comms', {
        export: (userId) => comms.GET('/internal/personal-data/{userId}', onUser(userId)),
        blockers: (userId) =>
          comms.GET('/internal/personal-data/{userId}/blockers', onUser(userId)),
        erase: (userId, requestId) =>
          comms.POST('/internal/personal-data/{userId}/erase', {
            ...onUser(userId),
            body: { requestId },
          }),
      })
    : unconfigured('comms'),
  remotePart('identity', {
    export: (userId) => identity.GET('/internal/personal-data/{userId}', onUser(userId)),
    blockers: (userId) => identity.GET('/internal/personal-data/{userId}/blockers', onUser(userId)),
    erase: (userId, requestId) =>
      identity.POST('/internal/personal-data/{userId}/erase', {
        ...onUser(userId),
        body: { requestId },
      }),
  }),
];
// The settings register: boot fails if it cannot load (configuration.md §7).
// The deployment mode's shipped defaults apply (platform-mode.md M4).
const settings = createCoreSettings({ db: service.db, clock, logger, mode: config.PLATFORM_MODE });
logger.info(
  { platformMode: config.PLATFORM_MODE, platformEdition: config.PLATFORM_EDITION },
  'deployment mode and edition',
);
await settings.start();
// The definition register: loads, then disables what this release no longer offers (A5).
const customise = createCoreCustomise({ db: service.db, clock, settings, logger });
const disabled = await customise.start();
if (disabled.length > 0) logger.warn({ disabled }, 'definitions disabled at boot');
// Automations' notifications (adaptability.md §6.3): Identity's contacts, then Comms' send, which
// applies consent, quiet hours and DLT. Without Comms they are retried and dead-lettered.
const automationNotifier = comms
  ? commsNotifier(
      {
        async recipients(refs) {
          const { data, response } = await identity.POST('/internal/recipients', {
            body: { refs },
            signal: AbortSignal.timeout(10_000),
          });
          if (!data) throw new Error(`recipient lookup failed with HTTP ${response.status}`);
          return data.recipients;
        },
        async send(body) {
          const { data, response } = await comms.POST('/internal/send', {
            body: body as never,
            signal: AbortSignal.timeout(10_000),
          });
          if (!data) throw new Error(`comms send failed with HTTP ${response.status}`);
          return { status: data.status };
        },
      },
      settings,
    )
  : undefined;
// Providers from the console (adaptability.md §8, D-ADAPT-14): each instance's secrets read by
// name through the task role, kept in memory (re-read every few minutes, so a rotated value is
// taken without a redeploy), never logged. LocalStack and CI read environment variables instead.
const secretsManager = config.PROVIDER_SECRETS === 'aws' ? new SecretsManagerClient({}) : null;
/** Each read goes to the source: the test connection reads the secret as it is now (§8). */
const secretsNow: SecretsPort = secretsManager
  ? secretsManagerSecrets(async (name) => {
      try {
        const answer = await secretsManager.send(new GetSecretValueCommand({ SecretId: name }));
        return answer.SecretString;
      } catch (error) {
        // Not put yet: the instance is not ready and its test says the secret is missing.
        if (error instanceof ResourceNotFoundException) return undefined;
        throw error;
      }
    })
  : envSecrets();
const providerSecrets: SecretsPort = cachedSecrets(secretsNow);
// Stand-in adapters are refused in production proper, as the config.ts refinements (not staging).
const productionProper = config.NODE_ENV === 'production' && config.APP_ENV !== 'staging';
const providers = createCoreProviders({
  customise,
  kind: PROVIDER_INSTANCE,
  adapters: PROVIDER_ADAPTERS,
  secrets: providerSecrets,
  clock: systemClock,
  env: config.APP_ENV,
  production: productionProper,
  logger,
});
await providers.start();
// Payments' kinds (its aggregator, escrow bank and e-invoicing) and Comms' senders (R3-33) are
// tested there, with that service's adapters and secrets; the answer is ok or a reason only.
const PROVIDER_TEST_TIMEOUT_MS = 20_000;
const remoteProviderTest: RemoteTester = async (owner, spec) => {
  // An instance's secrets live under its name; without one, none is read.
  const name = spec.name;
  if (!name) return { ok: false, reason: 'secret_name_invalid' };
  const body = {
    kind: spec.kind,
    adapter: spec.adapter,
    config: (spec.config ?? {}) as Record<string, unknown>,
    ...(spec.secretRef ? { secretRef: spec.secretRef } : {}),
    ...(spec.webhookSecretRef ? { webhookSecretRef: spec.webhookSecretRef } : {}),
    name,
  };
  const ask = async () => {
    const signal = AbortSignal.timeout(PROVIDER_TEST_TIMEOUT_MS);
    if (owner === 'payments' && payments) {
      return (await payments.POST('/internal/providers/test', { body, signal })).data;
    }
    if (owner === 'comms' && comms) {
      return (await comms.POST('/internal/providers/test', { body, signal })).data;
    }
    return undefined;
  };
  const data = await ask().catch(() => undefined);
  if (!data) return { ok: false, reason: 'unreachable' };
  return data.ok ? { ok: true } : { ok: false, reason: data.reason ?? 'failed' };
};
/** What each product's dependencies are made from (editions/server-kit.ts). */
const productKit: ServerDepsKit = {
  config,
  logger,
  clock: systemClock,
  payments,
  comms,
  identity,
  expiry,
  threadFailure,
};
const deps: CoreApiDeps = {
  platformMode: config.PLATFORM_MODE,
  platformEdition: config.PLATFORM_EDITION,
  db: service.db,
  clock,
  settings,
  customise,
  auth: remoteAuthenticator({ identityUrl: config.IDENTITY_URL, serviceToken }),
  mediaStore,
  verification,
  gst,
  payouts,
  money,
  milestonePayments,
  billing,
  customerLedger,
  lender,
  invoiceLender,
  lenderPlans,
  video,
  addresses,
  orgAddresses,
  subjects,
  teamMembers,
  contactsOf,
  takedownMessages,
  // A takedown order still open at its deadline (intermediary-takedowns.md T6): ids only.
  onTakedownBreach: (order) =>
    logger.warn(
      { takedownId: order.id, kind: order.kind, dueAt: order.dueAt.toISOString() },
      'takedown order breached its deadline',
    ),
  crm,
  logger,
  ai: aiProvider && { provider: aiProvider },
  // Vendors' voice notes (ai-quote-drafts.md §6); `off` leaves drafts without them.
  transcription: config.TRANSCRIPTION_PROVIDER === 'mock' ? mockTranscription() : undefined,
  // Sellers' webhooks over the pinned HTTPS transport; local hosts only in development (W1).
  webhooks: {
    insecureHosts: config.WEBHOOK_INSECURE_HOSTS?.split(',').map((h) => h.trim().toLowerCase()),
  },
  dataRights: { stepUp, consentOf, services: serviceParts },
  // A personal-data breach's notice still unrecorded at its deadline (dpdp-loose-ends.md B3): ids
  // and the clock only.
  onBreachOverdue: (late) =>
    logger.warn(
      { breachId: late.id, notice: late.kind, dueAt: late.dueAt.toISOString() },
      'personal-data breach notice overdue',
    ),
  automations: { notifier: automationNotifier },
  // Each product's own, wherever it is part of the build (editions.md §4.2).
  ...MATERIALS.builder?.server.deps(productKit),
  ...PROJECTS.builder?.server.deps(productKit),
  // Configuration packages name the release and deployment they come from (adaptability.md §10.1).
  // A production build that does not say which deployment it is (APP_ENV unset, so `development`)
  // reports `unknown`: `pnpm config:refresh --activate` refuses it rather than take it for a
  // developer's stack (§10.4).
  release: {
    version: config.SENTRY_RELEASE ?? 'local',
    environment:
      config.NODE_ENV === 'production' && config.APP_ENV === 'development'
        ? 'unknown'
        : config.APP_ENV,
  },
  stagingClock,
  // Providers from the console (adaptability.md §8): new work to the active instance.
  providers: {
    instances: providers,
    // A test reads the secret now, not the running instances' cached copy (a rotation's re-test).
    secrets: secretsNow,
    env: config.APP_ENV,
    production: productionProper,
    remote: remoteProviderTest,
  },
};
const app = await buildApp(deps);

const jobs = new AbortController();
/**
 * The edition's parts (editions.md §4.2): the jobs and event handlers of a product the edition
 * leaves out never start, so that product's records are never touched (E2).
 */
const on = (part: EditionPart) => partOn(config.PLATFORM_EDITION, part);
const jobsOf = (part: EditionPart) => (on(part) ? jobs.signal : AbortSignal.abort());
// The media sweep: abandoned uploads and files past their retention (docs/design/media.md §7).
// Custom fields' activation job (docs/design/adaptability.md §6.1): filterable fields' indexes
// built and dropped, deleted fields' values purged; after each register change on any instance.
const customFields = customFieldsFor({ db: service.db, clock: systemClock, customise, logger });
const reconcilingFields = runUntilAborted({
  signal: jobs.signal,
  work: async () => {
    await customise.refresh();
    await customFields.reconcile();
    return 0;
  },
  onError: (err) => logger.error({ err }, 'custom field indexes failed'),
  idleMs: Math.min(config.JOBS_INTERVAL_MS, 30_000),
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
const media = createMediaService({
  db: service.db,
  clock: systemClock,
  store: mediaStore,
  settings,
});
const sweeping = runUntilAborted({
  signal: jobs.signal,
  work: () => media.sweep(),
  onError: (err) => logger.error({ err }, 'media sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
});
// Background-check results and lapsed checks (docs/design/network.md §6).
const network = createNetworkService({
  db: service.db,
  clock: systemClock,
  provider: verification,
  // Checks keep the instance that started them (adaptability.md §8).
  providers: providers.set('verification', verification, (p) => p.name),
  payouts,
  keys: { dataKey: crm.dataKey, hmacKey: crm.hmacKey },
});
const polling = runUntilAborted({
  signal: jobs.signal,
  work: () => network.poll(),
  onError: (err) => logger.error({ err }, 'network poll failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});

/**
 * Meeting invitees' addresses, asked of Identity on every attempt and never stored (ADR-0013,
 * video-meetings.md §3). The mock invites nobody, so it needs none.
 */
const contacts: Contacts | undefined =
  config.VIDEO_PROVIDER === 'google'
    ? async (refs) => {
        const { data, response } = await identity
          .POST('/internal/recipients', {
            body: { refs: [...new Set(refs)] },
            // A hung Identity must not outlast the sync's lease.
            signal: AbortSignal.timeout(10_000),
          })
          .catch(() => ({ data: undefined, response: { status: 0 } }));
        if (!data) throw new Error(`recipient lookup failed with HTTP ${response.status}`);
        const emails = new Map<string, string[]>();
        for (const r of data.recipients) {
          if (r.email) emails.set(r.ref, [...(emails.get(r.ref) ?? []), r.email]);
        }
        return emails;
      }
    : undefined;
// Booking reminders 24 hours and 1 hour ahead (docs/design/scheduling.md §5, slice B), and the
// meeting sync (video-meetings.md §3).
const scheduling = createSchedulingService({
  db: service.db,
  clock: systemClock,
  video: videoOf(deps),
  settings,
  contacts,
  // Ids, attempts and the provider's status only: never an address (V5).
  onMeetingError: (err, context) => {
    logger.warn({ ...context, error: (err as Error).message }, 'meeting sync failed');
    reportError(err, { ...context, step: 'video.sync' });
  },
});
const reminding = runUntilAborted({
  signal: jobs.signal,
  work: () => scheduling.remindDue(),
  onError: (err) => logger.error({ err }, 'booking reminders failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});

const syncingMeetings = runUntilAborted({
  signal: jobs.signal,
  work: () => scheduling.syncMeetings(),
  onError: (err) => logger.error({ err }, 'meeting sync failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});

// First-response breaches (crm.md L4).
const crmService = crmServiceFor({
  db: service.db,
  clock: systemClock,
  crm,
  video,
  settings,
  providers: deps.providers,
});
const sweepingSla = runUntilAborted({
  signal: jobs.signal,
  work: () => crmService.sweepSla(),
  onError: (err) => logger.error({ err }, 'lead SLA sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});

// The shared modules' jobs; each product's are its builder's (editions/<product>/server.ts).
const {
  support,
  ai,
  promotions,
  growth,
  certification,
  style,
  recommendations,
  marketRates,
  network: tradeNetwork,
  rulePacks,
  aftersales,
  serviceRequests,
  amc,
  privacyRunner,
  approvals,
} = coreModules(deps);
// Data requests: due erasures, parts to retry, bundles to follow and downloads to expire
// (docs/design/data-rights.md §3, §7).
const runningDataRequests = runUntilAborted({
  signal: jobs.signal,
  work: () => privacyRunner.process(),
  onError: (err) => logger.error({ err }, 'data request job failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
// In March, Finance is reminded weekly of yearly statutory keys with no row from 1 April
// (configuration.md §10 S5).
// Warranties past their end expire and those ending soon are reminded, from 08:00 IST
// (warranties.md §3, Q8; the hour and lead time are settings).
const remindingWarranties = runUntilAborted({
  signal: jobs.signal,
  work: () => aftersales.sweep(),
  onError: (err) => logger.error({ err }, 'warranty sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
// AMC plans from 08:00 IST: plans past their last day end, their untaken visits refunded; each
// visit's window opening and the renewal reminders reach the customer (amc-plans.md §3, §6).
// Service requests (warranties.md W4, Q7, §3): missed deadlines alert Support once, revisits
// never confirmed are resolved, and bookings or paid jobs changed elsewhere are followed.
const sweepingRequests = runUntilAborted({
  signal: jobs.signal,
  work: () => serviceRequests.sweep(),
  onError: (err) => logger.error({ err }, 'service request sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
const sweepingAmc = runUntilAborted({
  signal: jobsOf('aftersales.amc'),
  work: () => amc.sweep(),
  onError: (err) => logger.error({ err }, 'AMC plan sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
const remindingPacks = runUntilAborted({
  signal: jobs.signal,
  work: () => rulePacks.remindDue(),
  onError: (err) => logger.error({ err }, 'rule pack reminder failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
// Approval steps past their SLA, escalated or announced once each (adaptability.md §6.2, R3-26).
const sweepingApprovals = runUntilAborted({
  signal: jobs.signal,
  work: () => approvals.sweep(),
  onError: (err) => logger.error({ err }, 'approval SLA sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});

// Support tickets past a deadline are escalated once; resolved ones close after a week
// (docs/design/support.md S4).
const sweepingTickets = runUntilAborted({
  signal: jobs.signal,
  work: () => support.sweep(),
  onError: (err) => logger.error({ err }, 'support ticket sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});

// Takedown orders past their deadline are flagged once; closed ones past their retention are
// purged of the requester and the evidence (docs/design/intermediary-takedowns.md §6).
const takedowns = coreModules(deps).takedowns;
const sweepingTakedowns = runUntilAborted({
  signal: jobs.signal,
  work: () => takedowns.sweep(),
  onError: (err) => logger.error({ err }, 'takedown sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});

// Personal-data breaches whose notice is past its deadline are flagged once
// (docs/design/dpdp-loose-ends.md B3).
const breachRegister = coreModules(deps).breaches;
const sweepingBreaches = runUntilAborted({
  signal: jobs.signal,
  work: () => breachRegister.sweep(),
  onError: (err) => logger.error({ err }, 'breach clock sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});

// The daily move of trade tiers by volume, up only (trade-extras.md E5).
const movingTiers = runUntilAborted({
  signal: jobsOf('pricing.tradePricing'),
  work: () => tradeNetwork.sweepVolumeTiers(),
  onError: (err) => logger.error({ err }, 'trade tier sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});

// Idempotency results are kept a day, then pruned (db-kit idempotency.ts).
const pruning = runUntilAborted({
  signal: jobs.signal,
  work: () => pruneIdempotencyKeys(service.db, systemClock),
  onError: (err) => logger.error({ err }, 'idempotency key prune failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
// The AI gateway's old counters and call log (docs/design/ai-gateway.md §2).
const pruningAi = runUntilAborted({
  signal: jobs.signal,
  work: () => ai.sweep(),
  onError: (err) => logger.error({ err }, 'AI usage prune failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
// Trade points past their expiry, and points of coupons that went unused (growth.md G3, G4).
const sweepingGrowth = runUntilAborted({
  signal: jobs.signal,
  work: () => growth.sweep(),
  onError: (err) => logger.error({ err }, 'growth sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
// {Brand} Certified badges past their expiry become `expired`, published (certification.md §3);
// reads stop counting them at the expiry whether or not this has run (B7).
const sweepingBadges = runUntilAborted({
  signal: jobsOf('growth.certification'),
  work: () => certification.expireBadges(),
  onError: (err) => logger.error({ err }, 'certification badge sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
// Frequently bought together, counted once per IST day from 02:00 (recommendations.md RC4). A
// failed count reads the whole window again, so it waits long before the next try.
// shortcut: a fixed 30 minutes; make it a setting if operators need to tune it.
const FBT_ERROR_BACKOFF_MS = 30 * 60_000;
const countingTogether = runUntilAborted({
  signal: jobsOf('growth.recommendations'),
  work: () => recommendations.runDue(),
  onError: (err) => logger.error({ err }, 'bought-together count failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: FBT_ERROR_BACKOFF_MS,
});
// Market-rate bands from signed contracts, nightly from 02:00 IST under a lease, so one instance
// refreshes them (docs/design/market-rates.md §3).
const refreshingMarketRates = runUntilAborted({
  signal: jobsOf('pricing.marketRates'),
  work: () => marketRates.refreshDue(),
  onError: (err) => logger.error({ err }, 'market rate refresh failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
// Promotion reservations of checkouts that never committed (docs/design/promotions.md P4).
const releasingPromotions = runUntilAborted({
  signal: jobsOf('pricing.promotions'),
  work: () => promotions.sweep(),
  onError: (err) => logger.error({ err }, 'promotion reservation sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});

const eventModules = coreModules(deps);
// Each product's jobs and event handlers, where the edition has it (editions.md §4.2): a product
// left out starts none, so its records are never touched (E2).
const serverKit: ServerKit = {
  config,
  logger,
  db: service.db,
  settings,
  clock: systemClock,
  deps,
  m: eventModules,
  providers,
  on,
  jobsOf,
};
const materialsServer = productOn(config.PLATFORM_EDITION, 'materials')
  ? MATERIALS.builder?.server.start(serverKit)
  : undefined;
const projectsServer = productOn(config.PLATFORM_EDITION, 'projects')
  ? PROJECTS.builder?.server.start(serverKit)
  : undefined;
// Project financing (docs/design/financing.md §7): disbursals the lender never answered are asked
// again, and approvals past their offer lapse.
const sweepingFinancing = runUntilAborted({
  signal: jobs.signal,
  // At most a batch a pass; the next pass comes after the idle wait (asked again in 15 minutes).
  work: async () => {
    await eventModules.financing.sweep();
    // Invoice discounting (lender-financing.md §6, TX-05): offers and consents ended, the lender told.
    await eventModules.invoiceFinancing.servicing.sweep();
    return 0;
  },
  onError: (err) => logger.error({ err }, 'financing sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
// Automations (adaptability.md §6.3): scheduled rules' slots, their webhooks and notifications
// (retried, then dead-lettered), and the run log's 30 days.
const automationJobs = eventModules.automations;
const runningSchedules = runUntilAborted({
  signal: jobs.signal,
  work: () => automationJobs.runSchedules(),
  onError: (err) => logger.error({ err }, 'automation schedules failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
const sendingAutomationCalls = runUntilAborted({
  signal: jobs.signal,
  work: () => automationJobs.sendDue(),
  onError: (err) => logger.error({ err }, 'automation call sender failed'),
  idleMs: Math.min(config.JOBS_INTERVAL_MS, 5_000),
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});
const sweepingAutomations = runUntilAborted({
  signal: jobs.signal,
  work: () => automationJobs.sweep(),
  onError: (err) => logger.error({ err }, 'automation log sweep failed'),
  idleMs: config.JOBS_INTERVAL_MS,
  errorBackoffMs: config.JOBS_INTERVAL_MS,
});

const sqs = new SQSClient({});
// Comms conversations become leads (crm.md §6), projects' events move their leads (L8), Payments'
// holds move milestones, and Identity's personalisation consent reaches the style profile; each
// event is applied once.
const consumer = startQueueConsumer({
  client: sqs,
  queueUrl: config.EVENTS_QUEUE_URL,
  onError: (err) => logger.error({ err }, 'event handling failed'),
  handle: async (raw) => {
    await consumeEvent(service.db, {
      consumer: 'core-api',
      raw,
      // Comms is asked before the transaction opens (the inbox pattern, crm.md §6).
      prepare: (event) => crmService.prepareEvent(event),
      // A product the edition leaves out has no handlers here (editions.md §4.2); the
      // installations' handler, a link, only in Combined.
      handle: async (event, tx, thread) => {
        // Automations' budget lock before any row lock, so a rule's run cannot deadlock with
        // this transaction (adaptability.md §6.3); taken only when the event starts a rule.
        await eventModules.automations.lockFor(event, tx);
        await crmService.handleEvent(event, { tx, thread });
        // Milestones, holdbacks, delay credits, quick jobs and installations (Projects').
        await projectsServer?.workEvents(event, tx);
        // An AMC plan's payment captured or lapsed (amc-plans.md §3).
        if (on('aftersales.amc')) await eventModules.amc.applyEvent(tx, event);
        await materialsServer?.commerceEvents(event, tx);
        // Personalisation consent starts and stops learning (style-quiz.md ST3).
        await style.handleEvent(event, tx);
        // A member removed or moved off site roles leaves their sites (pro-team.md T5).
        await eventModules.network.handleEvent(event, tx);
        // Seller orders' and payouts' moves become sellers' webhooks (seller-api.md §5.1).
        await materialsServer?.sellerApiEvents(event, tx);
        // A toolkit link's hold is held: a receipt, and its release falls due (toolkit.md §5).
        await projectsServer?.toolkitEvents(event, tx);
        // A lender's disbursal funded its milestone's hold, or its window closed (financing.md §3).
        if (on('financing.projectFinancing')) await eventModules.financing.applyEvent(tx, event);
        // The Pro subscription authorised, charged, halted or cancelled (pro-subscription.md §5).
        if (on('network.pro')) await eventModules.proPlan.applyEvent(tx, event);
        // Billing, enquiries, inspection fees, design fees and the CRM hand-off (Projects').
        await projectsServer?.lateEvents(event, tx);
        // Automations on the allow-listed events, last, once per rule and event; never on an
        // event an automation caused (adaptability.md §6.3).
        await eventModules.automations.handleEvent(event, tx);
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
  jobs.abort();
  settings.stop();
  customise.stop();
  providers.stop();
  await consumer.stop();
  await Promise.all([
    sweeping,
    polling,
    runningDataRequests,
    reminding,
    syncingMeetings,
    sweepingSla,
    sweepingTickets,
    sweepingTakedowns,
    sweepingBreaches,
    sweepingApprovals,
    movingTiers,
    pruning,
    pruningAi,
    releasingPromotions,
    sweepingGrowth,
    sweepingBadges,
    countingTogether,
    refreshingMarketRates,
    remindingPacks,
    remindingWarranties,
    sweepingAmc,
    sweepingRequests,
    sweepingFinancing,
    reconcilingFields,
    runningSchedules,
    sendingAutomationCalls,
    sweepingAutomations,
    ...(materialsServer?.jobs ?? []),
    ...(projectsServer?.jobs ?? []),
  ]);
  await relay.stop();
  sqs.destroy();
  await service.close();
  await telemetry.shutdown();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: '0.0.0.0', port: config.PORT });
