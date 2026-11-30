// Templates module public API. Other modules and core-api's app import only from here.
export { registerTemplateRoutes } from './routes';
export { TEMPLATE_VERSION_STATUSES, templates, templateVersions } from './schema';
export {
  allocate,
  PlanContent,
  QuoteContent,
  QuoteVariables,
  renderDocument,
  renderQuote,
  type TemplatePorts,
  type UploadSchema,
  type WorkItemFacts,
} from './documents';
export {
  PLATFORM_BOQ_SEEDS,
  PLATFORM_MESSAGE_SEEDS,
  PLATFORM_SEEDS,
  platformSeeds,
  seedPlatformTemplates,
  type MessageSeed,
} from './seeds';
export { SEED_UPGRADES, upgradePlatformTemplates, withLiterals } from './seed-upgrades';
export { MESSAGE_TRANSLATIONS } from './seeds-languages';
export type { TemplateSeed } from './seeds-documents';
export {
  createTemplateService,
  platformTemplatePublished,
  templateSettingKeys,
  validateTemplate,
  type Owner,
  type TemplateEntitlements,
  type TemplateSettings,
  type TemplateService,
} from './service';
export { BoardContent, BoqContent, TEMPLATE_TYPES, type TemplateType } from './types';
