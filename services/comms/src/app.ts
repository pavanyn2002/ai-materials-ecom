import { brand } from '@brand/config';
import type { AuthzOptions } from '@platform/authz';
import type { AppDomains } from '@platform/contracts';
import { createApp, type ZodApp } from '@platform/http';
import type { Clock, Edition } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import {
  createAdapterRegistry,
  envSecrets,
  type AdapterRegistry,
  type DeployEnv,
  type SecretsPort,
} from '@platform/kernel/providers';
import type { Db } from '@platform/outbox';
import type { LiveText } from './brand';
import { createBreaker, type Breaker, type Channel } from './channels';
import type { ChannelKind } from './db/schema';
import { createPreferenceService } from './preferences';
import type { MessagingProvider, PhoneChannel } from './providers';
import { createNotificationCentre } from './in-app';
import { createInbox } from './inbox';
import { createPersonalData } from './personal-data';
import { createPushSubscriptions } from './push';
import { registerPersonalDataRoutes } from './routes-personal-data';
import { registerProviderRoutes } from './routes-providers';
import { registerPushRoutes } from './routes-push';
import { createRegistrations } from './registrations';
import { registerInboxRoutes } from './routes-inbox';
import { registerNotificationRoutes } from './routes-notifications';
import { registerThreadRoutes } from './routes-threads';
import { createSealer } from './seal';
import { registerMessagingRoutes } from './routes-messaging';
import { registerRoutes } from './routes';
import { registerWebhookRoutes, type SnsOptions } from './routes-webhooks';
import { createSender } from './send';
import { senderAdapters } from './sender-adapters';
import type { SenderSource } from './senders';
import type { CommsSettings } from './settings';
import { httpSns } from './sns';
import type { PublicSettings } from './template-settings';
import { createThreads } from './threads';
import { createWhatsappBot, type CataloguePort, type OnboardingPort } from './whatsapp-bot';

export const SERVICE_NAME = 'comms';

export interface CommsDeps {
  db: Db;
  clock: Clock;
  /** Production: remoteAuthenticator from @platform/authz (ADR-0005). */
  auth: AuthzOptions;
  /** Keyed hashes of addresses (suppressions, deliveries). */
  hmacKey: string;
  channels: Partial<Record<ChannelKind, Channel>>;
  /** Supply to share or reset the circuit breaker (tests); created otherwise. */
  breaker?: Breaker;
  /** The product's name in force (R2-75: core-api's brand settings); the shipped one when unset. */
  brandName?: LiveText;
  /**
   * This environment's app domains: where each in-app notification's link opens (TP-17). Unset,
   * no item has a link.
   */
  domains?: AppDomains | undefined;
  /** SES status webhooks; certificates are fetched over HTTPS by default. */
  sns?: SnsOptions;
  /** SMS and WhatsApp providers that take registered templates (messaging.md §6). */
  messaging?: Partial<Record<PhoneChannel, MessagingProvider>>;
  /**
   * Providers from the console (adaptability.md §8, R3-33): the senders in force over the
   * channels and providers above (unset: those alone, as before), and what the internal test
   * route tests Comms' kinds with.
   */
  senders?: SenderSource | undefined;
  providers?:
    | {
        adapters?: AdapterRegistry | undefined;
        secrets: SecretsPort;
        env: DeployEnv;
        /** Production proper (not staging): stand-in adapters are refused. */
        production: boolean;
      }
    | undefined;
  /** Seals inbox phone numbers (messaging.md M4); the inbox needs it, so does any phone provider. */
  dataKey?: string;
  /** Web push's VAPID public key, served to browsers; unset when push is off. */
  vapidPublicKey?: string;
  /** Device registrations and removals a person may make an hour on each route (PWA-1); 30 unset. */
  pushDeviceChangesPerHour?: number | undefined;
  /** The public settings templates read (configuration.md §10 S3); none in most tests. */
  settings?: PublicSettings;
  /** core-api's register (configuration.md S3): the notification centre's window; shipped unset. */
  register?: CommsSettings | undefined;
  /**
   * The WhatsApp flows (whatsapp-onboarding.md): on with a WhatsApp provider and the data key.
   * core-api's drafts and lists; links on these domains.
   */
  whatsappFlows?: {
    onboarding?: OnboardingPort | undefined;
    catalogue?: CataloguePort | undefined;
    domains: AppDomains;
  };
  /** The edition (editions.md §4.3): project threads only with Projects. Combined when not given. */
  edition?: Edition | undefined;
  logger?: Logger | false;
}

