// core-api's composition root (plan §4, §5.6; R3-41): its dependencies, and its modules in build
// and route order. Each module's wiring (ports, services, routes) is in `<module>-wiring.ts`,
// the shared registries in registries.ts. A new module is its own files and a line in each list.
import type { AiPrompt, AiProvider, Transcription } from '@platform/ai';
import type { AuthzOptions } from '@platform/authz';
import { createApp, type ZodApp } from '@platform/http';
import {
  AppError,
  DEFAULT_EDITION,
  productOn,
  type Clock,
  type Edition,
  type PlatformMode,
  type Product,
} from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { DeployEnv, SecretsPort } from '@platform/kernel/providers';
import type { Db } from '@platform/outbox';
import { registerAuditRoutes } from './audit-routes';
import { guardedWork } from './cities-wiring';
import type { AutomationNotifier, WebhookTransport } from './modules/automations';
import { createCityGuard } from './modules/cities';
import {
  type CallTrackingProvider,
  type ConversationLookup,
  createCrmService,
  type LeadAdsProvider,
} from './modules/crm';
import type { Customise } from './modules/customise';
import type { InvoiceFinancePartner, LenderPlans, LendingPartner } from './modules/financing';
import type { SubjectFacts } from './modules/growth';
import type { GstServices } from './modules/gst';
import type { MediaStore } from './modules/media';
import type {
  BillingGateway,
  MoneyGateway,
  PayoutGateway,
  TeamPorts,
  VerificationProvider,
} from './modules/network';
import type { ConsentLookup, PersonalDataPart, StepUpLookup } from './modules/privacy';
import type { MilestonePayments } from './modules/payments-client';
import type { CoreProviders, RemoteTester } from './modules/providers';
import type { VideoMeetings } from './modules/scheduling';
import type { Settings } from './modules/settings';
import type { CustomerLedgerGateway } from './modules/statement';
import {
  installStagingClockHook,
  registerStagingClockRoutes,
  type StagingClock,
} from './staging-clock';
import {
  customiseCore,
  customiseDocumentTemplateRoutes,
  customisePreviews,
  customiseRoutes,
} from './customise-wiring';
import { providersCore, providersRoutes } from './providers-wiring';
import { aiCore, aiRoutes } from './ai-wiring';
import {
  pricingCore,
  pricingRateRoutes,
  pricingRoutes,
  pricingSellerPromotionRoutes,
} from './pricing-wiring';
import { mediaCore, mediaRoutes } from './media-wiring';
import {
  growthCore,
  growthRecommendations,
  growthRoutes,
  growthSupplierRoutes,
} from './growth-wiring';
import { catalogueCore, catalogueRoutes } from './catalogue-wiring';
import { crmCore, crmRoutes } from './crm-wiring';
import {
  networkCore,
  networkRoutes,
  networkSellerHub,
  networkSellerHubRoutes,
} from './network-wiring';
import { templatesCore, templatesRoutes } from './templates-wiring';
import { reviewsCore, reviewsRoutes } from './reviews-wiring';
import { schedulingCore, schedulingRoutes } from './scheduling-wiring';
import { aftersalesAmcRoutes, aftersalesCore, aftersalesRoutes } from './aftersales-wiring';
import { citiesCore, citiesRoutes } from './cities-wiring';
import { supportCore, supportRoutes } from './support-wiring';
import { automationsCore, automationsRoutes } from './automations-wiring';
import { privacyCore, privacyRoutes } from './privacy-wiring';
import { breachesCore, breachesRoutes } from './breaches-wiring';
import type { NoticeKind } from './modules/breaches';
import { financingCore, financingRoutes } from './financing-wiring';
import { languagesCore, languagesRoutes } from './languages-wiring';
import { settingsCore, settingsRoutes } from './settings-wiring';
import { gstRoutes } from './gst-wiring';
import { statementCore, statementRoutes } from './statement-wiring';
import { takedownsCore, takedownsRoutes, type TakedownMessages } from './takedowns-wiring';
import { type BagOf, moduleBag, type Wiring } from './module-bag';
import { registerRouteGroups, type RouteGroup } from './edition-routes';
import { editionOf } from './edition-links';
import { BOTH, MATERIALS, PROJECTS, productBuilder } from './editions/load';
import type {
  BothLinks,
  MaterialsLinks,
  MaterialsRouteName,
  ProjectsLinks,
  ProjectsRouteName,
} from './editions/links';
import { materialsOff } from './editions/materials-off';
import { projectsOff } from './editions/projects-off';

