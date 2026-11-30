// The readers of each product that the shared modules' wirings take (editions.md §4.2, §5; part of
// `MaterialsLinks` and `ProjectsLinks` in links.ts): financing, approvals, previews, growth, the network, pricing, takedowns, reviews, cities, after-sales, media and the
// catalogue. Shared types only, so this file compiles in either product cut (E7). The `-off`
// answers below stand in for an absent product: nothing found, or `FEATURE_OFF` for an action.
import type { Wiring } from '../module-bag';
import type {
  FinancingMilestonePorts,
  FinancingProjectPorts,
  InvoiceReceivablesPort,
  MilestoneReceivablesPort,
  TradeCreditPorts,
  WorkingCapitalPorts,
} from '../modules/financing';
import { featureOff } from '../edition-links';
import type {
  CertificationPorts,
  RecommendPorts,
  StylePorts,
  SupplierInvitePorts,
} from '../modules/growth';
import type { SellerHubPorts } from '../modules/network';
import type { CataloguePorts, MergePorts } from '../modules/catalogue';
import type { MarketRatePorts, SellerPromotionRouteDeps } from '../modules/pricing';
import type { RemovalResult, TakedownPorts } from '../modules/takedowns';
import type { ReviewPorts } from '../modules/reviews';
import type { GuardedWork } from '../modules/cities';
import type { AftersalesPorts, AmcPorts, RequestPorts } from '../modules/aftersales';
import { movedBookingsOnly } from './aftersales-off';
import type { EditionPart } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import type {
  ApprovalCarryOut,
  ConfigItem,
  CustomiseReader,
  PreviewEffect,
} from '../modules/customise';
import type { MoneyPricer } from '../preview-money-rules';
import { answersOnlyStylePorts } from '../style-answers';

/** One piece of content removed under a takedown order, by its reference. */
type RemoveOne = (
  ref: string,
  actor: Parameters<TakedownPorts['remove']>[2],
) => Promise<RemovalResult>;

/** A product's open documents re-priced with the drafts (preview-money.ts). */
type MoneyEffects = (
  tx: Tx,
  pricer: MoneyPricer,
  categoryPath: (id: string) => Promise<string[]>,
  note: string,
) => Promise<PreviewEffect[]>;

/** Where a piece of work is, by its id; null when there is none. */
type PlaceOf = (id: string) => ReturnType<GuardedWork['place']>;

/** An absent product's work has no place. */
const NOWHERE: PlaceOf = async () => null;

/** Content of an absent product: not here to remove (L18). */
const NOTHING: RemovalResult = { outcome: 'not_found', evidence: null };

/**
 * A product's approval processes (adaptability.md §6.2): the part each carries out in, and its
 * approved requests carried out by the owning module (undefined for a process not its own).
 */
export interface ProductApprovals {
  parts: ReadonlyMap<string, EditionPart>;
  carryOut: ApprovalCarryOut;
}

/** An absent product carries nothing out. */
export const NO_APPROVALS: ProductApprovals = {
  parts: new Map(),
  carryOut: async () => undefined,
};