/** Builds the Communications HTTP app (docs/design/communications.md). */
export async function buildApp(deps: CommsDeps): Promise<ZodApp> {
  const sender = createSender({
    db: deps.db,
    clock: deps.clock,
    hmacKey: deps.hmacKey,
    brandName: deps.brandName ?? brand.names.product,
    channels: deps.channels,
    senders: deps.senders,
    breaker: deps.breaker ?? createBreaker({ clock: deps.clock }),
    settings: deps.settings,
  });
  return createApp(
    {
      service: SERVICE_NAME,
      title: 'Communications',
      logger: deps.logger ?? false,
      auth: deps.auth,
    },
    async (app) => {
      registerNotificationRoutes(
        app,
        createNotificationCentre({
          db: deps.db,
          clock: deps.clock,
          brandName: deps.brandName ?? brand.names.product,
          domains: deps.domains,
          settings: deps.register,
          publicSettings: deps.settings,
        }),
      );
      registerRoutes(app, {
        db: deps.db,
        clock: deps.clock,
        sender,
        preferences: createPreferenceService({
          db: deps.db,
          clock: deps.clock,
          settings: deps.register,
        }),
      });
      await registerWebhookRoutes(app, {
        db: deps.db,
        clock: deps.clock,
        hmacKey: deps.hmacKey,
        sns: deps.sns ?? httpSns(),
        senders: deps.senders,
        logger: deps.logger ?? false,
      });
      const messaging = deps.messaging ?? {};
      // Project threads need no sealer: they hold no phone numbers (project-home.md H5).
      const threads = createThreads({ db: deps.db, clock: deps.clock });
      registerThreadRoutes(app, threads, deps.edition);
      const sealer = deps.dataKey ? createSealer(deps.dataKey) : undefined;
      const bot =
        sealer && messaging.whatsapp && deps.whatsappFlows
          ? createWhatsappBot({
              db: deps.db,
              clock: deps.clock,
              sealer,
              provider: messaging.whatsapp,
              onboarding: deps.whatsappFlows.onboarding,
              catalogue: deps.whatsappFlows.catalogue,
              domains: deps.whatsappFlows.domains,
              brandName: deps.brandName ?? brand.names.product,
              logger: deps.logger ?? false,
              edition: deps.edition,
            })
          : undefined;
      const inbox = sealer
        ? createInbox({
            db: deps.db,
            clock: deps.clock,
            hmacKey: deps.hmacKey,
            sealer,
            providers: messaging,
            threads,
            bot,
            settings: deps.register,
          })
        : undefined;
      await registerMessagingRoutes(app, {
        db: deps.db,
        clock: deps.clock,
        providers: [...new Set(Object.values(messaging))],
        senders: deps.senders,
        registrations: createRegistrations({
          db: deps.db,
          clock: deps.clock,
          providers: messaging,
          senders: deps.senders,
        }),
        ...(inbox ? { inbox } : {}),
      });
      if (inbox) registerInboxRoutes(app, inbox);
      registerPushRoutes(app, {
        subscriptions: createPushSubscriptions({ db: deps.db, clock: deps.clock }),
        vapidPublicKey: deps.vapidPublicKey,
        auth: deps.auth,
        changesPerHour: deps.pushDeviceChangesPerHour,
      });
      registerPersonalDataRoutes(app, createPersonalData({ db: deps.db, clock: deps.clock }));
      // The test connection for Comms' provider kinds, asked by core-api (adaptability.md §8).
      registerProviderRoutes(app, {
        // Tested here, never built: no sender address is needed.
        adapters: deps.providers?.adapters ?? createAdapterRegistry(senderAdapters({ from: '' })),
        secrets: deps.providers?.secrets ?? envSecrets({}),
        env: deps.providers?.env ?? 'development',
        production: deps.providers?.production ?? false,
        clock: deps.clock,
        logger: deps.logger,
      });
    },
  );
}
