// Customise public API (docs/design/adaptability.md §3): the definition register. A module that
// owns a kind declares it with `defineItemKind` in its own code, lists it in app.ts's ITEM_KINDS,
// and reads its items through `CustomiseReader`; documents keep an `ItemRef` (A3). Custom fields'
// values (§6.1) are read and written only here. The pure rules are exported for their tests.
// Nothing else reaches into this module.
export * from './kinds';
export * from './activation-rules';
export * from './boot-rules';
export * from './resolve';
export { configItems, type ConfigItem } from './schema';
// Previews (§10.2, R3-37).
export * from './preview-rules';
export { configPreviews, type ConfigPreview } from './preview-schema';
export { createPreviewGate, type PreviewGate } from './preview-gate';
export {
  createPreviews,
  ruleProblems,
  type PreviewInput,
  type Previews,
  type PreviewSimulators,
  type PreviewViewer,
} from './previews';
export { PREVIEWS_PER_MINUTE, registerPreviewRoutes } from './routes-previews';
// Versions and rollback (§10.3, R3-38).
export * from './version-rules';
export { configVersions, type ConfigVersion } from './version-schema';
export {
  createConfigVersions,
  createVersionRecorder,
  type ConfigVersions,
  type RollbackDraft,
  type RollbackLeft,
  type RollbackResult,
} from './versions';
export { registerVersionRoutes } from './routes-versions';
export {
  createCustomise,
  type ActivationGuard,
  ITEM_APPROVALS_PAGE,
  MAX_OPEN_ITEM_DRAFTS,
  type Customise,
  type CustomiseReader,
  type DraftCheck,
  type InForceItem,
  type ItemInput,
  type PreparedDraft,
} from './service';
export { registerCustomiseAdminRoutes } from './routes-admin';
export { registerCustomiseRoutes } from './routes';
// Custom fields (§6.1, R3-24).
export * from './field-kind';
export * from './field-values';
// Answers' order, pins and history (§6.1.3, TP-20).
export * from './field-answers';
export {
  ANSWER_BY,
  ANSWER_CHANGE,
  customFieldAnswers,
  type AnswerBy,
  type AnswerChange,
  type CustomFieldAnswer,
} from './answer-schema';
export {
  expressionText,
  filterCondition,
  indexAction,
  indexName,
  indexRetryMs,
  indexShape,
  opsOf,
  INDEX_RETRY_MAX_MS,
  INDEX_RETRY_MS,
  type IndexState,
} from './field-sql';
export {
  createCustomFields,
  type CustomFields,
  type FieldActor,
  type FieldFiles,
  type PartyCaller,
  type PlaceCondition,
  type ReconcileResult,
  HISTORY_LIMIT,
  RECONCILE_LOCK,
} from './fields';
export { customFieldsPersonalData } from './field-personal-data';
export { registerCustomFieldAdminRoutes, registerCustomFieldRoutes } from './routes-fields';
// Approval policies (§6.2, R3-26).
export * from './approval-process';
export * from './approval-policy';
export * from './approval-rules';
export * from './approval-replay';
export { seedApprovalPolicies } from './approval-seeds';
export {
  approvalDelegations,
  approvalInstances,
  approvalSteps,
  type ApprovalDelegation,
  type ApprovalInstance,
  type ApprovalStep,
} from './approval-schema';
export {
  DELEGATION_FRESH_DAYS,
  MAX_DELEGATION_DAYS,
  MAX_OPEN_DELEGATIONS,
} from './approval-delegations';
export {
  createApprovals,
  type ApprovalActor,
  type ApprovalCarryOut,
  type Approvals,
  type ApprovalView,
} from './approvals';
export { approvalActorOf, registerApprovalRoutes } from './routes-approvals';
// Configuration packages (§10.1, R3-36).
export * from './package-rules';
// Both name a `Refusal`: the approvals' keeps the name, the packages' is PackageRefusal.
export type { Refusal } from './approval-rules';
export type { Refusal as PackageRefusal } from './package-rules';
export * from './package-scan';
export { configImports, type ConfigImport, type ImportEntry } from './package-schema';
export type { PackageDeps } from './package-context';
export type { ExportedPackage, ExportSelection, LeftOut } from './package-export';
export {
  createConfigPackages,
  IMPORTS_PAGE,
  type ConfigPackages,
  type EntryView,
  type ImportView,
} from './packages';
export { registerConfigPackageRoutes } from './routes-packages';
// The drift report: a package compared with this deployment (§10.4, R3-39).
export {
  createPackageCompare,
  madeByHand,
  ORIGINS,
  provenanceOf,
  type ComparePackage,
  type DriftEntry,
  type DriftReport,
  type HereState,
  type OnlyHere,
  type Origin,
  type Provenance,
} from './package-compare';
export { registerConfigDriftRoutes } from './routes-drift';
export {
  createDocumentTemplates,
  DOCUMENT_KIND_PATTERN,
  documentKindProblems,
  DocumentTemplateBody,
  documentTemplateKind,
  type DocumentTemplateKind,
  type DocumentTemplates,
} from './document-templates';
export { registerDocumentTemplateRoutes } from './routes-documents';
export { templatePreview, type TemplatePreview } from './document-preview';
