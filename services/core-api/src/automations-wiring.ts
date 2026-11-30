// Automations (docs/design/adaptability.md §6.3). Wired by the composition root (app.ts, R3-41);
// moved here from app.ts unchanged.
import type { ZodApp } from '@platform/http';
import { automationPorts } from './automation-ports';
import {
  createAutomations,
  pinnedTransport,
  registerAutomationRoutes,
} from './modules/automations';
import { CUSTOM_FIELD, customFieldsFor } from './registries';
import type { Wiring } from './module-bag';

/** What automationsCore adds to the module bag. */
export interface AutomationsCoreModules {
  automations: ReturnType<typeof createAutomations>;
}

export function automationsCore({ deps, m }: Wiring): AutomationsCoreModules {
  // Automations (docs/design/adaptability.md §6.3): CRM's and Support's moves, custom fields'
  // write, and webhooks through the seller API's delivery engine.
  const automations = createAutomations({
    db: deps.db,
    clock: deps.clock,
    reader: deps.customise,
    settings: deps.settings,
    ports: automationPorts({
      crm: m.crm,
      support: m.support,
      customFields: customFieldsFor(deps),
      reader: deps.customise,
      fieldKind: CUSTOM_FIELD,
    }),
    dataKey: deps.crm.dataKey,
    transport: deps.webhooks?.transport ?? pinnedTransport(),
    notifier: deps.automations?.notifier,
    insecureHosts: deps.webhooks?.insecureHosts,
    random: deps.webhooks?.random,
    logger: deps.logger,
  });
  return {
    automations,
  };
}

export function automationsRoutes(app: ZodApp, { m }: Wiring): void {
  // Automations: the run log, calls, endpoint secrets and Ops' tasks (adaptability.md §6.3).
  registerAutomationRoutes(app, m.automations);
}