export * from './registries';

export const SERVICE_NAME = 'core-api';
/** PostgreSQL schema and role prefix (`core_api_rw`). */
export const DB_SCHEMA = 'core_api';

/**
 * The shared modules in the order they are built (R3-41, owner's option A): each wiring adds its
 * services to the bag and reaches earlier ones at build time, later ones only when called. Then
 * each product's builder adds its modules and its readers (editions.md §4.2), Materials' first, and
 * in Combined the links between them; last, the shared stages that read every other module.
 */
const SHARED = [
  customiseCore,
  providersCore,
  aiCore,
  pricingCore,
  mediaCore,
  growthCore,
  catalogueCore,
  crmCore,
  networkCore,
  templatesCore,
  reviewsCore,
  schedulingCore,
  aftersalesCore,
  citiesCore,
  supportCore,
  automationsCore,
  privacyCore,
  // The personal-data breach register (dpdp-loose-ends.md, FG-07): reads no other module.
  breachesCore,
  financingCore,
  languagesCore,
  settingsCore,
  // A customer's statement (TF-UI-11): reads Projects, Commerce and Enquiries when called.
  statementCore,
  // Takedown orders (intermediary-takedowns.md, FG-02): reads Reviews, Network, Projects,
  // Commerce and Comms when an order's content is removed.
  takedownsCore,
] as const;

/** The shared stages built after the products: Growth's, Network's and Customise's second ones. */
const SHARED_LATE = [growthRecommendations, networkSellerHub, customisePreviews] as const;

/** Routes of a product, placed by name: absent where the product is cut (load.ts). */
const materialsRoute =
  (name: MaterialsRouteName): RouteGroup['register'] =>
  (app, w) =>
    MATERIALS.builder?.routes[name](app, productWiring(w, 'materials'));
const projectsRoute =
  (name: ProjectsRouteName): RouteGroup['register'] =>
  (app, w) =>
    PROJECTS.builder?.routes[name](app, productWiring(w, 'projects'));

/**
 * Every route, in the order they were always registered (the OpenAPI documents follow it), with
 * the part of the editions table each group belongs to (editions.md §4.2): `null` is always on.
 */
