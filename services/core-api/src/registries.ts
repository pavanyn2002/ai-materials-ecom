// The shared registries every module contributes to (R3-41: moved from app.ts unchanged): each
// module declares its settings, kinds, adapters, processes, documents and prompts; these lists
// assemble them in a fixed order, which `test/route-snapshot.json` holds.
import type { Clock, PlatformMode } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { type AnyAdapter, createAdapterRegistry } from '@platform/kernel/providers';
import type { Db } from '@platform/outbox';
import { type DocumentKind, INVOICE_DOCUMENT_KINDS } from '@platform/templating/documents';
import { CUSTOM_RECORDS } from './custom-records';
import { aftersalesSettings } from './modules/aftersales';
import { AI_ADAPTERS, aiSettings, promptSettings } from './modules/ai';
import {
  AUTOMATION,
  type AutomationBody,
  automationDraftProblems,
  automationSettings,
  endpointDraftProblems,
  WEBHOOK_ALLOWED_HOSTS,
  WEBHOOK_ENDPOINT,
  type WebhookEndpointBody,
} from './modules/automations';
import { catalogueSettings, PROPOSAL_ACCEPT, SEARCH_FILTERS_PROMPT } from './modules/catalogue';
import { cityRegistrySettings } from './modules/cities';
import { CRM_ADAPTERS, crmSettings, LEAD_SUMMARY_PROMPT } from './modules/crm';
import {
  approvalPolicyKind,
  type ApprovalProcess,
  createCustomFields,
  createCustomise,
  createPreviewGate,
  createVersionRecorder,
  customFieldKind,
  type Customise,
  documentTemplateKind,
  type FieldFiles,
  type ItemKind,
  type VersionRecorder,
} from './modules/customise';
import {
  financingSettingGroups,
  financingSettings,
  invoiceDiscountingSettings,
  LENDER_ADAPTERS,
} from './modules/financing';
import {
  certificationSettings,
  growthLimitSettings,
  programmeSettings,
  recommendationSettings,
} from './modules/growth';
import { GST_ADAPTERS } from './modules/gst';
import { languageSettings, TRANSLATION_PACK } from './modules/languages';
import { mediaSettings } from './modules/media';
import {
  disclosureSettings,
  invoicingAuthoritySettings,
  NETWORK_APPROVAL_PROCESSES,
  networkSettings,
  proPlanSettings,
  VERIFICATION_ADAPTERS,
} from './modules/network';
import { pricingSettingGroups, pricingSettings, PROMOTION_ACTIVATE } from './modules/pricing';
import { privacySettings } from './modules/privacy';
import { breachSettings } from './modules/breaches';
import { providerInstanceKind, providerTestGuard } from './modules/providers';
import { reviewSettings } from './modules/reviews';
import { schedulingSettings, VIDEO_ADAPTERS } from './modules/scheduling';
import {
  brandSettingGroups,
  brandSettings,
  complianceSettings,
  cookieSettings,
  createSettings,
  policyVersionSettings,
  reraSettings,
  serviceSettingGroups,
  serviceSettings,
  type Settings,
  type SettingVersionRecorder,
} from './modules/settings';
import { supportSettings, TICKET_REPLY_PROMPT, TICKET_SUMMARY_PROMPT } from './modules/support';
import { takedownSettings } from './modules/takedowns';
import { platformTemplatePublished, type TemplateSettings } from './modules/templates';
import type { CoreApiDeps } from './app';
import { MATERIALS, PROJECTS } from './editions/load';
import { builtCatalogue, FEATURE_CATALOGUE as ALL_FEATURES } from './feature-catalogue';
import { MATERIALS_OFF_REGISTRY } from './editions/materials-off';
import { PROJECTS_OFF_REGISTRY } from './editions/projects-off';

/** Each product's entries: its builder's where it is part of this build (editions.md §4.2). */
const M = MATERIALS.builder?.registry ?? MATERIALS_OFF_REGISTRY;
const P = PROJECTS.builder?.registry ?? PROJECTS_OFF_REGISTRY;

