// The AI gateway (docs/design/ai-gateway.md). Wired by the composition root (app.ts, R3-41); moved
// here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { createAi, registerAiRoutes } from './modules/ai';
import { switching, UNAVAILABLE_AI } from './providers-wiring';
import { AI_PROMPTS } from './registries';
import type { Wiring } from './module-bag';

/** What aiCore adds to the module bag. */
export interface AiCoreModules {
  ai: ReturnType<typeof createAi>;
}

export function aiCore({ deps }: Wiring): AiCoreModules {
  // The AI gateway every feature drafts through (docs/design/ai-gateway.md).
  const ai = createAi({
    db: deps.db,
    clock: deps.clock,
    // AI that is off here stays off; where it is on, each draft goes to the instance taking it.
    provider: deps.ai ? switching(deps, 'ai', deps.ai.provider, UNAVAILABLE_AI) : null,
    prompts: [...AI_PROMPTS, ...(deps.ai?.extraPrompts ?? [])],
    settings: deps.settings,
    // The caller gets no draft or keeps it; the service log says why (ai-gateway.md §7).
    onError: (err, purpose, stage) => {
      if (deps.logger) deps.logger.warn({ err, purpose, stage }, 'AI gateway error');
    },
  });
  return {
    ai,
  };
}

export function aiRoutes(app: ZodApp, { m }: Wiring): void {
  // Ops' AI settings (docs/design/ai-gateway.md §4).
  registerAiRoutes(app, m.ai);
}
