// Commerce (docs/design/materials-orders.md, marketplace-orders.md). Wired by the composition root
// (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import type { Tx } from '@platform/outbox';
import { inArray } from 'drizzle-orm';
import { createBoards } from '../../modules/boards';
import {
  catalogueProducts,
  type CatalogueService,
  catalogueVariants,
} from '../../modules/catalogue';
import {
  type BoqPorts,
  type ClaimLine,
  type CommerceDeps,
  type CommercePorts,
  createCommerce,
  type MaterialsOrder,
  type OrderPayments,
  registerCommerceRoutes,
  type ReleasedSale,
  rfqSiteOwner,
  type SupplyChain,
  type TradeCreditPayments,
  type TradePricing,
  unavailableOrderInvoices,
  type WarrantyHooks,
} from '../../modules/commerce';
import { noSubjects } from '../../modules/growth';
import { createMediaService } from '../../modules/media';
import { formatAddress, type NetworkService } from '../../modules/network';
import type { PricingService } from '../../modules/pricing';
import type { Reviews } from '../../modules/reviews';
import { BoqContent, type TemplateService } from '../../modules/templates';
import { bothOf, isOn } from '../../edition-links';
import { NO_INSTALLATIONS } from './no-installations';
import { gstOf, switching, UNAVAILABLE_TRANSCRIPTION } from '../../provider-switches';
import { later, type Wiring } from '../../module-bag';
import type { CoreApiDeps } from '../../app';

/** What BOQ imports read from Catalogue, Templates and Boards, and keep in Media (boq.md §6). */
export function boqPorts(
  catalogue: CatalogueService,
  templateService: TemplateService,
  boards: ReturnType<typeof createBoards>,
  media?: Pick<
    ReturnType<typeof createMediaService>,
    'boqSourceOwned' | 'keepBoqSource' | 'boqSourcePdfOf'
  >,
): BoqPorts {
  return {
    // B6: the buyer's uploaded file, kept for the retention in force.
    ...(media
      ? {
          ownsSource: (ownerId: string, id: string) => media.boqSourceOwned(ownerId, id),
          keepSource: (ownerId: string, id: string, until: Date) =>
            media.keepBoqSource(ownerId, id, until),
          // B9: the buyer's own PDF, for the AI to read into draft rows when they ask.
          sourcePdf: (ownerId: string, id: string) => media.boqSourcePdfOf(ownerId, id),
        }
      : {}),
    candidates: (wordSets) => catalogue.boqCandidates(wordSets),
    variants: (ids) => catalogue.boqVariants(ids),
    async boqTemplates() {
      return (await templateService.listPublished('boq')).flatMap((t) => {
        const content = BoqContent.safeParse(t.content);
        return content.success ? [{ key: t.key, name: t.name, rooms: content.data.rooms }] : [];
      });
    },
    async boardItems(ownerId, boardId) {
      const board = await boards.get(ownerId, boardId).catch((error: unknown) => {
        if (error instanceof AppError && error.code === 'NOT_FOUND') return undefined;
        throw error;
      });
      return board?.items.map((i) => ({ title: i.title, sku: i.sku }));
    },
  };
}