/**
 * Every AI assist's prompt (docs/design/ai-gateway.md): the gateway knows only these, and Ops'
 * settings list them.
 */
export const AI_PROMPTS = [
  TICKET_SUMMARY_PROMPT,
  TICKET_REPLY_PROMPT,
  LEAD_SUMMARY_PROMPT,
  ...P.prompts.inspection,
  ...M.prompts.boqMatch,
  ...P.prompts.quotes,
  ...M.prompts.drafts,
  SEARCH_FILTERS_PROMPT,
  ...M.prompts.late,
];
/** Every module's settings (docs/design/configuration.md §2): the registry the console renders. */
export const SETTING_DEFINITIONS = [
  // Commerce's, its checkout recovery and its cities'.
  ...M.settings.commerce,
  // Projects', vendor-led workspaces (TV-02) and per-project billing (TV-03).
  ...P.settings.projects,
  ...recommendationSettings,
  ...catalogueSettings,
  // A property sale's RERA project number, by state (FG-04).
  ...P.settings.enquiry,
  ...M.settings.listing,
  ...pricingSettings,
  ...serviceSettings,
  ...schedulingSettings,
  ...supportSettings,
  // Takedown orders' clocks and the evidence's retention (intermediary-takedowns.md §7, FG-02).
  ...takedownSettings,
  ...aftersalesSettings,
  ...crmSettings,
  ...growthLimitSettings,
  ...programmeSettings,
  ...certificationSettings,
  ...mediaSettings,
  ...reviewSettings,
  ...P.settings.feedback,
  ...aiSettings,
  ...promptSettings(AI_PROMPTS),
  ...M.settings.logistics,
  ...networkSettings,
  // The Pro plan (pro-subscription.md §2): its price, trial, grace and seats.
  ...proPlanSettings,
  ...M.settings.board,
  ...policyVersionSettings,
  ...brandSettings,
  // The operator's own RERA agent registrations, shown on property-sales pages (TC-06).
  ...reraSettings,
  // The yearly dark-pattern self-audit (consumer-protection-2026.md CP10, TC-01).
  ...complianceSettings,
  ...cookieSettings,
  ...privacySettings,
  // The DPDP Rules 2025 r.7 breach clocks (dpdp-loose-ends.md §7, FG-07).
  ...breachSettings,
  // Business limits out of the database's CHECKs (adaptability.md §7, D-ADAPT-13).
  ...M.settings.ads,
  ...financingSettings,
  // Suppliers' invoice discounting: the switch, limits and consent days (lender-financing.md §7, TX-05).
  ...invoiceDiscountingSettings,
  ...P.settings.toolkitLimit,
  ...M.settings.posLimit,
  ...cityRegistrySettings,
  // The languages pages are read in (adaptability.md §9, R3-34).
  ...languageSettings,
  // Automations' budgets and webhook hosts (adaptability.md §6.3, R3-28).
  ...automationSettings,
  // Vendor scorecards' window and smallest sample (vendor-scorecards.md §2, TP-16).
  ...P.settings.scorecard,
  // A vendor's written authority for the platform to issue its tax invoices (TC-08).
  ...invoicingAuthoritySettings,
  // What a vendor or seller discloses to customers (TC-01, consumer-protection-2026.md §4).
  ...disclosureSettings,
  // Design and architecture's switch, trades and limits (design-architecture.md §9, TX-01).
  ...P.settings.design,
  // Equipment rental: the switch, kinds, limits, deposit and claim window (equipment-rental.md §10).
  ...M.settings.rental,
  // Labour hiring (TX-04), building permits (TX-02), job costing (FG-21), owned plant (FG-26) and
  // contractor reports (FG-28).
  ...P.settings.late,
];