/** Materials' readers for the shared wirings. */
export interface MaterialsReaders {
  /** Trade credit's history and invoice discounting's receivables (trade-credit.md, TX-05). */
  financing: {
    tradeHistory: TradeCreditPorts['history'];
    invoiceReceivables: InvoiceReceivablesPort;
  };
  /** The style profile, recommendations, and a seller's orders from its invitees (growth.md). */
  growth: {
    style: StylePorts;
    recommendations: RecommendPorts;
    ordersFrom: SupplierInvitePorts['ordersFrom'];
  };
  /** Trade accounts' spend (trade-accounts.md §6) and Seller Hub's ports (seller-hub.md §6). */
  network: {
    tradeSpend(orgId: string, since: Date): Promise<bigint>;
    releasedTradeSpend(orgId: string, since: Date): Promise<bigint>;
    sellerHub: SellerHubPorts;
  };
  /** Listing checks and a merge's offers (listing-extraction.md, buyer-extras.md DL13). */
  catalogue: Required<Pick<CataloguePorts, 'listingDraft' | 'proposalChanged'>> &
    Required<Pick<MergePorts, 'moveOffers'>>;
  /** Listings' and Rooms' photos measured (listing-extraction.md §6, own-photo-visualiser.md R4). */
  media: { variantsRecorded(mediaId: string): Promise<void> };
  /** A seller's own offers among these, for its promotions (seller-promotions.md §6). */
  pricing: Pick<SellerPromotionRouteDeps, 'ownOffers'>;
  /** A seller's offer removed under a takedown order (intermediary-takedowns.md §5). */
  takedowns: { removeListing: RemoveOne };
  /** A materials order as a review's subject (reviews.md R1). */
  reviews: Pick<ReviewPorts, 'subject'>;
  /** Where an order, checkout, RFQ or shipment is (cities.md C7). */
  places: Record<'order' | 'checkout' | 'rfq' | 'shipment', PlaceOf>;
  /** Deliveries, returns and papers for the wallet; warranty returns for requests (warranties.md). */
  aftersales: {
    wallet: Pick<AftersalesPorts, 'recentDeliveries' | 'recentReturns' | 'sourceFacts'>;
    requests: Pick<
      RequestPorts,
      'openWarrantyReturn' | 'withdrawWarrantyReturn' | 'returnStatuses' | 'orderedQuantity'
    >;
  };
  /** Ad campaigns and goodwill refunds approved (adaptability.md §6.2). */
  approvals: ProductApprovals;
  /** Open orders re-priced with draft rules (adaptability.md §10.2). */
  previews: { moneyEffects: MoneyEffects };
}

/** Projects' readers for the shared wirings. */
export interface ProjectsReaders {
  /** Project financing, milestone discounting and working capital (financing.md, TP-09, R3-08). */
  financing: {
    projects: FinancingProjectPorts;
    milestones: FinancingMilestonePorts;
    milestoneReceivables: MilestoneReceivablesPort;
    workingCapital: WorkingCapitalPorts;
  };
  /** {Brand} Certified's jobs (certification.md §6). */
  growth: { certification: Pick<CertificationPorts, 'job' | 'checkableJobs'> };
  /** The directory's counts, a vendor's project, completed projects and styles (Network). */
  network: {
    directoryCounts(
      from: Date,
      until: Date,
    ): Promise<Record<'started' | 'made' | 'activated', Record<string, number>>>;
    isVendorProject(orgId: string, projectId: string): Promise<boolean>;
    completedProjects(orgId: string): Promise<number>;
    publicStyles(orgId: string): Promise<{ code: string; label: string; count: number }[]>;
  };
  /** Signed contracts' lines for market-rate guidance (market-rates.md §6). */
  pricing: Pick<MarketRatePorts, 'signedLines'>;
  /** A project's gallery removed under a takedown order (intermediary-takedowns.md §5). */
  takedowns: { removeGallery: RemoveOne };
  /** A quick job or project as a review's subject (reviews.md R1). */
  reviews: Pick<ReviewPorts, 'subject'>;
  /** Where a project, quick job, stage document, enquiry or offering is (cities.md C7). */
  places: Record<'project' | 'quickJob' | 'stageDocument' | 'enquiry' | 'offering', PlaceOf>;
  /** Handovers and quick jobs for the wallet, paid work for requests, AMC visits (warranties.md). */
  aftersales: {
    wallet: Pick<AftersalesPorts, 'handover' | 'quickJob' | 'recentReleases'>;
    requests: Pick<RequestPorts, 'movedWork' | 'prepareJob' | 'jobStatuses'>;
    amcVisits: AmcPorts['visits'];
  };
  /** Quote reviews, plan overrides, disputes, revisions, fee waivers, bookings, exclusions. */
  approvals: ProductApprovals;
  /** Open projects and jobs re-priced; enquiry lines' and stage templates' drafts (§10.2). */
  previews: {
    moneyEffects: MoneyEffects;
    enquiriesEffect(item: ConfigItem): Promise<PreviewEffect[]>;
    stageEffect(reader: Pick<CustomiseReader, 'at'>, item: ConfigItem): Promise<PreviewEffect[]>;
  };
}

