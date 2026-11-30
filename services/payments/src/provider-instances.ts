// Payments' provider instances (docs/design/adaptability.md §8, D-ADAPT-14): the
// `provider_instance` items of Payments' kinds in force at core-api, read every 30 seconds (the
// last good answer kept while core-api cannot be read), each built with its secrets read by name.
// E-invoicing's (R3-32), the payments aggregator's and the escrow bank's (R3-33). With none in
// force each kind is the environment's adapter, as before.
import type { Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import {
  createAdapterRegistry,
  createProviderInstances,
  PROVIDER_KINDS,
  ProviderInstanceBody,
  staticProviderSet,
  type DeployEnv,
  type InstanceItem,
  type InstanceState,
  type ProviderSet,
  type SecretsPort,
  type Selected,
  type SetOptions,
} from '@platform/kernel/providers';
import { EINVOICE_ADAPTERS } from './einvoice/adapters';
import { PAYMENT_ADAPTERS } from './providers/adapters';

/** Every adapter Payments ships for its kinds. */
export const PAYMENTS_ADAPTERS = createAdapterRegistry([...PAYMENT_ADAPTERS, ...EINVOICE_ADAPTERS]);

/** How often core-api's items are read again (as remote settings, C9). */
export const PROVIDERS_REFRESH_MS = 30_000;

/**
 * Until the first read succeeds, how soon it is tried again: Payments starting before core-api
 * answers would otherwise take no new money for a whole refresh interval.
 */
export const PROVIDERS_FIRST_RETRY_MS = 2_000;

/** An item as core-api's `GET /internal/customise/items` answers it. */
export interface RemoteItem {
  kind: string;
  key: string;
  itemId: string;
  revision: number;
  body: unknown;
}

/** The kinds whose instances Payments builds. */
export const paymentsKinds = (): string[] =>
  Object.entries(PROVIDER_KINDS).flatMap(([kind, service]) =>
    service === 'payments' ? [kind] : [],
  );

/** The items of Payments' kinds whose bodies this release reads; the rest are named in the log. */
export function instanceItems(
  items: readonly RemoteItem[],
  onSkip?: (key: string) => void,
): InstanceItem[] {
  const ours = new Set(paymentsKinds());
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

export function createPaymentsProviders(deps: {
  /** core-api's `provider_instance` items in force; throws when core-api cannot be read. */
  read: () => Promise<readonly RemoteItem[]>;
  secrets: SecretsPort;
  clock: Clock;
  env: DeployEnv;
  production: boolean;
  logger?: Logger | false | undefined;
  intervalMs?: number | undefined;
  /** Until the first read succeeds, the wait between tries (PROVIDERS_FIRST_RETRY_MS). */
  firstRetryMs?: number | undefined;
}) {
  const instances = createProviderInstances({
    adapters: PAYMENTS_ADAPTERS,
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
  let firstTry: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  /**
   * Whether core-api's items have been read once. Until then nothing takes new work: an instance
   * active there would otherwise be bypassed for the environment's adapter (fail closed, §8).
   */
  let loaded = false;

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
      loaded = true;
    } catch (err) {
      if (deps.logger) deps.logger.error({ err }, 'provider instances sync failed');
    }
  }

  /** Tries again soon while nothing has been read, so a late core-api delays new work briefly. */
  function retryUntilLoaded(): void {
    if (loaded || stopped) return;
    firstTry = setTimeout(() => {
      firstTry = undefined;
      void sync().then(retryUntilLoaded);
    }, deps.firstRetryMs ?? PROVIDERS_FIRST_RETRY_MS);
    firstTry.unref?.();
  }

  return {
    /** Builds the instances in force, then keeps them current. */
    async start(): Promise<void> {
      stopped = false;
      await sync();
      retryUntilLoaded();
      timer ??= setInterval(() => void sync(), deps.intervalMs ?? PROVIDERS_REFRESH_MS);
      timer.unref?.();
    },
    stop(): void {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = undefined;
      if (firstTry) clearTimeout(firstTry);
      firstTry = undefined;
    },
    sync,
    set<P>(
      kind: string,
      fallback?: P,
      nameOf?: (provider: P) => string,
      options?: SetOptions,
    ): ProviderSet<P> {
      const inner = instances.set(kind, fallback, nameOf, options);
      // No new work through an instance until core-api's instances are read once (R3-32 review).
      return { ...inner, current: (hint) => (loaded ? inner.current(hint) : null) };
    },
    states: (): InstanceState[] => instances.states(),
  };
}

export type PaymentsProviders = ReturnType<typeof createPaymentsProviders>;

/** One kind's providers as Payments' modules call them (§8, R3-33). */
export interface KindProviders<P> extends ProviderSet<P> {
  /** The environment's provider (the implicit default instance), when one is configured. */
  readonly fallback: P | undefined;
  /**
   * Every provider of the kind that can be called now, each with its instance: the default first
   * (when configured), then each instance in force and ready, in key order. For the work that runs
   * per provider: reconciliation, statements, a payee's linked accounts.
   */
  inForce(): Selected<P>[];
}

/**
 * A kind's providers over the instances in force (none given: the environment's provider alone, as
 * before R3-32). `options.eligible` holds back active instances that may not take new work yet.
 */
export function kindProviders<P>(
  kind: string,
  fallback: P | undefined,
  nameOf: (provider: P) => string,
  instances?: Pick<PaymentsProviders, 'set' | 'states'> | undefined,
  options?: SetOptions,
): KindProviders<P> {
  const set = instances
    ? instances.set(kind, fallback, nameOf, options)
    : staticProviderSet(kind, fallback, nameOf);
  return {
    kind,
    fallback,
    current: (hint) => set.current(hint),
    of: (instance) => set.of(instance),
    webhook: (name) => set.webhook(name),
    inForce() {
      const listed = (instances?.states() ?? [])
        .filter((s) => s.kind === kind && s.ready)
        .sort((a, b) => (a.key < b.key ? -1 : 1))
        .flatMap((s) => {
          const provider = set.of(s.key);
          return provider ? [{ instance: s.key, provider }] : [];
        });
      const fallbackOne = fallback === undefined ? [] : [{ instance: null, provider: fallback }];
      return [...fallbackOne, ...listed];
    },
  };
}