/** What `{{settings.<key>}}` reads (configuration.md §10 S3): the register's public keys. */
export function templateSettings(settings: Settings): TemplateSettings {
  const publicKeys = new Set(settings.definitions().flatMap((d) => (d.public ? [d.key] : [])));
  return {
    isPublic: (key) => publicKeys.has(key),
    values: (keys, at) =>
      Object.fromEntries(settings.values(keys, at).map((ref) => [ref.key, ref.value])),
  };
}
/** Settings checked together (configuration.md §2): bands in order, a plan's shares, a floor. */
export const SETTING_GROUPS = [
  ...M.groups.logistics,
  ...serviceSettingGroups,
  ...P.groups.projects,
  ...pricingSettingGroups,
  // Commerce's, its checkout recovery's, its cities' and Ads'.
  ...M.groups.commerce,
  ...financingSettingGroups,
  ...brandSettingGroups,
];

/**
 * The transitions approval policies may stand before (docs/design/adaptability.md §6.2), each
 * declared by the module that owns it.
 */
export const APPROVAL_PROCESSES: readonly ApprovalProcess[] = [
  ...P.approvals.projects,
  PROMOTION_ACTIVATE,
  ...NETWORK_APPROVAL_PROCESSES,
  ...M.approvals.campaign,
  PROPOSAL_ACCEPT,
  ...M.approvals.goodwill,
  // Enquiry bookings and scorecard exclusions.
  ...P.approvals.late,
];

/** Approval policies over those processes (§6.2). */
export const APPROVAL_POLICY = approvalPolicyKind(APPROVAL_PROCESSES);

/** Custom fields on the records of src/custom-records.ts (docs/design/adaptability.md §6.1). */
export const CUSTOM_FIELD = customFieldKind(CUSTOM_RECORDS);

/**
 * Every document this release prints from a template (docs/design/adaptability.md §6.4, R3-30):
 * Payments' invoices and credit notes (their kinds shared through `@platform/templating`), the
 * toolkit's quote and the monthly trade statement. A template for a kind not listed is disabled
 * at boot (A5).
 */
export const DOCUMENT_KINDS: readonly DocumentKind[] = [
  ...INVOICE_DOCUMENT_KINDS,
  ...P.documents,
  // The trade statement, a part's delivery challan (FG-14) and the buyer's payment receipt (FG-13).
  ...M.documents,
];

/** Document templates on the register (§6.4). */
export const DOCUMENT_TEMPLATE = documentTemplateKind(DOCUMENT_KINDS);

/**
 * Every provider adapter this release ships for core-api's kinds (adaptability.md §8, R3-32): each
 * module declares its own with `defineAdapter`; a `provider_instance` item names one.
 */
export const PROVIDER_ADAPTERS = createAdapterRegistry([
  ...M.adapters,
  ...P.adapters,
  ...LENDER_ADAPTERS,
  ...VERIFICATION_ADAPTERS,
  ...GST_ADAPTERS,
  ...CRM_ADAPTERS,
  ...VIDEO_ADAPTERS,
  ...AI_ADAPTERS,
] as readonly AnyAdapter[]);
/** Provider instances from the console (§8): always two people and a passed test. */
export const PROVIDER_INSTANCE = providerInstanceKind(PROVIDER_ADAPTERS);

/**
 * Every definition kind this release declares (docs/design/adaptability.md §3): each module that
 * owns a kind declares it with `defineItemKind` and lists it here (R3-14 onward). Items of a kind
 * not listed are disabled at boot with the reason (A5).
 */
export const ITEM_KINDS: readonly ItemKind[] = [
  // Stage templates (adaptability.md §5.1, R3-20).
  ...P.kinds.stageTemplate,
  // Custom fields (adaptability.md §6.1, R3-24).
  CUSTOM_FIELD as ItemKind,
  // Translation packs (adaptability.md §9, R3-34).
  TRANSLATION_PACK,
  // Approval policies (adaptability.md §6.2, R3-26).
  APPROVAL_POLICY as ItemKind,
  // Automations and the webhook endpoints they call (adaptability.md §6.3, R3-28).
  AUTOMATION as ItemKind,
  WEBHOOK_ENDPOINT as ItemKind,
  // Enquiry lines (adaptability.md §5.2, R3-22): none ships active.
  ...P.kinds.enquiryLine,
  // Document templates (adaptability.md §6.4, R3-30).
  DOCUMENT_TEMPLATE,
  // Provider instances from the console (adaptability.md §8, R3-32).
  PROVIDER_INSTANCE as ItemKind,
  // Quote terms (projects.md §2c, TP-05) and a city's permit rules per project type (TX-02).
  ...P.kinds.late,
];

