// Communications service entry points used by its consumers, jobs and tests.
export { buildApp, SERVICE_NAME, type CommsDeps } from './app';
export {
  createBreaker,
  logChannel,
  memoryChannel,
  sesEmailChannel,
  type Channel,
} from './channels';
export { handleTemplateEvent, syncTemplates, type FeedTemplate } from './read-model';
export { recordProviderStatus, type ProviderStatus } from './status';
