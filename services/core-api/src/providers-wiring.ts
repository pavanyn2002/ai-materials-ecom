// Providers from the console (docs/design/adaptability.md §8): each kind's instances over the
// environment's default, and the test connection. Wired by the composition root (app.ts, R3-41);
// moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { envSecrets, type ProviderSet } from '@platform/kernel/providers';
import type { LendingPartner } from './modules/financing';
import type { VerificationProvider } from './modules/network';
import { MATERIALS, PROJECTS } from './editions/load';
import { createProviderTests, registerProviderRoutes } from './modules/providers';
import { named, providerSet } from './provider-switches';
import { PROVIDER_ADAPTERS } from './registries';
import type { Wiring } from './module-bag';

export {
  gstOf,
  named,
  providerSet,
  switching,
  UNAVAILABLE_AI,
  UNAVAILABLE_TRANSCRIPTION,
  UNAVAILABLE_VIDEO,
  videoDown,
  videoOf,
} from './provider-switches';
import type { CoreApiDeps } from './app';

/**
 * Each kind's providers whose records keep the instance that started them (§8: pinned): the
 * shared base's here, each product's from its builder (`logistics`, `esign`), which declares them.
 */
export interface PinnedProviderSets {
  lender: ProviderSet<LendingPartner>;
  verification: ProviderSet<VerificationProvider>;
}

/** Each kind's providers whose records keep the instance that started them (§8: pinned). */
export function pinnedProviders(deps: CoreApiDeps): PinnedProviderSets {
  const goods = MATERIALS.builder?.pinnedProviders(deps);
  const work = PROJECTS.builder?.pinnedProviders(deps);
  return {
    ...goods,
    ...work,
    lender: providerSet(deps, 'lender', deps.lender, named),
    verification: providerSet(deps, 'verification', deps.verification, named),
  } as PinnedProviderSets;
}

/** What providersCore adds to the module bag. */
export interface ProvidersCoreModules {
  providerSets: PinnedProviderSets;
}

export function providersCore({ deps }: Wiring): ProvidersCoreModules {
  // Providers whose records keep the instance that started them (adaptability.md §8).
  const providerSets = pinnedProviders(deps);
  return {
    providerSets,
  };
}

export function providersRoutes(app: ZodApp, { deps }: Wiring): void {
  // Providers from the console: adapters, instances and the test connection (§8, R3-32).
  registerProviderRoutes(app, {
    adapters: PROVIDER_ADAPTERS,
    tests: createProviderTests({
      db: deps.db,
      clock: deps.clock,
      customise: deps.customise,
      adapters: PROVIDER_ADAPTERS,
      secrets: deps.providers?.secrets ?? envSecrets({}),
      env: deps.providers?.env ?? 'development',
      production: deps.providers?.production ?? false,
      remote: deps.providers?.remote,
    }),
    states: () => deps.providers?.instances?.states() ?? [],
    testsPerMinute: deps.providers?.testsPerMinute,
  });
}
