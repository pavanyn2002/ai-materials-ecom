// The AI module's public API (docs/design/ai-gateway.md). Features draft through `Ai['gateway']`,
// passed to them as a port; other modules reach this module only through what is exported here.
export { aiCalls, aiPurposeSettings, aiQuotaUsage } from './schema';
export { createAi, type Ai, type AiActor, type AiPurposeView } from './service';
export { registerAiRoutes } from './routes';
export {
  AI_CALLS_RETENTION,
  AI_EFFORTS,
  AI_MODEL,
  aiSettings,
  effortSetting,
  maxTokensSetting,
  promptSettings,
} from './settings';
export { aiAnswer, aiAnswerSchema, NO_AI, type AiDrafts } from './wire';
// The number check drafts that cite figures pass before they are shown (editions.md §4.2).
export { checkNumbers, normalNumber, numbersIn, type NumberCheck } from './number-check';
// Its provider adapters (adaptability.md §8, R3-32).
export { AI_ADAPTERS } from './adapters';
