// Platform templates (docs/design/templates.md). Wired by the composition root (app.ts, R3-41);
// moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import type { CatalogueService } from './modules/catalogue';
import type { PricingService, RateLibrary } from './modules/pricing';
import {
  createTemplateService,
  registerTemplateRoutes,
  type TemplatePorts,
} from './modules/templates';
import { templateSettings } from './registries';
import type { Wiring } from './module-bag';

/** What quote and upload templates read from Catalogue and Pricing (templates.md §6). */
export function templatePorts(
  pricing: PricingService,
  rates: RateLibrary,
  catalogue: CatalogueService,
): TemplatePorts {
  return {
    workItems: async (ids) =>
      (await catalogue.services.workItems(ids)).map((w) => ({
        id: w.id,
        name: w.name,
        unit: w.unit,
        serviceCode: w.serviceCode,
        status: w.status,
        includesMaterials: w.includesMaterials,
      })),
    resolveRates: (owners, ids, city, at) => rates.resolve(owners, ids, city, at),
    async sacRateBps(serviceCode, at) {
      const service = await catalogue.services.service(serviceCode);
      if (!service) throw new AppError('NOT_FOUND', 404, `No service ${serviceCode}.`);
      return (await pricing.taxRate(service.sacCode, at)).rateBps;
    },
    // Levies besides GST on the service's SAC (adaptability.md §4.2; R3-15); none as shipped.
    async sacLevies(serviceCode, at) {
      const service = await catalogue.services.service(serviceCode);
      if (!service) throw new AppError('NOT_FOUND', 404, `No service ${serviceCode}.`);
      return pricing.levyCharges('services', service.sacCode, null, at);
    },
    async uploadSchema(categoryId) {
      const { category, leaf, effective } = await catalogue.uploadSchema(categoryId);
      return {
        category: { id: category.id, name: category.name, slug: category.slug },
        leaf,
        effective,
      };
    },
  };
}

/** What templatesCore adds to the module bag. */
export interface TemplatesCoreModules {
  templateService: ReturnType<typeof createTemplateService>;
}

export function templatesCore({ deps, m }: Wiring): TemplatesCoreModules {
  const templateService = createTemplateService({
    db: deps.db,
    clock: deps.clock,
    ports: templatePorts(m.pricing, m.rates, m.catalogue),
    settings: templateSettings(deps.settings),
    // P6: advanced platform templates on Pro only.
    entitlements: {
      advancedTemplates: async (orgId) => (await m.proPlan.entitlements(orgId)).advancedTemplates,
    },
  });
  return {
    templateService,
  };
}

export function templatesRoutes(app: ZodApp, { m }: Wiring): void {
  registerTemplateRoutes(app, m.templateService);
}
