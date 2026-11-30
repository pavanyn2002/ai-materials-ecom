// The definition register's modules (docs/design/adaptability.md §3, §6.2, §10): approval policies,
// document templates, custom fields, configuration packages, versions, the drift report and
// previews. Wired by the composition root (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { approvalCarryOut } from './approval-ports';
import { placeAllowedOf, placeFilterOf } from './modules/cities';
import {
  createApprovals,
  createConfigPackages,
  createConfigVersions,
  createDocumentTemplates,
  createPackageCompare,
  createPreviews,
  createVersionRecorder,
  type PlaceCondition,
  registerApprovalRoutes,
  registerConfigDriftRoutes,
  registerConfigPackageRoutes,
  registerCustomFieldAdminRoutes,
  registerCustomFieldRoutes,
  registerCustomiseAdminRoutes,
  registerCustomiseRoutes,
  registerDocumentTemplateRoutes,
  registerPreviewRoutes,
  registerVersionRoutes,
} from './modules/customise';
import { previewSimulators } from './preview-ports';
import {
  APPROVAL_POLICY,
  APPROVAL_PROCESSES,
  customFieldsFor,
  DOCUMENT_KINDS,
  DOCUMENT_TEMPLATE,
} from './registries';
import type { Wiring } from './module-bag';
import { editionOf } from './edition-links';

/** What customiseCore adds to the module bag. */
export interface CustomiseCoreModules {
  approvals: ReturnType<typeof createApprovals>;
  approvalGate: ReturnType<ReturnType<typeof createApprovals>['asGate']>;
  documentTemplates: ReturnType<typeof createDocumentTemplates>;
  customFields: ReturnType<typeof customFieldsFor>;
  configPackages: ReturnType<typeof createConfigPackages>;
  configVersions: ReturnType<typeof createConfigVersions>;
  configDrift: ReturnType<typeof createPackageCompare>;
}

export function customiseCore({ deps, m }: Wiring): CustomiseCoreModules {
  // Approval policies (docs/design/adaptability.md §6.2): the gate the owning modules call before
  // a transition, and an approved request carried out through them (built below; called later).
  const approvals = createApprovals({
    db: deps.db,
    clock: deps.clock,
    reader: deps.customise,
    kind: APPROVAL_POLICY,
    processes: APPROVAL_PROCESSES,
    carryOut: approvalCarryOut(
      {
        promotions: () => m.promotions,
        network: () => m.network,
        sellerHub: () => m.sellerHub,
        catalogue: () => m.catalogue,
        // Each product's processes, carried out by its own modules (editions.md §4.2).
        goods: () => m.materialsLinks.approvals,
        work: () => m.projectsLinks.approvals,
      },
      editionOf(deps),
    ),
    logger: deps.logger,
  });
  const approvalGate = approvals.asGate();
  // Document templates in force (adaptability.md §6.4, R3-30), read from the register.
  const documentTemplates = createDocumentTemplates(deps.customise, DOCUMENT_TEMPLATE);
  // Custom fields' values on records (docs/design/adaptability.md §6.1); a party's attachment
  // is their own upload (R3-11 CF-1).
  const customFields = customFieldsFor(deps, {
    attachmentsOf: (userId, ids) => m.media.attachmentsOf(userId, ids),
    claimAttachments: (userId, ids) => m.media.claimAttachments(userId, ids),
  });
  // Configuration packages between deployments (adaptability.md §10.1).
  const configPackages = createConfigPackages({
    db: deps.db,
    clock: deps.clock,
    customise: deps.customise,
    settings: deps.settings,
    release: deps.release,
    // An activated import is one configuration version (adaptability.md §10.3).
    versions: createVersionRecorder(deps.clock),
    logger: deps.logger,
  });
  // Versions and rollback to one as drafts (adaptability.md §10.3).
  const configVersions = createConfigVersions({
    db: deps.db,
    clock: deps.clock,
    customise: deps.customise,
    settings: deps.settings,
    logger: deps.logger,
  });
  // The drift report: a package against this deployment (adaptability.md §10.4).
  const configDrift = createPackageCompare({
    db: deps.db,
    clock: deps.clock,
    customise: deps.customise,
    settings: deps.settings,
    release: deps.release,
    logger: deps.logger,
  });
  return {
    approvals,
    approvalGate,
    documentTemplates,
    customFields,
    configPackages,
    configVersions,
    configDrift,
  };
}

/** What customisePreviews adds to the module bag. */
export interface CustomisePreviewsModules {
  previews: ReturnType<typeof createPreviews>;
}

export function customisePreviews({ deps, m }: Wiring): CustomisePreviewsModules {
  // Previews of drafts before they activate (adaptability.md §10.2, A6): each effect over the
  // module that owns the change (preview-ports.ts).
  const previews = createPreviews({
    db: deps.db,
    clock: deps.clock,
    kinds: () => deps.customise.kinds(),
    settings: deps.settings,
    simulators: previewSimulators({
      db: deps.db,
      now: () => deps.clock.now(),
      settings: deps.settings,
      customise: deps.customise,
      rulePacks: m.rulePacks,
      approvals: m.approvals,
      automations: m.automations,
      languages: m.languages,
      documents: DOCUMENT_KINDS,
      categoryPath: (id) => m.catalogue.categoryPath(id),
      serviceCategoryPath: (code) => m.catalogue.services.categoryPath(code),
      goods: m.materialsLinks.previews,
      work: m.projectsLinks.previews,
    }),
    logger: deps.logger,
  });
  return {
    previews,
  };
}

export function customiseRoutes(app: ZodApp, { deps, m }: Wiring): void {
  // The definition register: the Customise console and other services' reads
  // (docs/design/adaptability.md §3).
  registerCustomiseAdminRoutes(app, deps.customise);
  registerCustomiseRoutes(app, deps.customise);
  // Configuration packages: export, import, diff, decide, activate (adaptability.md §10.1).
  registerConfigPackageRoutes(app, m.configPackages);
  // The drift report behind `pnpm config:diff` (adaptability.md §10.4).
  registerConfigDriftRoutes(app, m.configDrift);
  // Configuration versions and rollback as drafts (adaptability.md §10.3).
  registerVersionRoutes(app, m.configVersions);
  // Previews of drafts, kept for the second person and A6 (adaptability.md §10.2).
  registerPreviewRoutes(app, m.previews, {
    now: () => deps.clock.now(),
    allowedOf: placeAllowedOf,
    perMinute: deps.previewsPerMinute,
  });
  registerApprovalRoutes(app, m.approvals);
  // Custom fields' values: Ops per record type, customers and vendors on their own records
  // (docs/design/adaptability.md §6.1).
  registerCustomFieldAdminRoutes(app, m.customFields, (request) => {
    const filter = placeFilterOf(request);
    if (!filter) return undefined;
    // The queues' condition (cities.md C7) on the record type's own city and PIN columns.
    const place: PlaceCondition = (city, pincode) => filter(city as never, pincode as never);
    return place;
  });
  registerCustomFieldRoutes(app, m.customFields);
}

export function customiseDocumentTemplateRoutes(app: ZodApp, _w: Wiring): void {
  // Document templates' kinds and the preview (§6.4, R3-30)
  registerDocumentTemplateRoutes(app, DOCUMENT_KINDS);
}
