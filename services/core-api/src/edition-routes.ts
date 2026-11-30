// Routes per edition (editions.md §4.2, FE-02): every route of a module, feature or link the
// edition leaves out answers `FEATURE_OFF` (403), public and webhook routes too. Each group of
// routes in app.ts names its module's part; the rules below move a route of a split or shared
// module to its feature's part, or a route of a product module to its link's part (editions-map.md
// backend §1, §2). The routes stay registered, so every edition serves the same OpenAPI document;
// a cut product (FE-06) does not register them at all. In Combined nothing is installed (E4).
import type { ZodApp } from '@platform/http';
import { assertPartOn, type Edition, type EditionPart } from '@platform/kernel';
import type { Wiring } from './module-bag';

/** A group of routes as app.ts registers them, with the part they belong to (null: always on). */
export interface RouteGroup {
  part: EditionPart | null;
  register: (app: ZodApp, w: Wiring) => void;
}

type Rule = readonly [RegExp, EditionPart | null];

const ORGS = String.raw`^/v1/orgs/:orgId`;
const rx = (source: string) => new RegExp(source);

/** A project's routes in Commerce, by the buyer, the vendor's business or Ops. */
const PROJECT = String.raw`^/(v1|admin)/(orgs/:orgId/)?projects/:projectId`;

/**
 * A module's routes that belong to another part than the module's own: the first match wins. Paths
 * are Fastify's (`:param`), matched from the start.
 */
const FEATURE_RULES: Partial<Record<EditionPart, readonly Rule[]>> = {
  catalogue: [
    [
      rx(String.raw`^/(v1|admin)/catalogue/(services|service-groups|service-pages|work-items)`),
      'catalogue.services',
    ],
    [rx(String.raw`^/(v1|admin)/(catalogue/)?(packages|package-quotes)`), 'catalogue.services'],
    [rx(String.raw`^/(v1|admin|internal)/catalogue/|${ORGS}/proposals`), 'catalogue.products'],
  ],
  financing: [
    [rx(`${ORGS}/trade-credit`), 'financing.tradeCredit'],
    [rx(String.raw`^/(v1/orgs/:orgId|admin)/invoice-discounting`), 'financing.invoiceDiscounting'],
    [rx(`${ORGS}/working-capital`), 'link.workingCapital'],
    [rx(`${ORGS}/milestone-discounting`), 'financing.milestoneDiscounting'],
    [rx(String.raw`^/(v1|admin)/projects/:id/financing`), 'financing.projectFinancing'],
  ],
  aftersales: [
    // A seller's warranty claims on goods (warranties.md W6); a vendor's service requests on work.
    [rx(`${ORGS}/warranty-claims`), 'aftersales.goods'],
    [rx(`${ORGS}/service-requests`), 'aftersales.work'],
  ],
  growth: [
    [rx(String.raw`^/v1/recommendations|^/admin/growth/fbt`), 'growth.recommendations'],
    [rx(String.raw`^/v1/me/supplier-invite|${ORGS}/supplier-invites`), 'growth.supplierInvites'],
    [rx(String.raw`${ORGS}/certification|^/admin/growth/certification`), 'growth.certification'],
  ],
  pricing: [
    [rx(String.raw`^/v1/me/coupons|^/admin/pricing/(seller-)?promotions`), 'pricing.promotions'],
    [
      rx(String.raw`^/admin/pricing/(trade-tiers|trade-volume-rules)|${ORGS}/b2b-price-lists`),
      'pricing.tradePricing',
    ],
    [rx(String.raw`^/(admin/pricing|v1/orgs/:orgId)/rate-cards`), 'pricing.rateCards'],
    [rx(String.raw`^/(admin/pricing|v1/orgs/:orgId)/market-rates`), 'pricing.marketRates'],
  ],
  network: [
    // Seller Hub's brands and supply chain (supply-chain.md).
    [
      rx(String.raw`${ORGS}/(brands|supply|brand-letters)|^/admin/network/(brands|brand-letters)`),
      'network.sellers',
    ],
    // Pro's plan, profile, crew, team, licences, directory and money pages (pro-app.md).
    [
      rx(
        String.raw`${ORGS}/network/(pro|profile|portfolio|crew|team|licences|invoices|payment-links)`,
      ),
      'network.pro',
    ],
    [
      rx(
        String.raw`^/v1/public/(pros|directory)|${ORGS}/directory|^/admin/directory|^/admin/network/(pro|licences)|^/internal/network/orgs/:orgId/entitlements`,
      ),
      'network.pro',
    ],
  ],
  commerce: [
    // The links to Projects (editions.md §5): a project's price term (L11), a vendor's buying
    // for its site (L6), the installation add-on (L1), a project's materials (L11).
    [rx(`${PROJECT}/price-term`), 'link.priceTerm'],
    [rx(`${ORGS}/projects/:projectId/(procurement|purchases)`), 'link.siteBuying'],
    [rx(String.raw`^/v1/cart/installations`), 'link.installations'],
    [rx(PROJECT), 'link.projectMaterials'],
  ],
  customise: [
    // Ops' custom fields on a product's records (editions-map.md backend §2.3, custom records).
    [rx(String.raw`^/admin/custom-fields/(projects|quick_jobs)/`), 'projects'],
    [rx(String.raw`^/admin/custom-fields/(enquiries|enquiry_offerings)/`), 'enquiries'],
    [rx(String.raw`^/admin/custom-fields/materials_orders/`), 'commerce'],
  ],
  projects: [
    // A schedule's need-by dates written to a business's BOQ (L3).
    [rx(String.raw`^/v1/orgs/:orgId/projects/:id/schedule/need-by`), 'link.boqSchedule'],
  ],
};

