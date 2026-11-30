// @platform/ai: the AI gateway (docs/design/ai-gateway.md, ADR-0024 U2).
export * from './types';
export {
  createAiGateway,
  SHARED_RULES,
  timedOut,
  type AiErrorStage,
  type AiGateway,
} from './gateway';
export { definePrompt } from './prompt';
export { findPersonalData, redactText, verhoeffValid } from './redact';
export { outputJsonSchema } from './schema';
export { memoryAiStore, type MemoryAiStore } from './memory-store';
export { mockAiProvider, MOCK_MODEL, type MockAiProvider, type MockFault } from './providers/mock';
export {
  AUDIO_TYPES,
  markedTranscript,
  MOCK_TRANSCRIPT_MARKER,
  mockTranscription,
  type AudioType,
  type MockTranscription,
  type Transcript,
  type Transcription,
  type TranscriptionAsked,
  type TranscriptionRequest,
  type TranscriptLanguage,
} from './transcription';
export {
  anthropicAiProvider,
  bedrockAiProvider,
  CLAUDE_MODEL,
  CLAUDE_MODELS,
  readReply,
  type ClaudeModel,
  userContent,
} from './providers/claude';
