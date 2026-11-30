// The settings register's console and rule packs (docs/design/configuration.md). Wired by the
// composition root (app.ts, R3-41); moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { DEFAULT_EDITION, DEFAULT_PLATFORM_MODE } from '@platform/kernel';
import { createPackTables, taxCases, taxPackFamilies } from './modules/pricing';
import { FEATURE_CATALOGUE } from './registries';
import {
  assertCatalogue,
  createRulePacks,
  registerSettingsAdminRoutes,
  registerSettingsPackRoutes,
  registerPlatformRoutes,
  registerSettingsRoutes,
} from './modules/settings';
import type { Wiring } from './module-bag';

/** What settingsCore adds to the module bag. */
export interface SettingsCoreModules {
  rulePacks: ReturnType<typeof createRulePacks>;
}

export function settingsCore({ deps }: Wiring): SettingsCoreModules {
  // TP-00: the catalogue fits the registry, and no switch is left out of it; else no boot.
  assertCatalogue(FEATURE_CATALOGUE, deps.settings.definitions());
  // Yearly rule packs, their golden cases on Pricing's engines (configuration.md §10 S5).
  const rulePacks = createRulePacks({
    db: deps.db,
    clock: deps.clock,
    settings: deps.settings,
    cases: [taxCases],
    // Rule packs v2 (adaptability.md §4.5): the tax families and Pricing's rate tables.
    families: taxPackFamilies,
    tables: createPackTables({ clock: deps.clock }),
    logger: deps.logger,
  });
  return {
    rulePacks,
  };
}

export function settingsRoutes(app: ZodApp, { deps, m }: Wiring): void {
  // Settings: the console's routes, the apps' public keys, other services' reads
  // (docs/design/configuration.md §4).
  registerSettingsAdminRoutes(app, deps.settings);
  const mode = deps.platformMode ?? DEFAULT_PLATFORM_MODE;
  const edition = deps.platformEdition ?? DEFAULT_EDITION;
  registerSettingsRoutes(app, deps.settings, mode, FEATURE_CATALOGUE, edition);
  // The deployment mode, read-only for Ops, and the feature catalogue (platform-mode.md §4, §6).
  registerPlatformRoutes(app, deps.settings, mode, FEATURE_CATALOGUE, edition);
  registerSettingsPackRoutes(app, m.rulePacks);
}