/** What Commerce reads and asks of other modules (materials-orders.md §7). */
export function commercePorts(
  deps: Pick<CoreApiDeps, 'addresses' | 'orgAddresses' | 'db'>,
  modules: {
    pricing: PricingService;
    catalogue: CatalogueService;
    media: ReturnType<typeof createMediaService>;
    network: NetworkService;
    /** Projects' facts (editions.md L11): null with Projects off, where no project is found. */
    projects: Pick<CommercePorts, 'project' | 'milestones'> | null;
    reviews: Reviews;
    /** Seller Hub's category approvals (seller-hub.md S2), read at request time. */
    mayOffer: CommercePorts['mayOffer'];
  },
): CommercePorts {
  const { pricing, catalogue, media, network, projects: projectLinks, reviews } = modules;
  const absent = (error: unknown) => error instanceof AppError && error.code === 'NOT_FOUND';
  return {
    // L11: Projects' facts and milestones (editions.md §5); none with Projects off.
    project: async (projectId) => (projectLinks ? projectLinks.project(projectId) : undefined),
    milestones: async (projectId) => (projectLinks ? projectLinks.milestones(projectId) : []),
    addresses: deps.addresses,
    // rfqs.md R12: an RFQ's order is delivered to its maker's address, whoever paid.
    checkoutSiteOwner: rfqSiteOwner(deps.db),
    ...(deps.orgAddresses ? { orgAddresses: deps.orgAddresses } : {}),
    variants: (ids) => catalogue.variantFacts(ids),
    specAlternatives: (variantId) => catalogue.alternativeVariants(variantId),
    variantIdsOf: (ids) => catalogue.variantIdsOf(ids),
    productIdsOf: (ids, exec) => catalogue.productIdsOf(ids, exec),
    async productIds(ids) {
      if (ids.length === 0) return new Set<string>();
      const rows = await deps.db
        .select({ id: catalogueProducts.id })
        .from(catalogueProducts)
        .where(inArray(catalogueProducts.id, [...ids]));
      return new Set(rows.map((r) => r.id));
    },
    // The file sync's SKUs (offers.md §4); SKUs are unique and never reused (catalogue.md I2).
    async variantIdsBySku(skus) {
      if (skus.length === 0) return new Map();
      const rows = await deps.db
        .select({ id: catalogueVariants.id, sku: catalogueVariants.sku })
        .from(catalogueVariants)
        .where(inArray(catalogueVariants.sku, [...skus]));
      return new Map(rows.map((r) => [r.sku, r.id]));
    },
    categoryPath: (id) => catalogue.categoryPath(id),
    gstRateBps: async (hsn, at) => (await pricing.hsnRate(hsn, at))?.rateBps,
    levyCharges: (hsn, uqc, at) => pricing.levyCharges('goods', hsn, uqc, at),
    commissionBps: async (scopes, at) => BigInt((await pricing.commission(scopes, at)).rateBps),
    async seller(orgId) {
      const detail = await network.detail(orgId).catch((error: unknown) => {
        if (absent(error)) return undefined;
        throw error;
      });
      if (!detail) return undefined;
      const { party, reasons } = detail;
      // A trade buyer buys; it never sells (trade-accounts.md §1).
      if (party.kind === 'trade_buyer') return undefined;
      return {
        orgId,
        kind: party.kind,
        legalName: party.legalName,
        gstin: party.gstin ?? '',
        gstStateCode: party.gstStateCode ?? '',
        registeredAddress: party.registeredAddress ? formatAddress(party.registeredAddress) : null,
        // Proprietors deduct under their own (individual) PAN.
        individualOrHuf:
          party.businessType === 'individual' || party.businessType === 'proprietorship',
        hasPan: party.panVerifiedAt !== null,
        eligible: reasons.length === 0 && party.gstClassification === 'registered',
        // What the seller card shows the customer (consumer-protection-2026.md CP1, CP3).
        carePhone: party.carePhone,
        careEmail: party.careEmail,
        udyamNumber: party.udyamNumber,
      };
    },
    // FG-06: the seller's written authority and its e-invoicing, before its goods invoice.
    supplierInvoicing: (orgId) => network.supplierInvoicing(orgId),
    names: (orgIds) => network.names(orgIds),
    mayOffer: modules.mayOffer,
    async rating(orgId) {
      const { average, count } = await reviews.summary(orgId);
      return { average, count };
    },
    proofPhotos: (owner, ids) =>
      owner.kind === 'org' ? media.proofPhotosOf(owner.id, ids) : media.platformProofPhotosOf(ids),
    sitePhotos: (userId, ids) => media.sitePhotosOf(userId, ids),
    fileUrls: (ids) => media.urlsOf(ids),
    // Invoice matching's documents (invoice-matching.md M6, M9).
    supplierFiles: (orgId, ids) => media.supplierInvoicesOf(orgId, ids),
    supplierFile: (orgId, id) => media.supplierInvoiceOf(orgId, id),
    // Material certificates (material-proof.md P1, TP-06).
    certificateFiles: (orgId, ids) => media.materialCertificatesOf(orgId, ids),
  };
}

/** What commerceCore adds to the module bag. */
export interface CommerceCoreModules {
  commerceDeps: CommerceDeps & { trade: TradePricing };
  commerce: ReturnType<typeof createCommerce>;
}

