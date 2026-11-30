// The AI gateway's settings (docs/design/ai-gateway.md, configuration.md §10 S3; R2-74): the model,
// each purpose's effort and output ceiling, and how long the call log is kept. Each default is what
// the code shipped (C10): the provider's model and the prompt's own effort and ceiling.
import { CLAUDE_MODEL, CLAUDE_MODELS, type AiEffort, type AiTuning } from '@platform/ai';
import { AppError } from '@platform/kernel';
import {
  defineSetting,
  enumOf,
  int,
  type SettingDefinition,
  type SettingsReader,
} from '../settings';

const DAY_MS = 86_400_000;
/** The efforts a prompt may run at (the gateway's `AiEffort`). */
export const AI_EFFORTS = ['low', 'medium', 'high'] as const satisfies readonly AiEffort[];

/**
 * The model every purpose runs on, or one purpose (scope `purpose:<purpose>`). A deploy-level risk:
 * two people, and only a model on the providers' allow-list (`CLAUDE_MODELS`), which they check
 * again before a call.
 */
export const AI_MODEL = defineSetting({
  key: 'ai.claude.model',
  type: enumOf(CLAUDE_MODELS),
  unit: 'choice',
  default: CLAUDE_MODEL,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'ai:manage',
  scopes: ['default', 'purpose'],
  public: false,
  group: 'AI › Model',
  label: 'Claude model',
  help: 'The model drafts run on, for every purpose or one; each on the list takes the same request. A change applies to the next draft.',
});

/**
 * The call log's retention (ai-gateway.md §2): it names who drafted about whom, so it is kept no
 * longer than this. Two people; the sweep reads it from the register itself and deletes nothing
 * when it cannot (fail closed).
 */
export const AI_CALLS_RETENTION = defineSetting({
  key: 'privacy.retention.ai_calls_days',
  type: int({ min: 30, max: 3650 }),
  unit: 'days',
  default: 180,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default'],
  public: false,
  group: 'Privacy › Retention',
  label: 'AI call log kept',
  help: 'Days the AI call log (purpose, who drafted, about what, tokens) is kept.',
});

/** The prompt facts a purpose's settings are made from. */
interface Tunable {
  purpose: string;
  effort: AiEffort;
  maxTokens: number;
}

const tuning = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'ai:manage',
} as const;

export const effortSetting = (prompt: Tunable) =>
  defineSetting({
    ...tuning,
    key: `ai.purposes.${prompt.purpose}.effort`,
    type: enumOf(AI_EFFORTS),
    unit: 'choice',
    default: prompt.effort,
    scopes: ['default'],
    public: false,
    group: 'AI › Purposes',
    label: `${prompt.purpose}: effort`,
    help: 'How hard the model works on this purpose: more effort, better drafts, more tokens.',
  });

export const maxTokensSetting = (prompt: Tunable) =>
  defineSetting({
    ...tuning,
    key: `ai.purposes.${prompt.purpose}.max_tokens`,
    // A request waits for the whole answer (no streaming), so the ceiling stays where it returns
    // within the provider's timeout; below a thousand, thinking leaves no room for the draft.
    type: int({ min: 1_000, max: 16_000 }),
    unit: 'count',
    default: prompt.maxTokens,
    scopes: ['default'],
    public: false,
    group: 'AI › Purposes',
    label: `${prompt.purpose}: output ceiling (tokens)`,
    help: 'The most tokens one draft of this purpose may use, thinking included; a draft that needs more is not made.',
  });

/** Every registered prompt's effort and output ceiling as settings, defaults the prompt's own. */
export const promptSettings = (prompts: readonly Tunable[]): SettingDefinition[] =>
  prompts.flatMap((prompt) => [effortSetting(prompt), maxTokensSetting(prompt)]);

/** The gateway's settings that do not depend on the prompts. */
export const aiSettings = [AI_MODEL, AI_CALLS_RETENTION] as const;

/** A setting the register does not hold (a prompt registered only in a test): its default. */
function inForce<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof AppError && error.code === 'SETTING_INVALID') return fallback;
    throw error;
  }
}

/** What the gateway asks a purpose with, read at each call (`createAiGateway`'s `tuning`). */
export function tuningOf(settings: SettingsReader, prompt: Tunable): AiTuning {
  return {
    model: settings.at(AI_MODEL, undefined, `purpose:${prompt.purpose}`),
    effort: inForce(() => settings.at(effortSetting(prompt)), prompt.effort),
    maxTokens: inForce(() => settings.at(maxTokensSetting(prompt)), prompt.maxTokens),
  };
}

/** When the call log's rows were made before this, the sweep deletes them. */
export const callsKeptAfter = (now: Date, days: number): Date =>
  new Date(now.getTime() - days * DAY_MS);