const ROUTES: readonly RouteGroup[] = [
  { part: 'templates', register: templatesRoutes },
  { part: 'pricing', register: pricingRoutes },
  { part: 'ads', register: materialsRoute('ads') },
  { part: 'pricing.promotions', register: pricingSellerPromotionRoutes },
  { part: 'growth', register: growthRoutes },
  { part: 'pricing', register: pricingRateRoutes },
  { part: 'media', register: mediaRoutes },
  { part: 'catalogue', register: catalogueRoutes },
  { part: 'cities', register: citiesRoutes },
  { part: 'crm', register: crmRoutes },
  { part: 'network', register: networkRoutes },
  { part: 'gst', register: gstRoutes },
  { part: 'scheduling', register: schedulingRoutes },
  { part: 'projects', register: projectsRoute('projects') },
  { part: 'commerce', register: materialsRoute('commerce') },
  { part: 'network.sellers', register: networkSellerHubRoutes },
  { part: 'listings', register: materialsRoute('listings') },
  { part: 'logistics', register: materialsRoute('logistics') },
  { part: 'reviews', register: reviewsRoutes },
  { part: 'feedback', register: projectsRoute('feedback') },
  // Ops' view of core-api's audit log (docs/design/ops-operations.md O2).
  { part: null, register: (app, { deps }) => registerAuditRoutes(app, deps.db) },
  { part: 'support', register: supportRoutes },
  { part: 'aftersales', register: aftersalesRoutes },
  { part: 'projects', register: projectsRoute('projectsStyleTags') },
  { part: 'growth', register: growthSupplierRoutes },
  { part: 'pos', register: materialsRoute('pos') },
  { part: 'sellerapi', register: materialsRoute('sellerapi') },
  { part: 'toolkit', register: projectsRoute('toolkit') },
  { part: 'aftersales.amc', register: aftersalesAmcRoutes },
  { part: 'boards', register: materialsRoute('boards') },
  { part: 'rooms', register: materialsRoute('rooms') },
  { part: 'ai', register: aiRoutes },
  { part: 'settings', register: settingsRoutes },
  { part: 'customise', register: customiseRoutes },
  { part: 'automations', register: automationsRoutes },
  { part: 'enquiries', register: projectsRoute('enquiries') },
  { part: 'languages', register: languagesRoutes },
  { part: 'customise', register: customiseDocumentTemplateRoutes },
  { part: 'providers', register: providersRoutes },
  { part: 'privacy', register: privacyRoutes },
  { part: 'breaches', register: breachesRoutes },
  { part: 'financing', register: financingRoutes },
  { part: 'scorecards', register: projectsRoute('scorecards') },
  { part: 'statement', register: statementRoutes },
  { part: 'design', register: projectsRoute('design') },
  { part: 'rentals', register: materialsRoute('rentals') },
  { part: 'labour', register: projectsRoute('labour') },
  { part: 'permits', register: projectsRoute('permits') },
  { part: 'takedowns', register: takedownsRoutes },
  { part: 'costing', register: projectsRoute('costing') },
  { part: 'plant', register: projectsRoute('plant') },
  { part: 'reports', register: projectsRoute('reports') },
];

/** An address an owner keeps in Identity (projects.md §6, purchasing.md P6). */
export interface OwnAddress {
  id: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  stateCode: string;
  pincode: string;
  contactName: string | null;
}

/** The owner's own addresses among `ids` (Identity); others are left out. */
export type AddressLookup = (ownerId: string, ids: readonly string[]) => Promise<OwnAddress[]>;

/** A person's primary verified phone and email (Identity), asked each time, never stored. */
export type ContactsLookup = (
  userId: string,
) => Promise<{ phone: string | null; email: string | null }>;

/**
 * core-api's dependencies: the shared base's here; each product's builder adds its own
 * (editions/materials/server.ts, editions/projects/server.ts), so a product cut keeps only its own.
 */
