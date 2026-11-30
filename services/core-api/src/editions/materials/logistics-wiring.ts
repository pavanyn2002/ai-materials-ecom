// Logistics (docs/design/logistics.md). Wired by the composition root (app.ts, R3-41); moved here
// from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import type { CatalogueService } from '../../modules/catalogue';
import { offerLeadDays } from '../../modules/commerce';
import {
  createLogistics,
  type LogisticsDeps,
  type LogisticsPorts,
  registerLogisticsRoutes,
} from '../../modules/logistics';
import { createMediaService } from '../../modules/media';
import type { NetworkService } from '../../modules/network';
import type { PricingService } from '../../modules/pricing';
import type { Wiring } from '../../module-bag';

/** What Logistics reads and asks of other modules (logistics.md §6). */
export function logisticsPorts(modules: {
  db: Db;
  pricing: PricingService;
  catalogue: CatalogueService;
  media: ReturnType<typeof createMediaService>;
  network: NetworkService;
}): LogisticsPorts {
  const { db, pricing, catalogue, media, network } = modules;
  return {
    variants: async (ids) =>
      (await catalogue.variantFacts(ids)).map((v) => ({
        id: v.id,
        categoryPath: v.categoryPath,
        shipping: v.shipping,
      })),
    categoryExists: async (id) => (await catalogue.categoryPath(id)).length > 0,
    // Until Seller Hub's pickup addresses (R1-30), a seller ships from its registered address.
    async sellerPincode(orgId) {
      const detail = await network.detail(orgId).catch((error: unknown) => {
        if (error instanceof AppError && error.code === 'NOT_FOUND') return undefined;
        throw error;
      });
      return detail?.party.registeredAddress?.pincode;
    },
    // Q4: the slowest of the seller's offers of those variants (R1-12; marketplace-orders.md §6).
    leadDays: offerLeadDays(db),
    taxRateBps: async (code, at) => (await pricing.taxRate(code, at)).rateBps,
    levied: async (code, at) => {
      const levies = await pricing.levyCharges('services', code, null, at);
      return levies === undefined || levies.length > 0;
    },
    storeProofPhoto: async (input) => (await media.ingest({ purpose: 'proof_photo', ...input })).id,
    fileUrls: (ids) => media.urlsOf(ids),
  };
}

/** What logisticsCore adds to the module bag. */
export interface LogisticsCoreModules {
  logisticsDeps: LogisticsDeps;
  logistics: ReturnType<typeof createLogistics>;
}

export function logisticsCore({ deps, m }: Wiring): LogisticsCoreModules {
  // Logistics first: Commerce books seller orders' shipments through it (marketplace-orders.md §6).
  const logisticsDeps = {
    db: deps.db,
    clock: deps.clock,
    provider: deps.logistics?.provider,
    // §8: new shipments go to the active instance; booked ones finish on theirs. Unset where no
    // instances run, so a test overriding `provider` still gets its carrier.
    providers: deps.providers?.instances ? m.providerSets.logistics : undefined,
    register: deps.settings,
    ports: logisticsPorts({
      db: deps.db,
      pricing: m.pricing,
      catalogue: m.catalogue,
      media: m.media,
      network: m.network,
    }),
    // Pickup codes' digests (pickup-otp.md P2) under core-api's hash key.
    pickupCodeKey: deps.crm.hmacKey,
  };
  const logistics = createLogistics(logisticsDeps);
  return {
    logisticsDeps,
    logistics,
  };
}

export function logisticsRoutes(app: ZodApp, { m }: Wiring): void {
  // Logistics: the promise, shipments, tracking (docs/design/logistics.md §4).
  registerLogisticsRoutes(app, m.logistics, m.logisticsDeps);
}
