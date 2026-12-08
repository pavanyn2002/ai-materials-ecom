// The reads Seller Hub's pages share, as the signed-in seller. Server only; each read is one API
// call, cached per request, so the frame and the page share it and a page never waits on a chain.
import 'server-only';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { cache } from 'react';
import { env } from './config';
import { forwardedFor } from './forwarded';
import { COMBINED_VIEW, type EditionPart, type EditionView } from '@platform/kernel';
import { notFound } from 'next/navigation';
import { editionFromSettings, hubSettingsFrom, tdsSectionFrom } from './public-settings';
import { ERRORS } from './messages';
import { sellerInvitations, type Invitation } from './account';
import { everyPage } from './offers';
import { coreApi, identity, type Seller } from './session';
import type {
  AdCampaignView,
  AdStatementView,
  CatalogueCategory,
  InsightSalesView,
  InsightsView,
  InvoicingAuthorityView,
  ListingFactsView,
  LocationView,
  NetworkView,
  OfferView,
  ProjectOrderView,
  ProposalView,
  ReadinessView,
  SellerCategoryView,
  SellerOrderView,
  SellerPromotionView,
  SellerRfqView,
  StockSyncView,
  TransfersView,
  RestockDraftView,
  RestockView,
} from './types';
import type { SupplierInvitesView } from './invites';
import type {
  AuthorisationView,
  B2bListView,
  BrandView,
  HeldView,
  ServedDealerView,
} from './supply';
import type { WarrantyClaimSummary } from './warranty-claims';

/** core-api did not answer: pages show their error state rather than an empty one. */
export class CoreApiUnavailable extends Error {
  constructor(what: string, status: number) {
    super(`${what}: HTTP ${status}`);
    this.name = 'CoreApiUnavailable';
  }
}

/** Network's view of the business; null until it has applied (404). */
const networkFor = cache(async (token: string, orgId: string): Promise<NetworkView | null> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/network', { params: { path: { orgId } } });
  if (res.data) return res.data;
  if (res.response.status === 404) return null;
  throw new CoreApiUnavailable('network', res.response.status);
});
export const network = (seller: Seller) => networkFor(seller.token, seller.org.id);

const locationsFor = cache(async (token: string, orgId: string): Promise<LocationView[]> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/locations', {
    params: { path: { orgId } },
  });
  if (!res.data) throw new CoreApiUnavailable('locations', res.response.status);
  return res.data.locations;
});
export const locations = (seller: Seller) => locationsFor(seller.token, seller.org.id);

const categoriesFor = cache(async (token: string, orgId: string): Promise<SellerCategoryView[]> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/network/categories', {
    params: { path: { orgId } },
  });
  if (!res.data) throw new CoreApiUnavailable('categories', res.response.status);
  return res.data.categories;
});
export const categories = (seller: Seller) => categoriesFor(seller.token, seller.org.id);

/**
 * The seller's readiness (seller-hub.md §3.1, TD-08b); null when core-api cannot answer, so the
 * onboarding page still shows its steps and forms.
 */
const readinessFor = cache(async (token: string, orgId: string): Promise<ReadinessView | null> => {
  const res = await coreApi(token)
    .GET('/v1/orgs/{orgId}/network/readiness', { params: { path: { orgId } } })
    .catch(() => null);
  return res?.data ?? null;
});
export const readiness = (seller: Seller) => readinessFor(seller.token, seller.org.id);

/**
 * FG-06 (seller-invoicing.md §5): the written authority, its history and the turnover band; null
 * before the business has applied or when core-api cannot answer, so no page fails for it.
 */
const invoicingAuthorityFor = cache(
  async (token: string, orgId: string): Promise<InvoicingAuthorityView | null> => {
    const res = await coreApi(token)
      .GET('/v1/orgs/{orgId}/network/invoicing-authority', { params: { path: { orgId } } })
      .catch(() => null);
    return res?.data ?? null;
  },
);
export const invoicingAuthority = (seller: Seller) =>
  invoicingAuthorityFor(seller.token, seller.org.id);

/** Each stock connector's last runs (offers.md §3.1); null when core-api cannot answer. */
const stockSyncsFor = cache(
  async (token: string, orgId: string): Promise<StockSyncView[] | null> => {
    const res = await coreApi(token)
      .GET('/v1/orgs/{orgId}/stock/syncs', { params: { path: { orgId } } })
      .catch(() => null);
    return res?.data?.syncs ?? null;
  },
);
export const stockSyncs = (seller: Seller) => stockSyncsFor(seller.token, seller.org.id);