export interface CoreApiDeps {
  db: Db;
  clock: Clock;
  /**
   * The deployment mode (platform-mode.md, TV-01), read once at start; unset, `saas`. The settings
   * register is built with the same mode (`createCoreSettings`).
   */
  platformMode?: PlatformMode | undefined;
  /** The edition (editions.md, FE-02), read once at start; unset, `combined`. */
  platformEdition?: Edition | undefined;
  /** The settings read API, started (loaded) before the app serves; shared by jobs. */
  settings: Settings;
  /** The definition register (adaptability.md §3), started after settings and before serving. */
  customise: Customise;
  /** Production: remoteAuthenticator from @platform/authz (ADR-0005). */
  auth: AuthzOptions;
  /** S3 in AWS and on LocalStack; memoryMediaStore in tests. */
  mediaStore: MediaStore;
  /** PAN, GSTIN and background checks; the mock until D17 procurement (docs/design/network.md). */
  verification: VerificationProvider;
  /** GSTIN lookups and sellers' e-way bills (gst-services.md, D36); the mock until procurement. */
  gst?: GstServices | undefined;
  /** Payout accounts through Payments; unavailable where PAYMENTS_URL is not set. */
  payouts: PayoutGateway;
  /** A vendor's statement, invoices and payment links for Pro (pro-app.md §4); likewise. */
  money?: MoneyGateway | undefined;
  /** Milestone holds and refunds through Payments (milestones.md §4); unavailable likewise. */
  milestonePayments: MilestonePayments;
  /** The Pro subscription's billing at Payments (pro-subscription.md §6); unavailable likewise. */
  billing?: BillingGateway | undefined;
  /** A customer's payments and refunds at Payments, for their statement (TF-UI-11); unset: 503. */
  customerLedger?: CustomerLedgerGateway | undefined;
  /** The lending partner for project financing (financing.md §6); unset means none is offered. */
  lender?: LendingPartner | undefined;
  /** The invoice discounting lender (lender-financing.md, TX-05); unset means none is offered. */
  invoiceLender?: InvoiceFinancePartner | undefined;
  /**
   * The lenders' EMI plans at the aggregator, through Payments (financing.md §5): the EMI
   * calculator's in every edition (editions.md E-D7); unset answers no options.
   */
  lenderPlans?: LenderPlans | undefined;
  /** The most a lender call under an application's row lock may take; 10 s unset (tests). */
  lenderDeadlineMs?: number | undefined;
  /** Applications and consent withdrawals a person may send the lender a minute (PAY-4); 10 unset. */
  lenderCallsPerMinute?: number | undefined;
  /** Supply-chain writes a person may make a minute on each route (NET-3); 30 unset. */
  supplyWritesPerMinute?: number | undefined;
  /** Checkouts a buyer may start an hour (R1-62 SHOP-4); 30 unset. */
  checkoutsPerHour?: number | undefined;
  /** Previews of drafts a person may make a minute (R3-11 PVW-2); 20 unset. */
  previewsPerMinute?: number | undefined;
  /** Video links for consultations; the mock until a provider is chosen (scheduling.md Q1). */
  video: VideoMeetings;
  /** A customer's own addresses by id, from Identity (projects.md §6). */
  addresses: AddressLookup;
  /** An organisation's own addresses by id, from Identity: its sites (purchasing.md P6). */
  orgAddresses?: AddressLookup | undefined;
  /** When users and organisations were made, from Identity (growth.md G1); unset refuses claims. */
  subjects?: SubjectFacts | undefined;
  /** An organisation's active members and roles, from Identity (pro-team.md T5); unset refuses. */
  teamMembers?: TeamPorts['members'] | undefined;
  /**
   * A person's primary verified phone and email from Identity, asked each time and never stored
   * (client-boards.md C3, C4); unset means a client's review and decisions answer 503.
   */
  contactsOf?: ContactsLookup | undefined;
  /**
   * A project-thread message withheld in Comms under a takedown order (intermediary-takedowns.md
   * §5); unset means removing a message answers 503.
   */
  takedownMessages?: TakedownMessages | undefined;
  /** Told of each takedown order the sweep finds past its deadline (the log's alarm). */
  onTakedownBreach?: ((order: { id: string; kind: string; dueAt: Date }) => void) | undefined;
  /** Told of each breach clock the sweep finds overdue (dpdp-loose-ends.md B3): ids only. */
  onBreachOverdue?: ((clock: { id: string; kind: NoticeKind; dueAt: Date }) => void) | undefined;
  /** The CRM's keys and its view of Comms threads (docs/design/crm.md L2, §4). */
  crm: {
    dataKey: string;
    hmacKey: string;
    conversations: ConversationLookup;
    onBreach?: Parameters<typeof createCrmService>[0]['onBreach'];
    /** Ad lead forms and call tracking (crm.md §11); unset means their webhooks answer 404. */
    leadAds?: LeadAdsProvider | undefined;
    calls?: CallTrackingProvider | undefined;
  };
  /**
   * The AI gateway's provider (docs/design/ai-gateway.md §6); unset means AI is off and every
   * purpose answers `disabled`. Tests may register extra prompts.
   */
  ai?: { provider: AiProvider; extraPrompts?: readonly AiPrompt<unknown, unknown>[] } | undefined;
  /**
   * Speech to text for vendors' voice notes (docs/design/ai-quote-drafts.md §6); unset answers
   * every voice note `unavailable` and drafts go on without it.
   */
  transcription?: Transcription | undefined;
  /**
   * Sellers' webhooks (docs/design/seller-api.md §5.3): the pinned HTTPS transport unless given
   * (tests give a fake); `insecureHosts` (development only) may be reached over plain HTTP.
   */
  webhooks?:
    | {
        transport?: WebhookTransport | undefined;
        insecureHosts?: readonly string[] | undefined;
        random?: (() => number) | undefined;
        requestsPerMinute?: number | undefined;
        /** Calls with a key from one address a minute, before verification (Q4). */
        requestsPerMinutePerAddress?: number | undefined;
      }
    | undefined;
  /**
   * Data rights (docs/design/data-rights.md §6): Identity's step-up check and the services'
   * parts, in erasure order (Payments, Comms, Identity last). Without it no request can be opened.
   */
  dataRights?:
    | {
        stepUp: StepUpLookup;
        services: readonly PersonalDataPart[];
        /** The account consent a request acts under (dpdp-loose-ends.md A3); unset reads none. */
        consentOf?: ConsentLookup | undefined;
      }
    | undefined;
  /**
   * Automations (docs/design/adaptability.md §6.3): Comms' send for `notify`; unset, notifications
   * are retried and dead-lettered. Webhooks leave through `webhooks.transport`.
   */
  automations?: { notifier?: AutomationNotifier | undefined } | undefined;
  /**
   * The image's version and this deployment's name, written into configuration packages'
   * manifests (adaptability.md §10.1); `local` and `development` unset.
   */
  release?: { version: string; environment: string } | undefined;
  /**
   * Staging only (adaptability.md §10.4, ADR-0021): the fixed-clock hook. `clock` (and the
   * registers' clocks) must be its `clock`; unset, a request naming an instant is refused. With
   * `release.environment` `production`, building the app fails.
   */
  stagingClock?: StagingClock | undefined;
  /**
   * Providers from the console (adaptability.md §8, R3-32): the running instances (unset: each
   * kind is the environment's provider above alone, as before), the secrets the test connection
   * reads by name, this environment, and other services' tests of their kinds.
   */
  providers?:
    | {
        instances?: CoreProviders | undefined;
        secrets: SecretsPort;
        env: DeployEnv;
        /** Production proper (not staging): stand-in adapters are refused. */
        production: boolean;
        remote?: RemoteTester | undefined;
        testsPerMinute?: number | undefined;
      }
    | undefined;
  logger?: Logger | false;
}

