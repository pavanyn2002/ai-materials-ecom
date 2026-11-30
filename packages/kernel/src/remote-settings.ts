// Settings another service reads from core-api's register (docs/design/configuration.md §6, §7):
// limits, windows, lists and retention that are not tax. A read answers at once with the values
// held and, when they are older than the TTL, asks core-api again in the background, so no request
// waits on core-api; until a read succeeds the shipped defaults stand. A destructive job (a purge)
// asks with `confirmedNumber` instead, which uses a fresh read and answers null without one: it must
// never act on a default that may be shorter than the value core-api holds.

/** A key's next scheduled value and when it starts, as core-api's values route gives it. */
export interface RemoteNext {
  validFrom: string;
  value: unknown;
}

/** A key and its value, as `GET /internal/settings/values` answers. */
export interface RemoteValue {
  key: string;
  value: unknown;
  /** The value scheduled next for this key, when one is. */
  next?: RemoteNext | null | undefined;
}

export interface RemoteSettingsOptions<K extends string> {
  /**
   * Reads these keys' values now; core-api's internal route in production, a fixture in tests. A
   * key missing from the answer is one core-api does not know (a version apart): its default
   * stands, and a purge never acts on it.
   */
  read: (keys: readonly K[]) => Promise<readonly RemoteValue[]>;
  /** Each key's shipped default, the constant it replaced (C10): in force until a read succeeds. */
  defaults: Readonly<Record<K, unknown>>;
  clock?: { now(): Date } | undefined;
  /** How long a value read is kept: other services see a change within 30 seconds (C9). */
  ttlMs?: number | undefined;
  /** Told when a read fails; the values already held stay. */
  onError?: ((error: unknown) => void) | undefined;
  /** Told when the keys core-api did not answer change (empty again once it knows them all). */
  onUnknown?: ((keys: readonly K[]) => void) | undefined;
}

export const REMOTE_SETTINGS_TTL_MS = 30_000;
/** After a failed read, the next is tried this much later rather than on every call. */
export const REMOTE_SETTINGS_RETRY_MS = 5_000;

export function createRemoteSettings<K extends string>(options: RemoteSettingsOptions<K>) {
  const keys = Object.keys(options.defaults) as K[];
  const ttl = options.ttlMs ?? REMOTE_SETTINGS_TTL_MS;
  const retry = Math.min(ttl, REMOTE_SETTINGS_RETRY_MS);
  const now = () => (options.clock ? options.clock.now().getTime() : Date.now());
  let values: Record<K, unknown> = { ...options.defaults };
  let nexts: Partial<Record<K, { at: number; value: unknown }>> = {};
  /** The keys the last successful read answered. */
  let answered = new Set<K>();
  let unknown = '';
  /** When a read was last tried (success or not), and when one last succeeded. */
  let triedAt = Number.NEGATIVE_INFINITY;
  let readAt = Number.NEGATIVE_INFINITY;
  let reading: Promise<void> | null = null;

  async function refresh(): Promise<void> {
    triedAt = now();
    try {
      const answer = await options.read(keys);
      const next = { ...values };
      const scheduled: typeof nexts = {};
      const seen = new Set<K>();
      for (const { key, value, next: later } of answer) {
        if (!keys.includes(key as K)) continue;
        seen.add(key as K);
        if (value !== undefined && value !== null) next[key as K] = value;
        const at = later ? Date.parse(later.validFrom) : Number.NaN;
        if (later && Number.isFinite(at)) scheduled[key as K] = { at, value: later.value };
      }
      values = next;
      nexts = scheduled;
      answered = seen;
      readAt = now();
      const missing = keys.filter((k) => !seen.has(k));
      if (missing.join(',') !== unknown) {
        unknown = missing.join(',');
        options.onUnknown?.(missing);
      }
    } catch (error) {
      options.onError?.(error);
    }
  }

  const start = () =>
    (reading ??= refresh().finally(() => {
      reading = null;
    }));

  const stale = () => now() - readAt >= ttl;
  /** No read failed just now: one may be tried. */
  const mayTry = () => now() - triedAt >= retry;

  /** The values held; a read in the background when they are stale (and none failed just now). */
  function held(): Record<K, unknown> {
    if (stale() && mayTry()) void start();
    return values;
  }

  const typed = <T>(key: K, value: unknown, is: (v: unknown) => v is T): T =>
    is(value) ? value : (options.defaults[key] as T);
  const isWhole = (v: unknown): v is number => Number.isInteger(v);
  const isText = (v: unknown): v is string => typeof v === 'string';

  return {
    /** A whole number: the value held, or the default when the register holds no number. */
    async number(key: K): Promise<number> {
      return typed(key, held()[key], isWhole);
    },
    async boolean(key: K): Promise<boolean> {
      return typed(key, held()[key], (v): v is boolean => typeof v === 'boolean');
    },
    async list<T = string>(key: K): Promise<T[]> {
      return typed(key, held()[key], (v): v is T[] => Array.isArray(v));
    },
    async text(key: K): Promise<string> {
      return typed(key, held()[key], isText);
    },
    /**
     * The text in force at `at` (a consent's instant): the value scheduled next once `at` reaches
     * its start, so a dated change applies from its moment, not up to a TTL later.
     */
    async textAt(key: K, at: Date): Promise<string> {
      const current = held()[key];
      const later = nexts[key];
      return typed(key, later && at.getTime() >= later.at ? later.value : current, isText);
    },
    /**
     * The list in force at `at`, as `textAt`: the one scheduled next once `at` reaches its start
     * (a dated list, such as the GST states, applies from its moment).
     */
    async listAt<T = unknown>(key: K, at: Date): Promise<T[]> {
      const current = held()[key];
      const later = nexts[key];
      return typed(key, later && at.getTime() >= later.at ? later.value : current, (v): v is T[] =>
        Array.isArray(v),
      );
    },
    /**
     * For a destructive job: the value from a read within the TTL, or null when core-api could not
     * confirm it (it did not answer, or does not know the key). A stale value is read again first,
     * unless a read failed just now: a stalled core-api is then not waited on again at every call.
     */
    async confirmedNumber(key: K): Promise<number | null> {
      if (stale()) {
        if (reading) await reading;
        else if (mayTry()) await start();
      }
      if (stale() || !answered.has(key)) return null;
      return typed(key, values[key], isWhole);
    },
    /**
     * Reads once before the service takes traffic, waiting at most `timeoutMs`; true when a read
     * has succeeded. A read that is not back by then lands in the background.
     */
    async ready(timeoutMs: number): Promise<boolean> {
      if (!Number.isFinite(readAt)) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        });
        await Promise.race([start(), timeout]);
        clearTimeout(timer);
      }
      return Number.isFinite(readAt);
    },
    /** Drops what is held (`config.setting.activated.v1`), so the next read asks again. */
    invalidate(): void {
      readAt = Number.NEGATIVE_INFINITY;
      triedAt = Number.NEGATIVE_INFINITY;
    },
  };
}

export type RemoteSettings<K extends string> = ReturnType<typeof createRemoteSettings<K>>;
