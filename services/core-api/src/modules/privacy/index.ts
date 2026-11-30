// Self-service data rights module public API (docs/design/data-rights.md).
export type {
  BundlePort,
  ConsentLookup,
  ErasureContext,
  PartErasure,
  PersonalDataPart,
  StepUpLookup,
} from './ports';
export { registerPrivacyRoutes } from './routes';
export * as privacyRules from './rules';
export { createDataRightsRunner, type DataRightsRunner } from './runner';
export { privacyRequestParts, privacyRequests } from './schema';
export { createDataRights, type DataRights, type DataRightsDeps } from './service';
export { ERASURE_COOLING_OFF, EXPORT_KEPT, privacySettings } from './settings';