const offersFor = cache(async (token: string, orgId: string): Promise<OfferView[]> =>
  everyPage(async (cursor) => {
    const res = await coreApi(token).GET('/v1/orgs/{orgId}/offers', {
      params: { path: { orgId }, query: cursor ? { cursor } : {} },
    });
    if (!res.data) throw new CoreApiUnavailable('offers', res.response.status);
    return { rows: res.data.offers, nextCursor: res.data.nextCursor };
  }),
);
/** Every offer of the seller, page after page (offers.md §4); the screens filter them. */
export const offers = (seller: Seller) => offersFor(seller.token, seller.org.id);

const transfersFor = cache(async (token: string, orgId: string): Promise<TransfersView> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/stock-transfers', {
    params: { path: { orgId }, query: {} },
  });
  if (!res.data) throw new CoreApiUnavailable('stock transfers', res.response.status);
  return res.data;
});
/** The seller's branch transfers, on the way first, and its settings (branch-transfers.md §4). */
export const stockTransfers = (seller: Seller) => transfersFor(seller.token, seller.org.id);

const restockFor = cache(async (token: string, orgId: string): Promise<RestockView> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/restock/suggestions', {
    params: { path: { orgId }, query: {} },
  });
  if (!res.data) throw new CoreApiUnavailable('restock suggestions', res.response.status);
  return res.data;
});
/** What the seller should order, with every figure, and its settings (restock-suggestions.md §4). */
export const restockSuggestions = (seller: Seller) => restockFor(seller.token, seller.org.id);

const restockDraftsFor = cache(
  async (token: string, orgId: string): Promise<RestockDraftView[]> => {
    const res = await coreApi(token).GET('/v1/orgs/{orgId}/restock/drafts', {
      params: { path: { orgId } },
    });
    if (!res.data) throw new CoreApiUnavailable('restock drafts', res.response.status);
    return res.data.drafts;
  },
);
/** The seller's draft purchases, open ones first (restock-suggestions.md §4). */
export const restockDrafts = (seller: Seller) => restockDraftsFor(seller.token, seller.org.id);

const promotionsFor = cache(
  async (
    token: string,
    orgId: string,
  ): Promise<{ codePrefix: string; promotions: SellerPromotionView[] }> => {
    const res = await coreApi(token).GET('/v1/orgs/{orgId}/promotions', {
      params: { path: { orgId } },
    });
    if (!res.data) throw new CoreApiUnavailable('promotions', res.response.status);
    return res.data;
  },
);
/** The seller's own promotions, newest first, and its codes' prefix (seller-promotions.md §6). */
export const promotions = (seller: Seller) => promotionsFor(seller.token, seller.org.id);

const campaignsFor = cache(async (token: string, orgId: string): Promise<AdCampaignView[]> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/ads/campaigns', {
    params: { path: { orgId } },
  });
  if (!res.data) throw new CoreApiUnavailable('ads', res.response.status);
  return res.data.campaigns;
});
/** The seller's sponsored campaigns, newest first (sponsored-placement.md §7). */
export const adCampaigns = (seller: Seller) => campaignsFor(seller.token, seller.org.id);

const statementsFor = cache(
  async (token: string, orgId: string): Promise<AdStatementView[] | null> => {
    const res = await coreApi(token).GET('/v1/orgs/{orgId}/ads/statements', {
      params: { path: { orgId } },
    });
    return res.data?.statements ?? null;
  },
);
/** Its monthly ad invoices; null for those who do not see money, or when core-api fails. */
export const adStatements = (seller: Seller) => statementsFor(seller.token, seller.org.id);

const factsFor = cache(async (token: string, orgId: string): Promise<ListingFactsView[]> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/listings/facts', {
    params: { path: { orgId } },
  });
  if (!res.data) throw new CoreApiUnavailable('listing facts', res.response.status);
  return res.data.variants;
});
/** The product facts the quality score reads, per variant offered (§4.3). */
export const listingFacts = (seller: Seller) => factsFor(seller.token, seller.org.id);

const proposalsFor = cache(async (token: string, orgId: string): Promise<ProposalView[]> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/proposals', {
    params: { path: { orgId } },
  });
  if (!res.data) throw new CoreApiUnavailable('proposals', res.response.status);
  return res.data.proposals;
});
/** The products the seller proposed for the catalogue, newest first (marketplace-operations.md §4). */
export const proposals = (seller: Seller) => proposalsFor(seller.token, seller.org.id);

