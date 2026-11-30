// Scheduling (docs/design/scheduling.md). Wired by the composition root (app.ts, R3-41); moved here
// from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { createSchedulingService, registerSchedulingRoutes } from './modules/scheduling';
import { videoOf } from './providers-wiring';
import type { Wiring } from './module-bag';

/** What schedulingCore adds to the module bag. */
export interface SchedulingCoreModules {
  scheduling: ReturnType<typeof createSchedulingService>;
}

export function schedulingCore({ deps }: Wiring): SchedulingCoreModules {
  const scheduling = createSchedulingService({
    db: deps.db,
    clock: deps.clock,
    video: videoOf(deps),
    settings: deps.settings,
  });
  return {
    scheduling,
  };
}

export function schedulingRoutes(app: ZodApp, { m }: Wiring): void {
  registerSchedulingRoutes(app, m.scheduling);
}