export function commerceCore({ deps, m }: Wiring): CommerceCoreModules {
  const commerceDeps = {
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    checkoutsPerHour: deps.checkoutsPerHour,
    approvals: m.approvalGate,
    logistics: m.logistics,
    checkout: deps.checkoutPayments,
    ports: {
      ...commercePorts(deps, {
        pricing: m.pricing,
        catalogue: m.catalogue,
        media: m.media,
        network: m.network,
        // L11: with Projects off, Projects' service is never built and no project is found.
        projects: isOn(deps, 'projects') ? later(() => bothOf(m).commerceProjects) : null,
        reviews: m.reviews,
        // Built below; only called at request time (seller-hub.md S2).
        mayOffer: (orgId, path) => m.sellerHub.categories.mayOffer(orgId, path),
      }),
      // The price check after offers change (listing-extraction.md §6).
      offersChanged: (ids: readonly string[]) => m.listings.offersChanged(ids),
      takesWork: m.takesWork,
    },
    // Holds are policy-free at Payments: orders use the same primitives as milestones (§4).
    payments: deps.milestonePayments as OrderPayments,
    invoices: deps.orderInvoices ?? unavailableOrderInvoices(),
    promotions: m.promotions,
    onReleased: (tx: Tx, sale: ReleasedSale) => m.growth.onOrderReleased(tx, sale),
    // Delivered lines' warranties, and lines returned in full voided (warranties.md W1, W5).
    warranties: {
      delivered: (tx: Tx, order: MaterialsOrder) => m.aftersales.delivered(tx, order),
      returned: (tx: Tx, order: MaterialsOrder, lines: readonly ClaimLine[]) =>
        m.aftersales.returned(tx, order, lines),
      // A warranty return's replacement arrived: its claim is resolved (warranties.md W6).
      replaced: (tx: Tx, requestId: string) => m.serviceRequests.replaced(tx, requestId),
    } satisfies WarrantyHooks,
    ewayBills: gstOf(deps),
    // Installations (installation.md §6): Catalogue's quick-job packages and Projects' jobs.
    // L1: with Projects off, no installation is offered (editions.md §5).
    installations: isOn(deps, 'link.installations')
      ? later(() => bothOf(m).installations)
      : NO_INSTALLATIONS,
    // BOQ imports (boq.md §6): Catalogue's candidates, platform templates, the buyer's boards.
    boq: boqPorts(m.catalogue, m.templateService, m.boards, m.media),
    ai: m.ai.drafts,
    // Voice order drafts (voice-support.md §2.1): the instance taking new work; none, people type.
    transcription:
      deps.transcription &&
      switching(deps, 'transcription', deps.transcription, UNAVAILABLE_TRANSCRIPTION),
    // Samples (samples.md S9): Identity says who belongs to a sample's seller.
    sellerMembers: async (orgIds: readonly string[]) => {
      const facts = await (deps.subjects ?? noSubjects)(orgIds);
      return new Map(orgIds.map((id) => [id, facts.get(id)?.memberIds ?? []]));
    },
    // A buying business's members and roles (purchasing.md P12): who may still approve.
    ...(deps.teamMembers ? { purchaseMembers: deps.teamMembers } : {}),
    // Store pickup codes' digests under core-api's hash key, as pickup-otp.md's (trade-extras.md E4).
    pickupCodeKey: deps.crm.hmacKey,
    // Its template (adaptability.md §6.4, R3-30), the shipped one when none is in force.
    statementTemplate: (
      kind: string,
      where: { state: string | null; language: string },
      at: Date,
    ) => m.documentTemplates.pick(kind, where, at),
    // A trade statement's PDF (trade-extras.md E2), owned by the business so its members read it.
    requestStatementPdf: async (html: string, orgId: string, requestedBy: string, tx: Tx) =>
      (
        await m.media.requestDocument(
          { ownerKind: 'org', ownerId: orgId, html, requestedBy },
          undefined,
          tx,
        )
      ).id,
    // A payment receipt's PDF (buyer-extras.md DL6), owned by the buyer, who alone reads it.
    requestReceiptPdf: async (html: string, userId: string, requestedBy: string, tx: Tx) =>
      (
        await m.media.requestDocument(
          { ownerKind: 'user', ownerId: userId, html, requestedBy },
          undefined,
          tx,
        )
      ).id,
    // Trade accounts (trade-accounts.md §6): Network vouches for the business, Pricing its tier.
    trade: {
      buyers: (orgIds: readonly string[]) => m.network.tradeBuyers(orgIds),
      tierDiscountBps: (tier: string, scopes: readonly string[], at: Date) =>
        m.pricing.tierDiscountBps(tier, scopes, at),
    },
    // Trade credit (trade-credit.md §6): Financing's lines pay checkouts (built below; called at
    // request time).
    tradeCredit: {
      forCheckout: (orgId) => m.financing.trade.forCheckout(orgId),
      prepareDraw: (orgId, amountPaise) => m.financing.trade.prepareDraw(orgId, amountPaise),
      draw: (tx, prepared, input) => m.financing.trade.draw(tx, prepared, input),
      requestPayment: (checkoutId, intent) => m.financing.trade.requestPayment(checkoutId, intent),
      onCheckoutPaid: (tx, checkoutId) => m.financing.trade.onCheckoutPaid(tx, checkoutId),
      onCheckoutLapsed: (tx, checkoutId) => m.financing.trade.onCheckoutLapsed(tx, checkoutId),
    } satisfies TradeCreditPayments,
    // Supply-chain roles (supply-chain.md §6): Network's authorisations with Pricing's B2B lists.
    supply: {
      terms: (buyerOrgId, siteStateCode, lines) =>
        m.network.supply.supplyTerms(buyerOrgId, siteStateCode, lines),
      badges: (brand, sellerOrgIds) => m.network.supply.badges(brand, sellerOrgIds),
      upstream: (dealerOrgId) => m.network.supply.upstream(dealerOrgId),
    } satisfies SupplyChain,
  };
  const commerce = createCommerce(commerceDeps);
  return {
    commerceDeps,
    commerce,
  };
}

export function commerceRoutes(app: ZodApp, { m }: Wiring): void {
  // Materials orders (docs/design/materials-orders.md §5).
  registerCommerceRoutes(app, m.commerce, m.commerceDeps);
}