/** The live category tree (public data), for asking to sell in a category. */
export const catalogueTree = cache(async (): Promise<CatalogueCategory[]> => {
  const res = await createCoreApiClient({
    baseUrl: env().CORE_API_URL,
    getForwardedFor: forwardedFor,
  }).GET('/v1/catalogue/categories');
  if (!res.data) throw new CoreApiUnavailable('catalogue', res.response.status);
  return res.data.categories;
});

const sellerOrdersFor = cache(
  async (token: string, orgId: string, issue: 'any' | undefined): Promise<SellerOrderView[]> => {
    const res = await coreApi(token).GET('/v1/orgs/{orgId}/seller-orders', {
      params: { path: { orgId }, query: issue ? { issue } : {} },
    });
    if (!res.data) throw new CoreApiUnavailable('seller orders', res.response.status);
    return res.data.orders;
  },
);
/** The shop's orders to this seller, once paid: those to accept first (marketplace-orders.md §4). */
export const sellerOrders = (seller: Seller) =>
  sellerOrdersFor(seller.token, seller.org.id, undefined);
/** Orders with a return or a claim, for the returns page. */
export const troubledOrders = (seller: Seller) =>
  sellerOrdersFor(seller.token, seller.org.id, 'any');

const projectOrdersFor = cache(
  async (token: string, orgId: string): Promise<ProjectOrderView[]> => {
    const res = await coreApi(token).GET('/v1/orgs/{orgId}/materials-orders', {
      params: { path: { orgId } },
    });
    if (!res.data) throw new CoreApiUnavailable('project orders', res.response.status);
    return res.data.orders;
  },
);
/** Project materials orders to this seller (R1-11), placed from a customer's project. */
export const projectOrders = (seller: Seller) => projectOrdersFor(seller.token, seller.org.id);

const warrantyClaimsFor = cache(
  async (token: string, orgId: string): Promise<WarrantyClaimSummary[]> => {
    const res = await coreApi(token).GET('/v1/orgs/{orgId}/warranty-claims', {
      params: { path: { orgId }, query: {} },
    });
    if (!res.data) throw new CoreApiUnavailable('warranty claims', res.response.status);
    return res.data.claims;
  },
);
/** Warranty claims on the seller's goods (warranties.md §4), for the page and the index's count. */
export const warrantyClaims = (seller: Seller) => warrantyClaimsFor(seller.token, seller.org.id);

const supplierInvitesFor = cache(
  async (token: string, orgId: string): Promise<SupplierInvitesView> => {
    const res = await coreApi(token).GET('/v1/orgs/{orgId}/supplier-invites', {
      params: { path: { orgId } },
    });
    if (!res.data) throw new CoreApiUnavailable('supplier invites', res.response.status);
    return res.data;
  },
);
/** The seller's invite link, phone invites and invitees (supplier-invites.md §3). */
export const supplierInvites = (seller: Seller) => supplierInvitesFor(seller.token, seller.org.id);

/** Supply chain (supply-chain.md §4): the business's brands, what it holds, whom it serves. */
const brandsFor = cache(async (token: string, orgId: string): Promise<BrandView[]> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/brands', { params: { path: { orgId } } });
  if (!res.data) throw new CoreApiUnavailable('brands', res.response.status);
  return res.data.brands;
});
export const brands = (seller: Seller) => brandsFor(seller.token, seller.org.id);

export async function brandAuthorisations(
  seller: Seller,
  brandId: string,
): Promise<AuthorisationView[]> {
  const res = await coreApi(seller.token).GET('/v1/orgs/{orgId}/brands/{brandId}/authorisations', {
    params: { path: { orgId: seller.org.id, brandId } },
  });
  if (!res.data) throw new CoreApiUnavailable('authorisations', res.response.status);
  return res.data.authorisations;
}

const heldFor = cache(async (token: string, orgId: string): Promise<HeldView[]> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/supply/authorisations', {
    params: { path: { orgId } },
  });
  if (!res.data) throw new CoreApiUnavailable('held authorisations', res.response.status);
  return res.data.authorisations;
});
export const heldAuthorisations = (seller: Seller) => heldFor(seller.token, seller.org.id);

const dealersFor = cache(async (token: string, orgId: string): Promise<ServedDealerView[]> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/supply/dealers', {
    params: { path: { orgId } },
  });
  if (!res.data) throw new CoreApiUnavailable('dealers', res.response.status);
  return res.data.dealers;
});
export const servedDealers = (seller: Seller) => dealersFor(seller.token, seller.org.id);

