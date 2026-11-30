// Automations' public API (docs/design/adaptability.md §6.3, D-ADAPT-11): the `automation` and
// `webhook_endpoint` kinds (listed in app.ts's ITEM_KINDS), the engine the event consumer and the
// schedule job call, the outbound sender, Ops' tasks, the 7-day dry run and the routes. Other
// modules are reached through ports (ports.ts), wired in src/automation-ports.ts. The pure rules
// are exported for their tests.
import { createSealer } from '@platform/db-kit';
import type { Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db } from '@platform/outbox';
import type { CustomiseReader } from '../customise';
import type { SettingsReader } from '../settings';
import { createDryRun } from './dry-run';
import { createEngine } from './engine';
import { createOutbound } from './outbound';
import type { AutomationNotifier, AutomationPorts } from './ports';
import { createTasks } from './tasks';
import type { WebhookTransport } from './webhook-transport';

export * from './expression';
export * from './schedule';
export * from './kinds';
export * from './settings';
export type * from './ports';
export * from './drafting';
export { BUDGET_LOCK, leastOpen, roundRobin, runStatus, type Trigger } from './engine';
export {
  customNamesOf,
  DRY_RUN_DAYS,
  MAX_EXAMINED,
  MAX_LISTED,
  overBudget,
  slotsBetween,
  type DryAction,
  type DryRun,
  type DryRunItem,
  type DryRunViewer,
} from './dry-run';
export {
  PERMANENT_ERRORS,
  RETENTION_MS,
  SECRET_OVERLAP_MS,
  type TestSendOutcome,
} from './outbound';
export { registerAutomationRoutes } from './routes';
// The webhook sender (seller-api.md W1–W3), shared with the seller API's webhooks (editions.md §4.2).
export * from './webhook-signing';
export { attemptDelivery, type DeliveryAttempt, type DeliveryOutcome } from './webhook-delivery';
export {
  pinnedTransport,
  safeAddress,
  WebhookSendError,
  type WebhookRequest,
  type WebhookResponse,
  type WebhookTransport,
} from './webhook-transport';
export {
  automationDeliveries,
  automationRuns,
  automationWebhookSecrets,
  opsTasks,
  type ActionOutcome,
  type AutomationDelivery,
  type AutomationRun,
  type OpsTask,
} from './schema';

export interface AutomationDeps {
  db: Db;
  clock: Clock;
  reader: Pick<CustomiseReader, 'active' | 'at'>;
  settings: SettingsReader;
  ports: AutomationPorts;
  /** core-api's data key: endpoints' secrets are sealed under it. */
  dataKey: string;
  /** How webhooks leave: the seller API's pinned transport (tests give a fake). */
  transport: WebhookTransport;
  /** Comms' send; unset, notifications are retried and then dead-lettered. */
  notifier?: AutomationNotifier | undefined;
  insecureHosts?: readonly string[] | undefined;
  random?: (() => number) | undefined;
  logger?: Logger | false | undefined;
}

/** The module's services, wired once: the consumer, the jobs and the routes share them. */
export function createAutomations(deps: AutomationDeps) {
  const engine = createEngine(deps);
  const outbound = createOutbound({ ...deps, sealer: createSealer(deps.dataKey) });
  const tasks = createTasks(deps);
  const dryRun = createDryRun(deps);
  return {
    engine,
    outbound,
    tasks,
    /** The 7-day dry run of a rule's body, read only (R3-29). */
    dryRun,
    /** First in the consumer's transaction: the budget lock, when the event starts a rule. */
    lockFor: engine.lockFor,
    /** In the consumer's transaction (adaptability.md §6.3). */
    handleEvent: engine.handleEvent,
    /** Scheduled rules' slots, once each. */
    runSchedules: () => engine.runSchedules(),
    /** The sender of webhooks and notifications. */
    sendDue: () => outbound.sendDue(),
    /** The 30-day retention of the run log and finished calls. */
    sweep: () => outbound.sweep(),
  };
}

export type Automations = ReturnType<typeof createAutomations>;