/**
 * Routes registered inside a plugin scope (the webhooks), which Fastify adds after app.ts's groups
 * have run, so they carry no group: their part by path.
 */
const SCOPED_RULES: readonly Rule[] = [
  [rx(String.raw`^/v1/webhooks/logistics/`), 'logistics'],
  [rx(String.raw`^/v1/webhooks/esign/`), 'projects'],
  // The lenders' events serve trade credit (Materials) and project financing (Projects) alike.
  [rx(String.raw`^/v1/webhooks/lending/`), 'financing'],
];

const match = (rules: readonly Rule[], url: string): EditionPart | null | undefined =>
  rules.find(([pattern]) => pattern.test(url))?.[1];

/** The part a route belongs to: a feature's or link's rule, else its group's part. */
export function partOfRoute(
  url: string,
  group: EditionPart | null | undefined,
): EditionPart | null {
  if (group === undefined) return match(SCOPED_RULES, url) ?? null;
  if (group === null) return null;
  const feature = match(FEATURE_RULES[group] ?? [], url);
  return feature === undefined ? group : feature;
}

interface EditionConfig {
  editionPart?: EditionPart;
}

/**
 * Registers the groups in order. Outside Combined, each route is tagged with its part as it is
 * added, and a request to a route whose part is off is refused before its handler runs.
 */
export function registerRouteGroups(
  app: ZodApp,
  edition: Edition,
  groups: readonly RouteGroup[],
  w: Wiring,
): void {
  if (edition === 'combined') {
    for (const { register } of groups) register(app, w);
    return;
  }
  let group: EditionPart | null | undefined;
  app.addHook('onRoute', (route) => {
    const part = partOfRoute(route.url, group);
    if (part)
      route.config = { ...(route.config as object), editionPart: part } as typeof route.config;
  });
  app.addHook('onRequest', async (request) => {
    const part = (request.routeOptions.config as EditionConfig).editionPart;
    if (part) assertPartOn(edition, part);
  });
  for (const { part, register } of groups) {
    group = part;
    register(app, w);
  }
  group = undefined;
}