/** The shared modules' services, and what each product gives them (editions/links.ts). */
type SharedModules = BagOf<typeof SHARED> &
  BagOf<typeof SHARED_LATE> & {
    materialsLinks: MaterialsLinks;
    projectsLinks: ProjectsLinks;
    /** The links between the products (§5): Combined only. */
    both: BothLinks | undefined;
  };

/**
 * Every module's services: the shared modules', and each product's where it is part of the build
 * (its builder adds them, editions/materials.ts and editions/projects.ts).
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the builders extend it
export interface CoreModules extends SharedModules {}

/**
 * A product's routes are registered in every edition of a build that holds the product, so every
 * edition serves the same OpenAPI document and refuses them with `FEATURE_OFF` (edition-routes.ts).
 * With the product off its modules are never built: its routes are registered over a bag whose
 * every service is a stand-in their handlers never reach.
 */
function productWiring(w: Wiring, product: Product): Wiring {
  return productOn(editionOf(w.deps), product) ? w : { deps: w.deps, m: unbuilt() };
}

/** A value that answers every property and call with itself: never awaited, never iterated. */
function unbuilt(): CoreModules {
  const stand: object = new Proxy(() => undefined, {
    get: (_target, key) => (typeof key === 'symbol' || key === 'then' ? undefined : stand),
    apply: () => stand,
  });
  return stand as CoreModules;
}