const listsFor = cache(async (token: string, orgId: string): Promise<B2bListView[]> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/b2b-price-lists', {
    params: { path: { orgId } },
  });
  if (!res.data) throw new CoreApiUnavailable('B2B price lists', res.response.status);
  return res.data.lists;
});
/** The distributor's own lists; owners only (org:offers:manage). */
export const b2bPriceLists = (seller: Seller) => listsFor(seller.token, seller.org.id);

/**
 * A read for a period (seller-analytics.md §4): its data, core-api's own words when it refused
 * the period (422 PERIOD_INVALID), or neither when core-api did not answer.
 */
export type PeriodRead<T> = { ok: true; data: T } | { ok: false; refused: string | null };

function periodFailure(res: { error?: unknown; response: Response }): {
  ok: false;
  refused: string | null;
} {
  const body = (res.error as { error?: { code?: unknown; message?: unknown } } | undefined)?.error;
  const refused =
    res.response.status === 422 && body?.code === 'PERIOD_INVALID'
      ? typeof body.message === 'string' && body.message
        ? body.message
        : (ERRORS.PERIOD_INVALID ?? null)
      : null;
  return { ok: false, refused };
}

const insightsFor = cache(
  async (
    token: string,
    orgId: string,
    from: string,
    to: string,
  ): Promise<PeriodRead<InsightsView>> => {
    const res = await coreApi(token).GET('/v1/orgs/{orgId}/insights', {
      params: { path: { orgId }, query: { from, to } },
    });
    return res.data ? { ok: true, data: res.data } : periodFailure(res);
  },
);
/** The period's counts: what shoppers met and what came of it (members and owners, A1). */
export const insights = (seller: Seller, period: { from: string; to: string }) =>
  insightsFor(seller.token, seller.org.id, period.from, period.to);

const insightSalesFor = cache(
  async (
    token: string,
    orgId: string,
    from: string,
    to: string,
  ): Promise<PeriodRead<InsightSalesView>> => {
    const res = await coreApi(token).GET('/v1/orgs/{orgId}/insights/sales', {
      params: { path: { orgId }, query: { from, to } },
    });
    return res.data ? { ok: true, data: res.data } : periodFailure(res);
  },
);
/** The period's money: owners only (A2); a member's page never asks. */
export const insightSales = (seller: Seller, period: { from: string; to: string }) =>
  insightSalesFor(seller.token, seller.org.id, period.from, period.to);

const rfqsFor = cache(async (token: string, orgId: string): Promise<SellerRfqView[]> => {
  const res = await coreApi(token).GET('/v1/orgs/{orgId}/rfqs', { params: { path: { orgId } } });
  if (!res.data) throw new CoreApiUnavailable('rfqs', res.response.status);
  return res.data.rfqs;
});
/** Open RFQs the seller may bid on, and those it bid on, newest first (rfqs.md §4). */
export const rfqs = (seller: Seller) => rfqsFor(seller.token, seller.org.id);

const rfqFor = cache(
  async (token: string, orgId: string, id: string): Promise<SellerRfqView | null> => {
    const res = await coreApi(token).GET('/v1/orgs/{orgId}/rfqs/{id}', {
      params: { path: { orgId, id } },
    });
    if (res.data) return res.data;
    if (res.response.status === 404) return null;
    throw new CoreApiUnavailable('rfq', res.response.status);
  },
);
/** One RFQ with the seller's own bid; null when it is not one the seller may see (R2). */
export const rfq = (seller: Seller, id: string) => rfqFor(seller.token, seller.org.id, id);

/** The settings Seller Hub states (configuration.md §10 S3), once per request; defaults on failure. */
export const hubSettings = cache(() => hubSettingsFrom(env().CORE_API_URL));

/** The edition in force, once per request (editions.md §4.4); Combined when unreadable. */
export const edition = cache(async (): Promise<EditionView> => {
  try {
    return await editionFromSettings(env().CORE_API_URL);
  } catch {
    return COMBINED_VIEW;
  }
});

/** A page of a part this edition leaves out is not found (editions.md §5): one call per route. */
export async function requirePart(part: EditionPart): Promise<void> {
  if (!(await edition()).parts[part]) notFound();
}

/** The TDS section a payout names (TC-02), once per request; null on failure. */
export const tdsSection = cache(() => tdsSectionFrom(env().CORE_API_URL));

/**
 * The person's open invitations to seller businesses (identity.md §4.4). Identity not answering
 * leaves them out rather than taking the page down: /setup must still let a seller in.
 */
export async function sellerInvitationsOf(token: string): Promise<Invitation[]> {
  const res = await identity(token)
    .GET('/v1/me/invitations')
    .catch(() => null);
  return sellerInvitations(res?.data?.invitations ?? []);
}
