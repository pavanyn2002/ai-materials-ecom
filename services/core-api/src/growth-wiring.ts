// Growth (docs/design/growth.md): referrals and points, supplier invites, style profiles,
// recommendations and {Brand} Certified. Two stages (owner, R3-41 option A): recommendations and
// certification read Commerce and Network, which are built after the core. Wired by the composition
// root (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { eq, inArray } from 'drizzle-orm';
import {
  type CertificationPorts,
  createCertification,
  createGrowth,
  createRecommendations,
  createStyleProfiles,
  createSupplierInvites,
  noSubjects,
  registerCertificationRoutes,
  registerGrowthRoutes,
  registerRecommendationRoutes,
  registerStyleRoutes,
  registerSupplierInviteRoutes,
} from './modules/growth';
import { networkParties, type NetworkService } from './modules/network';
import { later, type Wiring } from './module-bag';

/**
 * {Brand} Certified's reads (certification.md §6, B4): Network's names, and Projects' jobs read
 * when called (editions.md §4.2); with Projects off there are none.
 */
export function certificationPorts(
  network: NetworkService,
  jobs: Pick<CertificationPorts, 'job' | 'checkableJobs'>,
): CertificationPorts {
  return {
    names: (orgIds) => network.names(orgIds),
    job: (kind, id) => jobs.job(kind, id),
    checkableJobs: (orgId, trade) => jobs.checkableJobs(orgId, trade),
  };
}

/** What growthCore adds to the module bag. */
export interface GrowthCoreModules {
  growth: ReturnType<typeof createGrowth>;
  supplierInvites: ReturnType<typeof createSupplierInvites>;
  style: ReturnType<typeof createStyleProfiles>;
}

export function growthCore({ deps, m }: Wiring): GrowthCoreModules {
  // Growth (docs/design/growth.md): referrals and trade points, rewarded as owned coupons.
  const growth = createGrowth({
    db: deps.db,
    clock: deps.clock,
    coupons: {
      issueOwned: (tx, input) => m.promotions.issueOwned(tx, input),
      ownedState: (ids) => m.promotions.ownedState(ids),
    },
    subjects: deps.subjects ?? noSubjects,
    register: deps.settings,
    editor: deps.settings,
    // A release goes on when a growth step fails; the log says why (growth.md H2).
    onError: (err, step) => {
      if (deps.logger) deps.logger.error({ err, step }, 'growth step failed');
    },
  });
  // Supplier-led onboarding (docs/design/supplier-invites.md, R2-53): Network and Commerce are
  // built below and read at request time.
  const supplierInvites = createSupplierInvites({
    db: deps.db,
    clock: deps.clock,
    subjects: deps.subjects ?? noSubjects,
    hmacKey: deps.crm.hmacKey,
    ports: {
      names: (orgIds) => m.network.names(orgIds),
      async isSeller(orgId) {
        const [party] = await deps.db
          .select({ kind: networkParties.kind, status: networkParties.status })
          .from(networkParties)
          .where(eq(networkParties.orgId, orgId));
        return party?.kind === 'seller' && party.status === 'verified';
      },
      async parties(orgIds) {
        if (orgIds.length === 0) return new Map();
        const rows = await deps.db
          .select({
            orgId: networkParties.orgId,
            name: networkParties.legalName,
            status: networkParties.status,
          })
          .from(networkParties)
          .where(inArray(networkParties.orgId, [...orgIds]));
        return new Map(rows.map((r) => [r.orgId, { name: r.name, status: r.status }]));
      },
      // Commerce: the seller's own paid orders, read when called (editions.md §4.2).
      ordersFrom: (sellerOrgId, buyerOrgIds) =>
        m.materialsLinks.growth.ordersFrom(sellerOrgId, buyerOrgIds),
    },
  });
  // The style quiz and profiles (docs/design/style-quiz.md): Growth reads boards, orders,
  // collections and images through ports.
  const style = createStyleProfiles({
    db: deps.db,
    clock: deps.clock,
    // L10: with Materials off, the profile learns from the quiz's answers alone.
    ports: later(() => m.materialsLinks.growth.style),
  });
  return {
    growth,
    supplierInvites,
    style,
  };
}

/** What growthRecommendations adds to the module bag. */
export interface GrowthRecommendationsModules {
  recommendations: ReturnType<typeof createRecommendations>;
  certification: ReturnType<typeof createCertification>;
}

export function growthRecommendations({ deps, m }: Wiring): GrowthRecommendationsModules {
  // Recommendations (docs/design/recommendations.md): Growth counts Commerce's delivered baskets
  // and checks Catalogue's products and Commerce's buy-box facts on every read (RC1).
  const recommendations = createRecommendations({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    ports: later(() => m.materialsLinks.growth.recommendations),
    onError: (err) => {
      if (deps.logger) deps.logger.error({ err }, 'recommendation availability check failed');
    },
  });
  // {Brand} Certified (docs/design/certification.md, R3-09): Growth reads Projects' jobs and
  // Network's names; matching and the public profile read its badges.
  const certification = createCertification({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    ports: certificationPorts(
      m.network,
      later(() => m.projectsLinks.growth.certification),
    ),
  });
  return {
    recommendations,
    certification,
  };
}

export function growthRoutes(app: ZodApp, { m }: Wiring): void {
  // Referrals and trade points (docs/design/growth.md §4).
  registerGrowthRoutes(app, m.growth);
  // The style quiz and profiles (docs/design/style-quiz.md §4).
  registerStyleRoutes(app, m.style);
  // Frequently bought together and complete the look (docs/design/recommendations.md §4).
  registerRecommendationRoutes(app, m.recommendations);
}

export function growthSupplierRoutes(app: ZodApp, { m }: Wiring): void {
  // Supplier-led onboarding (docs/design/supplier-invites.md §3, R2-53).
  registerSupplierInviteRoutes(app, m.supplierInvites);
  // {Brand} Certified (docs/design/certification.md §4).
  registerCertificationRoutes(app, m.certification);
}
