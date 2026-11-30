// Comms' provider instances (docs/design/adaptability.md §8, R3-33): the `provider_instance` items
// of Comms' kinds (email, sms, whatsapp, push) in force at core-api, read every 30 seconds (the
// last good answer kept while core-api cannot be read), each built with its secrets read by name.
// With none in force each channel is the environment's, as before.
import type { Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import {
  createProviderInstances,
  PROVIDER_KINDS,
  ProviderInstanceBody,
  type AdapterRegistry,
  type DeployEnv,
  type InstanceItem,
  type SecretsPort,
} from '@platform/kernel/providers';
import type { ChannelKind } from './db/schema';
import {
  namedSet,
  SENDER_KINDS,
  senderName,
  senderSource,
  type Sender,
  type SenderSource,
} from './senders';

/** How often core-api's items are read again (as remote settings, C9). */
export const PROVIDERS_REFRESH_MS = 30_000;

/** An item as core-api's `GET /internal/customise/items` answers it. */
export interface RemoteItem {
  kind: string;
  key: string;
  itemId: string;
  revision: number;
  body: unknown;
}

/** The kinds whose instances Comms builds. */
export const commsKinds = (): string[] =>
  Object.entries(PROVIDER_KINDS).flatMap(([kind, service]) => (service === 'comms' ? [kind] : []));

/** The items of Comms' kinds whose bodies this release reads; the rest are named in the log. */
export function instanceItems(
  items: readonly RemoteItem[],
  onSkip?: (key: string) => void,
): InstanceItem[] {
  const ours = new Set(commsKinds());
  return items.flatMap((item) => {
    if (item.kind !== 'provider_instance') return [];
    const body = ProviderInstanceBody.safeParse(item.body);
    if (!body.success) {
      onSkip?.(item.key);
      return [];
    }
    if (!ours.has(body.data.kind)) return [];
    return [{ key: item.key, itemId: item.itemId, revision: item.revision, body: body.data }];
  });
}

export function createCommsProviders(deps: {
  adapters: AdapterRegistry;
  /** core-api's `provider_instance` items in force; throws when core-api cannot be read. */
  read: () => Promise<readonly RemoteItem[]>;
  secrets: SecretsPort;
  clock: Clock;
  env: DeployEnv;
  production: boolean;
  logger?: Logger | false | undefined;
  intervalMs?: number | undefined;
}) {
  const instances = createProviderInstances({
    adapters: deps.adapters,
    secrets: deps.secrets,
    clock: deps.clock,
    production: deps.production,
    env: deps.env,
    // The key and the reason only: never a setting or a secret.
    onProblem: (key, problem) => {
      if (deps.logger) deps.logger.warn({ key, problem }, 'provider instance not ready');
    },
  });
  let timer: ReturnType<typeof setInterval> | undefined;

  async function sync(): Promise<void> {
    let items: readonly RemoteItem[];
    try {
      items = await deps.read();
    } catch (err) {
      // The instances built from the last good answer stay.
      if (deps.logger) deps.logger.warn({ err }, 'provider instances unreadable at core-api');
      return;
    }
    const usable = instanceItems(items, (key) => {
      if (deps.logger) deps.logger.warn({ key }, 'provider instance body not understood');
    });
    try {
      await instances.sync(usable);
    } catch (err) {
      if (deps.logger) deps.logger.error({ err }, 'provider instances sync failed');
    }
  }

  return {
    /** Builds the instances in force, then keeps them current. */
    async start(): Promise<void> {
      await sync();
      timer ??= setInterval(() => void sync(), deps.intervalMs ?? PROVIDERS_REFRESH_MS);
      timer.unref?.();
    },
    stop(): void {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
    sync,
    /**
     * The senders over the environment's (the default instance of each channel): new messages
     * to the instance taking new work, each instance's sender under its own name.
     */
    senders(fallbacks: Partial<Record<ChannelKind, Sender>>): SenderSource {
      const sets = Object.fromEntries(
        SENDER_KINDS.map((kind) => [
          kind,
          namedSet(instances.set<Sender>(kind, fallbacks[kind], senderName)),
        ]),
      );
      return senderSource(sets, () => instances.states().map((s) => s.key));
    },
    states: () => instances.states(),
  };
}

export type CommsProviders = ReturnType<typeof createCommsProviders>;
