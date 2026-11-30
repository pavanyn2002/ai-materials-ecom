// The personal-data breach register (docs/design/dpdp-loose-ends.md). Wired by the composition
// root (app.ts); it reads no other module.
import type { ZodApp } from '@platform/http';
import { createBreaches, registerBreachRoutes } from './modules/breaches';
import type { Wiring } from './module-bag';

/** What breachesCore adds to the module bag. */
export interface BreachesCoreModules {
  breaches: ReturnType<typeof createBreaches>;
}

export function breachesCore({ deps }: Wiring): BreachesCoreModules {
  return {
    breaches: createBreaches({
      db: deps.db,
      clock: deps.clock,
      settings: deps.settings,
      onOverdue: deps.onBreachOverdue,
    }),
  };
}

export function breachesRoutes(app: ZodApp, { deps, m }: Wiring): void {
  // The breach register (dpdp-loose-ends.md §4).
  registerBreachRoutes(app, m.breaches, () => deps.clock.now());
}
