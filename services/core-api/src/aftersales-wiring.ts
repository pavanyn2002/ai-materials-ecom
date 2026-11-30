// Aftersales (docs/design/warranties.md, amc-plans.md): the warranty wallet, service requests and
// AMC plans. Wired by the composition root (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { emitMetric } from '@platform/kernel/logger';
import { aftersalesPorts, serviceRequestPorts } from './aftersales-ports';
import {
  createAftersales,
  createAmc,
  createAmcCatalogue,
  createServiceRequests,
  registerAftersalesRoutes,
  registerAmcRoutes,
  registerServiceRequestRoutes,
} from './modules/aftersales';
import { gstStates } from './modules/pricing';
import { typeRulesOf } from './modules/scheduling';
import { later, type Wiring } from './module-bag';

/** What aftersalesCore adds to the module bag. */
export interface AftersalesCoreModules {
  aftersales: ReturnType<typeof createAftersales>;
  serviceRequests: ReturnType<typeof createServiceRequests>;
  amcCatalogue: ReturnType<typeof createAmcCatalogue>;
  amc: ReturnType<typeof createAmc>;
}

export function aftersalesCore({ deps, m }: Wiring): AftersalesCoreModules {
  // The warranty wallet (docs/design/warranties.md): registered from Commerce's deliveries and
  // Projects' releases in their transactions (W1); Network is built below, read at request time.
  const aftersales = createAftersales({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    ports: aftersalesPorts({
      media: m.media,
      network: { names: (orgIds) => m.network.names(orgIds) },
      goods: later(() => m.materialsLinks.aftersales.wallet),
      work: later(() => m.projectsLinks.aftersales.wallet),
    }),
    // The delivery or release stands; the log says why the warranty did not register.
    onError: (err, step) => {
      if (deps.logger) deps.logger.error({ err, step }, 'warranty registration failed');
    },
    // The daily reconciliation repaired what a failed hook missed (warranties.md W1, W5).
    onRepaired: ({ registered, voided }) => {
      if (!deps.logger) return;
      deps.logger.warn({ registered, voided }, 'warranty reconciliation repaired');
      emitMetric(deps.logger, {
        namespace: 'platform/aftersales',
        name: 'WarrantiesRepaired',
        value: registered + voided,
        unit: 'Count',
        dimensions: { service: 'core-api' },
      });
    },
  });
  // Service requests and claims (docs/design/warranties.md §3–§7, R2-41): revisits on the
  // vendor's calendar, warranty returns in Commerce, paid work as quick jobs. Commerce and Support
  // are built below and reached at request time.
  const serviceRequests = createServiceRequests({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    ports: serviceRequestPorts({
      media: m.media,
      network: { names: (orgIds) => m.network.names(orgIds) },
      scheduling: m.scheduling,
      addresses: deps.addresses,
      goods: later(() => m.materialsLinks.aftersales.requests),
      work: later(() => m.projectsLinks.aftersales.requests),
      tickets: async (requestId) =>
        (await m.support.list({ serviceRequestId: requestId })).map((t) => ({
          id: t.id,
          subject: t.subject,
          status: t.status,
        })),
    }),
  });
  const amcCatalogue = createAmcCatalogue({
    db: deps.db,
    clock: deps.clock,
    ports: {
      async quickJobPackage(id) {
        const pkg = await m.packages.get(id).catch((error: unknown) => {
          if (error instanceof AppError && error.code === 'NOT_FOUND') return undefined;
          throw error;
        });
        return (
          pkg && {
            name: pkg.name,
            serviceCode: pkg.serviceCode,
            jobMinutes: pkg.jobMinutes,
            active: pkg.status === 'active',
          }
        );
      },
      async serviceTerms(code, at) {
        const service = await m.catalogue.services.service(code).catch((error: unknown) => {
          if (error instanceof AppError && error.code === 'NOT_FOUND') return undefined;
          throw error;
        });
        if (!service) return undefined;
        const rate = await m.pricing.taxRate(service.sacCode, at).catch((error: unknown) => {
          if (error instanceof AppError && error.code === 'TAX_RATE_MISSING') return undefined;
          throw error;
        });
        // R3-16: AMC plans charge GST alone; one a levy falls on is not sold (fail closed).
        const levies = await m.pricing.levyCharges('services', service.sacCode, null, at);
        return {
          name: service.name,
          active: service.status === 'active',
          sacRateBps: rate ? BigInt(rate.rateBps) : null,
          fee: (await m.pricing.platformFeeRule([`service:${code}`, 'default'], at))?.fee,
          feeGstBps: m.pricing.taxParams(at).feeGstBps,
          ...(levies === undefined || levies.length > 0 ? { levied: true } : {}),
        };
      },
    },
  });
  const amc = createAmc({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    catalogue: amcCatalogue,
    ports: {
      async site(customerId, addressId) {
        const [address] = await deps.addresses(customerId, [addressId]);
        return (
          address && {
            addressId: address.id,
            city: address.city,
            pincode: address.pincode,
            siteStateCode: gstStates(deps.settings).gstCode(address.stateCode) ?? null,
          }
        );
      },
      horizonDays: () => typeRulesOf(deps.settings)('quick_job').horizonDays,
      // Projects' quick jobs as AMC visits, read when called (editions.md §4.2).
      visits: later(() => m.projectsLinks.aftersales.amcVisits),
    },
  });
  return {
    aftersales,
    serviceRequests,
    amcCatalogue,
    amc,
  };
}

export function aftersalesRoutes(app: ZodApp, { m }: Wiring): void {
  // The warranty wallet (docs/design/warranties.md §4).
  registerAftersalesRoutes(app, m.aftersales);
  // Service requests and claims (docs/design/warranties.md §4, R2-41).
  registerServiceRequestRoutes(app, m.serviceRequests);
}

export function aftersalesAmcRoutes(app: ZodApp, { m }: Wiring): void {
  // AMC plans (docs/design/amc-plans.md §4).
  registerAmcRoutes(app, { amc: m.amc, catalogue: m.amcCatalogue });
}
