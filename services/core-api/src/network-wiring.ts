// Vendor Network (docs/design/vendor-network.md): parties, the Pro plan and Seller Hub. Two stages
// (owner, R3-41 option A): Seller Hub reads Commerce, which reads Network. Wired by the composition
// root (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { AppError, DEFAULT_PLATFORM_MODE, featureOn } from '@platform/kernel';
import { and, count, gte, lt, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { crmLeads } from './modules/crm';
import { noSubjects } from './modules/growth';
import {
  createDirectory,
  createNetworkService,
  registerDirectoryRoutes,
  createProPlan,
  createSellerHub,
  registerNetworkRoutes,
  registerProPlanRoutes,
  registerSellerHubRoutes,
  unavailableBillingGateway,
} from './modules/network';
import type { Wiring } from './module-bag';

/** What networkCore adds to the module bag. */
export interface NetworkCoreModules {
  proPlan: ReturnType<typeof createProPlan>;
  network: ReturnType<typeof createNetworkService>;
  /** The public directory and enquiries through it (public-directory.md, TV-04). */
  directory: ReturnType<typeof createDirectory>;
}

/** Rows whose `at` is in [from, until), counted per value of `by` (a source column). */
async function countBy(
  deps: Wiring['deps'],
  table: PgTable,
  by: PgColumn,
  at: PgColumn,
  period: { from: Date; until: Date },
  where?: SQL,
): Promise<Record<string, number>> {
  const rows = await deps.db
    .select({ key: by, n: count() })
    .from(table)
    .where(and(gte(at, period.from), lt(at, period.until), where))
    .groupBy(by);
  return Object.fromEntries(rows.map((r) => [String(r.key), r.n]));
}

export function networkCore({ deps, m }: Wiring): NetworkCoreModules {
  // The public directory (public-directory.md, TV-04): Reviews, Cities and Media are read when a
  // search runs; the counts by source read CRM's leads and Projects' workspaces and projects.
  const directory = createDirectory({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    keys: { dataKey: deps.crm.dataKey, hmacKey: deps.crm.hmacKey },
    mode: deps.platformMode ?? DEFAULT_PLATFORM_MODE,
    ports: {
      ratings: (orgIds) => m.reviews.summaries(orgIds),
      async cityPrefixes(slug) {
        const city = await m.cities.get(slug).catch((error: unknown) => {
          if (error instanceof AppError && error.status === 404) return null;
          throw error;
        });
        return city ? city.pincodePrefixes : null;
      },
      portfolioPhotos: (orgId, ids) => m.media.portfolioPhotosOf(orgId, ids),
      async counts(from, until) {
        const period = { from, until };
        // Projects' workspaces and projects by source, read of Projects (editions.md §4.2).
        const [leads, { started, made, activated }] = await Promise.all([
          countBy(deps, crmLeads, crmLeads.status, crmLeads.createdAt, period),
          m.projectsLinks.network.directoryCounts(from, until),
        ]);
        const total = Object.values(leads).reduce((a, n) => a + n, 0);
        return {
          // A workspace started from a directory enquiry is that enquiry, counted once.
          enquiryCounts: { vendor_brought: started.vendor_brought ?? 0, operator: total },
          projectCounts: {
            operator: made.operator ?? 0,
            vendor_brought: made.vendor_brought ?? 0,
            directory: made.directory ?? 0,
          },
          activationCounts: {
            vendor_brought: activated.vendor_brought ?? 0,
            directory: activated.directory ?? 0,
          },
        };
      },
    },
  });
  // The Pro subscription (docs/design/pro-subscription.md, R3-07): the plan and its entitlements
  // in Network, billed by Payments; Templates, the toolkit, matching and Identity read them.
  const proPlan = createProPlan({
    db: deps.db,
    clock: deps.clock,
    register: deps.settings,
    editor: deps.settings,
    billing: deps.billing ?? unavailableBillingGateway(),
    // platform-mode.md §2: a company's vendors have Pro, unbilled.
    plansOn: featureOn(deps.platformMode ?? DEFAULT_PLATFORM_MODE, 'proPlans'),
    ports: {
      orgKind: async (orgId) =>
        (await (deps.subjects ?? noSubjects)([orgId])).get(orgId)?.orgKind ?? null,
    },
  });
  const network = createNetworkService({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    approvals: m.approvalGate,
    provider: deps.verification,
    // Unset where no instances run: the module then calls `provider` itself, as before.
    providers: deps.providers?.instances ? m.providerSets.verification : undefined,
    payouts: deps.payouts,
    // core-api's data and hash keys, which the CRM uses too: PAN and findings are sealed.
    keys: { dataKey: deps.crm.dataKey, hmacKey: deps.crm.hmacKey },
    // Service-line licences (service-licences.md SL6, SL8): the services a vendor's trades do, and
    // its own KYC documents as a licence's copy (Catalogue is built before; Media too).
    licences: {
      async servicesFor(trades) {
        const listed = await m.catalogue.services.listServices();
        return listed
          .map(({ service }) => service)
          .filter((service) => service.status === 'active' && trades.includes(service.trade))
          .map((service) => ({ code: service.code, name: service.name }));
      },
      kycDocuments: (orgId, ids) => m.media.kycDocumentsOf(orgId, ids),
    },
    // WhatsApp drafts' document photos (whatsapp-onboarding.md W6).
    draftMedia: {
      ingest: (input) => m.media.ingest(input),
      assignOwner: (ids, orgId) => m.media.assignOwner(ids, orgId),
    },
    money: deps.money,
    // Brand-authorisation letters (buyer-extras.md DL8): the seller's own letter files.
    brandLetters: {
      letterFiles: (orgId, ids) => m.media.brandLettersOf(orgId, ids),
      fileUrls: (ids) => m.media.urlsOf(ids),
    },
    // Supply-chain roles (supply-chain.md §6): Catalogue's brands, Pricing's B2B lists (built
    // below; read at request time).
    supply: {
      productFacts: (ids) => m.catalogue.productFacts(ids),
      b2bDiscounts: (sellerOrgId, brandId, tier, productIds) =>
        m.b2bPriceLists.discounts(sellerOrgId, brandId, tier, productIds),
      b2bLists: (sellerOrgId) => m.b2bPriceLists.lists(sellerOrgId),
    },
    // Trade accounts (trade-accounts.md §6): the tiers Pricing holds, and what Commerce's paid
    // checkouts bought for a business (Commerce is built below; called at request time).
    trade: {
      knownTiers: async () => [...new Set((await m.pricing.listTradeTiers()).map((t) => t.tier))],
      spendSince: (orgId, since) => m.materialsLinks.network.tradeSpend(orgId, since),
      releasedSpendSince: (orgId, since) =>
        m.materialsLinks.network.releasedTradeSpend(orgId, since),
      // Tiers by volume (trade-extras.md E5): Pricing's rules and tiers' default discounts.
      volumeRules: (at) => m.pricing.volumeRules(at),
      // One business's failure is logged and the rest go on; the day's sweep runs again.
      onError: (err, orgId) => {
        if (deps.logger) deps.logger.error({ err, orgId }, 'trade tier move failed');
      },
      // A supplier's invitee applied, and the queue's fast track (supplier-invites.md §3, V5).
      applied: (userId, orgId) => m.supplierInvites.recordApplication(userId, orgId),
      invitedBy: (orgIds) => m.supplierInvites.invitedBy(orgIds),
    },
    // A site's supervisor (pro-team.md T5): Identity's members, and the project the vendor runs.
    ...(deps.teamMembers
      ? {
          team: {
            members: deps.teamMembers,
            // A member check's consent goes to their verified phone (pro-team.md T4).
            phoneOf: async (userId: string) =>
              deps.contactsOf
                ? (await deps.contactsOf(userId)).phone
                : Promise.reject(
                    new AppError('IDENTITY_UNAVAILABLE', 503, 'Sign-in details are unavailable.'),
                  ),
            isVendorProject: (orgId: string, projectId: string) =>
              m.projectsLinks.network.isVendorProject(orgId, projectId),
          },
        }
      : {}),
    // The profile's photos and the public page's completed projects (pro-app.md V7).
    ports: {
      portfolioPhotos: (orgId, ids) => m.media.portfolioPhotosOf(orgId, ids),
      completedProjects: (orgId) => m.projectsLinks.network.completedProjects(orgId),
      // Projects' style tags, read at request time (portfolio-styles.md S2).
      styles: (orgId) => m.projectsLinks.network.publicStyles(orgId),
      // public-directory.md D5: a profile's form goes to its vendor while the directory is on.
      directEnquiries: () => directory.on(),
      // Built below with Projects; read at request time (certification.md B7).
      badges: async (orgId) =>
        (await m.certification.badgesOf(orgId)).map((b) => ({
          courseCode: b.courseCode,
          title: b.title,
          trade: b.trade,
          issuedAt: b.issuedAt,
          expiresAt: b.expiresAt,
        })),
      async reviews(orgId) {
        const [stats, latest] = await Promise.all([
          m.reviews.summary(orgId),
          m.reviews.latest(orgId),
        ]);
        return {
          ...stats,
          // A vendor's page: jobs and projects (sellers' orders show on no page yet).
          latest: latest.flatMap(({ review, photos, reply }) =>
            review.subjectKind === 'materials_order'
              ? []
              : [
                  {
                    rating: review.rating,
                    body: review.body,
                    displayName: review.displayName,
                    kind: review.subjectKind,
                    publishedAt: review.publishedAt!,
                    // A photo still being processed has no variant to show yet.
                    photos: photos.flatMap(({ thumbUrl, mediumUrl }) =>
                      thumbUrl && mediumUrl ? [{ thumbUrl, mediumUrl }] : [],
                    ),
                    reply,
                  },
                ],
          ),
        };
      },
    },
  });
  return {
    proPlan,
    network,
    directory,
  };
}

/** What networkSellerHub adds to the module bag. */
export interface NetworkSellerHubModules {
  sellerHub: ReturnType<typeof createSellerHub>;
}

export function networkSellerHub({ deps, m }: Wiring): NetworkSellerHubModules {
  // Seller Hub's categories, bulk upload, listing facts and readiness (docs/design/seller-hub.md
  // §3.1, §6).
  const sellerHub = createSellerHub({
    db: deps.db,
    clock: deps.clock,
    approvals: m.approvalGate,
    // A seller's readiness reads its brand claims and authorisations (seller-hub.md §3.1).
    supply: m.network.supply,
    // Catalogue, Pricing and Media, and Commerce's offers: Materials' reader (editions.md §4.2).
    ports: m.materialsLinks.network.sellerHub,
  });
  return {
    sellerHub,
  };
}

export function networkRoutes(app: ZodApp, { deps, m }: Wiring): void {
  registerNetworkRoutes(app, m.network, deps.supplyWritesPerMinute);
  registerProPlanRoutes(app, m.proPlan);
  registerDirectoryRoutes(app, m.directory);
}

export function networkSellerHubRoutes(app: ZodApp, { m }: Wiring): void {
  // Seller Hub (docs/design/seller-hub.md §4).
  registerSellerHubRoutes(app, m.sellerHub);
}