/**
 * Every module's service, wired to the others through their ports. Stateless over the database,
 * so the server's jobs build their own set alongside the app's. A product the edition leaves out
 * is not built: its `-off` readers stand in (editions.md §4.2).
 */
export function coreModules(deps: CoreApiDeps): CoreModules {
  const edition = editionOf(deps);
  const { built, m } = moduleBag();
  const w: Wiring = { deps, m };
  const add = (part: object) => Object.assign(built, part);
  for (const wire of SHARED) add(wire(w));
  const materials = productOn(edition, 'materials')
    ? productBuilder('materials', MATERIALS)
    : undefined;
  const projects = productOn(edition, 'projects')
    ? productBuilder('projects', PROJECTS)
    : undefined;
  for (const wire of materials?.wirings ?? []) add(wire(w));
  add({ materialsLinks: materials ? materials.links(w) : materialsOff(w) });
  for (const wire of projects?.wirings ?? []) add(wire(w));
  add({ projectsLinks: projects ? projects.links(w) : projectsOff(w) });
  // The links between the products (§5): both are part of this build when both are on.
  add({ both: materials && projects ? productBuilder('materials', BOTH).links(w) : undefined });
  for (const wire of SHARED_LATE) add(wire(w));
  return built as CoreModules;
}

/** Builds core-api: one deployable, one module per domain (plan §4, §5.6). */
export async function buildApp(deps: CoreApiDeps): Promise<ZodApp> {
  return createApp(
    {
      service: SERVICE_NAME,
      title: 'Core API',
      logger: deps.logger ?? false,
      // Q4: an address sending made-up keys is refused before any reaches Identity.
      auth: {
        ...deps.auth,
        // Sellers' API keys are Materials' (seller-api.md): no limit where Materials is cut.
        limitApiKeyCaller: MATERIALS.builder?.apiKeyCallerLimit({
          clock: deps.clock,
          limit: deps.webhooks?.requestsPerMinutePerAddress,
        }),
      },
    },
    (app) => {
      const m = coreModules(deps);
      // The fixed-clock hook (adaptability.md §10.4): staging only, staff only, reads only;
      // refused elsewhere, and never built into production.
      installStagingClockHook(app, deps.stagingClock, deps.release?.environment);
      if (deps.stagingClock) registerStagingClockRoutes(app, deps.stagingClock);
      // Staff scoped to cities (docs/design/cities.md C7): their queues hold their cities' work
      // only, and work by id elsewhere is not found. On every route, after authorization.
      const guard = createCityGuard({
        cities: () => m.cities.list(),
        work: guardedWork(m, deps.db),
      });
      app.addHook('preHandler', async (request) => guard.check(request));
      // T5 where a site is acted on: a supervisor or estimator needs their own valid check.
      app.addHook('preHandler', async (request) => {
        // `siteWork` marks a route that works on a customer's site (the projects module's SITE).
        if (!(request.routeOptions.config as { siteWork?: boolean }).siteWork) return;
        const principal = request.principal;
        if (principal?.kind !== 'user' || !principal.activeOrg) return;
        if (!PROJECTS.builder?.checkedOnSite.has(principal.activeOrg.role)) return;
        if (await m.network.siteCleared(principal.activeOrg.id, principal.userId)) return;
        throw new AppError('CHECK_REQUIRED', 422, 'You need a clear background check first.');
      });
      registerRouteGroups(app, deps.platformEdition ?? DEFAULT_EDITION, ROUTES, { deps, m });
    },
  );
}
