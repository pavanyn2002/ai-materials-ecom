// Languages at runtime (docs/design/adaptability.md §9). Wired by the composition root (app.ts,
// R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { createLanguages, registerLanguageRoutes } from './modules/languages';
import type { Wiring } from './module-bag';

/** What languagesCore adds to the module bag. */
export interface LanguagesCoreModules {
  languages: ReturnType<typeof createLanguages>;
}

export function languagesCore({ deps, m }: Wiring): LanguagesCoreModules {
  // Languages at runtime: the list in force and translation packs (adaptability.md §9).
  const languages = createLanguages({
    settings: deps.settings,
    customise: deps.customise,
    templates: m.templateService,
  });
  return {
    languages,
  };
}

export function languagesRoutes(app: ZodApp, { m }: Wiring): void {
  // Languages at runtime: the apps' list and packs, the console's import and coverage
  // (docs/design/adaptability.md §9).
  registerLanguageRoutes(app, m.languages);
}