/** Materials' readers with Materials off. */
export function materialsReadersOff({ deps, m }: Wiring): MaterialsReaders {
  return {
    growth: {
      // L10: no boards or orders; the profile learns from the quiz's answers alone.
      style: answersOnlyStylePorts(deps.db, m.media),
      recommendations: {
        baskets: async () => [],
        products: async () => [],
        collectionsHolding: async () => [],
        roomMatches: async () => [],
        cards: async () => [],
      },
      ordersFrom: async () => new Map(),
    },
    catalogue: {
      listingDraft: async () => undefined,
      proposalChanged: async () => undefined,
      moveOffers: async () => ({ moved: 0, left: 0 }),
    },
    media: { variantsRecorded: async () => undefined },
    pricing: { ownOffers: async () => new Set() },
    takedowns: { removeListing: async () => NOTHING },
    places: { order: NOWHERE, checkout: NOWHERE, rfq: NOWHERE, shipment: NOWHERE },
    approvals: NO_APPROVALS,
    previews: { moneyEffects: async () => [] },
    aftersales: {
      wallet: {
        recentDeliveries: async () => [],
        recentReturns: async () => [],
        sourceFacts: async () => ({ invoices: [], checkoutId: null }),
      },
      // Goods warranties and returns are Materials' (L13).
      requests: {
        openWarrantyReturn: async () => {
          throw featureOff('aftersales.goods');
        },
        withdrawWarrantyReturn: async () => {
          throw featureOff('aftersales.goods');
        },
        returnStatuses: async () => new Map(),
        orderedQuantity: async () => undefined,
      },
    },
    reviews: { subject: async () => undefined },
    network: {
      tradeSpend: async () => 0n,
      releasedTradeSpend: async () => 0n,
      // Seller Hub is Materials' (network.sellers): nothing to list, and no upload.
      sellerHub: {
        category: async () => undefined,
        categoryNames: async () => new Map(),
        findVariants: async () => [],
        syncOffers: async () => {
          throw featureOff('network.sellers');
        },
        offeredVariants: async () => [],
        listingFacts: async () => [],
        origins: async () => [],
      },
    },
    financing: {
      tradeHistory: async () => ({ purchasesPaise: 0n, completedPaise: 0n }),
      invoiceReceivables: {
        receivable: async () => null,
        candidates: async () => [],
        statuses: async () => new Map(),
        tenureMonths: async () => 0,
      },
    },
  };
}

/** Projects' readers with Projects off. */
export function projectsReadersOff({ deps }: Wiring): ProjectsReaders {
  // With Projects off its service is never built and project financing is refused (L12).
  const financingOff = async (): Promise<never> => {
    throw featureOff('financing.projectFinancing');
  };
  const amcOff = async (): Promise<never> => {
    throw featureOff('aftersales.amc');
  };
  return {
    growth: { certification: { job: async () => undefined, checkableJobs: async () => [] } },
    pricing: { signedLines: async () => [] },
    takedowns: { removeGallery: async () => NOTHING },
    aftersales: {
      wallet: {
        handover: async () => undefined,
        quickJob: async () => undefined,
        recentReleases: async () => [],
      },
      // Workmanship warranties' paid work and AMC are Projects' (L13).
      requests: {
        movedWork: movedBookingsOnly(deps.db),
        prepareJob: async () => {
          throw featureOff('aftersales.work');
        },
        jobStatuses: async () => new Map(),
      },
      amcVisits: {
        openIntent: amcOff,
        commit: amcOff,
        cancelUnused: amcOff,
        refund: amcOff,
        lapse: amcOff,
        intent: amcOff,
        of: async () => [],
      },
    },
    approvals: NO_APPROVALS,
    previews: {
      moneyEffects: async () => [],
      enquiriesEffect: async () => [],
      stageEffect: async () => [],
    },
    places: {
      project: NOWHERE,
      quickJob: NOWHERE,
      stageDocument: NOWHERE,
      enquiry: NOWHERE,
      offering: NOWHERE,
    },
    reviews: { subject: async () => undefined },
    network: {
      directoryCounts: async () => ({ started: {}, made: {}, activated: {} }),
      isVendorProject: async () => false,
      completedProjects: async () => 0,
      publicStyles: async () => [],
    },
    financing: {
      projects: { get: financingOff, ofCustomer: financingOff },
      milestones: {
        ofProject: financingOff,
        fundingPaise: financingOff,
        prepareFunding: financingOff,
        commitFunding: financingOff,
      },
      milestoneReceivables: {
        milestone: async () => null,
        candidates: async () => [],
        statuses: async () => new Map(),
      },
      workingCapital: {
        contractor: async () => null,
        history: async () => {
          throw featureOff('link.workingCapital');
        },
      },
    },
  };
}
