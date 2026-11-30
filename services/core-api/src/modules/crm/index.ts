// CRM public API (docs/design/crm.md). Other modules move leads through the service; nothing else
// in the module is imported from outside.
export { registerCrmRoutes } from './routes';
export * from './rules';
export * from './settings';
export {
  mockCallTracking,
  mockLeadAds,
  type CallTrackingProvider,
  type LeadAdsProvider,
} from './providers';
export { LEAD_SUMMARY_PROMPT } from './ai-prompts';
export { crmActivities, crmAgents, crmLeads, crmSnippets } from './schema';
export {
  createCrmService,
  type BookPort,
  type ConversationLookup,
  type CrmService,
  type Lead,
} from './service';
// A lead's projects (crm.md §12, TP-14), for Projects' handoff.
export type { LeadForProject, ProjectLinks, RequestContact } from './project-links';
// Its part in a person's data rights (docs/design/data-rights.md §6).
export { crmPersonalData } from './personal-data';
// Its provider adapters (adaptability.md §8, R3-32).
export { CRM_ADAPTERS } from './adapters';