/**
 * Custom fields' values over the register's definitions (§6.1); the server's activation job
 * (`reconcile`) keeps their indexes. With `files`, a customer or vendor sets an attachment field
 * to their own upload (R3-11 CF-1); without, never.
 */
export const customFieldsFor = (
  deps: Pick<CoreApiDeps, 'db' | 'clock' | 'customise' | 'logger'>,
  files?: FieldFiles,
) =>
  createCustomFields({
    db: deps.db,
    clock: deps.clock,
    reader: deps.customise,
    kind: CUSTOM_FIELD,
    records: CUSTOM_RECORDS,
    files,
    logger: deps.logger,
  });

/**
 * core-api's definition register over its kinds, sharing the settings register's counter
 * (D-ADAPT-2); `start()` it before serving, after settings.
 */
export const createCoreCustomise = (deps: {
  db: Db;
  clock: Clock;
  settings: Settings;
  logger?: Logger | false;
  /** Tests only: the kinds to declare instead of this release's. */
  kinds?: readonly ItemKind[];
}): Customise => {
  const customise: Customise = createCustomise({
    db: deps.db,
    clock: deps.clock,
    kinds: deps.kinds ?? ITEM_KINDS,
    counter: deps.settings,
    // A stage template's inspection checklist is a published platform checklist (§5.1).
    draftChecks: {
      ...P.draftChecks(deps.db),
      // A rule's message templates are published, and it sets only fields its author may write
      // (§6.3); an endpoint's host is on the allow-list when the list is not empty.
      [AUTOMATION.kind]: (body, _key, author) =>
        automationDraftProblems(body as AutomationBody, author, {
          templatePublished: (key) => platformTemplatePublished(deps.db, 'message', key),
          fieldWriters: (key) => customise.at(CUSTOM_FIELD, key)?.body.staffWrite ?? null,
        }),
      [WEBHOOK_ENDPOINT.kind]: async (body) =>
        endpointDraftProblems(body as WebhookEndpointBody, deps.settings.at(WEBHOOK_ALLOWED_HOSTS)),
    },
    // A6 (adaptability.md §10.2): money, tax, policy and approval revisions after a preview.
    previewGate: createPreviewGate(deps.clock),
    // §8: a provider instance activates only after a passed test of that revision.
    guards: [providerTestGuard()],
    // §10.3: every activation and retirement records a configuration version.
    versions: createVersionRecorder(deps.clock),
    logger: deps.logger,
  });
  return customise;
};

/** The settings register's versions through the definition register's recorder (§10.3). */
const settingVersions =
  (record: VersionRecorder): SettingVersionRecorder =>
  (tx, change) =>
    record(tx, { ...change, items: [] });

/** core-api's settings over its register; `start()` it before serving (configuration.md §6). */
export const createCoreSettings = (deps: {
  db: Db;
  clock: Clock;
  logger?: Logger | false;
  /** The deployment mode whose shipped defaults apply (platform-mode.md M4); unset, saas. */
  mode?: PlatformMode | undefined;
}) =>
  createSettings({
    ...deps,
    definitions: SETTING_DEFINITIONS,
    groups: SETTING_GROUPS,
    // A6 (adaptability.md §10.2): money, tax and policy values after a preview.
    previewGate: createPreviewGate(deps.clock),
    // Every activation records a configuration version (adaptability.md §10.3).
    versions: settingVersions(createVersionRecorder(deps.clock)),
  });
/** The feature catalogue of this build: a product cut leaves its product's features out (FE-06). */
export const FEATURE_CATALOGUE = builtCatalogue(ALL_FEATURES, {
  materials: MATERIALS.builder !== undefined,
  projects: PROJECTS.builder !== undefined,
});
