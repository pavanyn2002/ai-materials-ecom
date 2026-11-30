// `{{settings.<key>}}` in message templates (docs/design/configuration.md §10 S3): a published
// number, such as the grievance deadline, is a setting's value, not a copy in its text. A sender
// that enforces the value pins it in the variables (`settings`), so the message states exactly what
// applies and goes even while core-api cannot answer: the grievance window a ticket is stamped
// with, the reopen window at its resolution, an invitation's life (R2-74 review). Otherwise the
// register's public value when the message goes, kept for a minute as the apps keep it; a message
// naming a value neither pinned nor read yet is retried (a direct send refused), never sent with a
// blank. There is no shipped-default fallback: a default may state a window no longer enforced.
import type { MessageContent } from '@platform/contracts';
import { AppError, type Clock } from '@platform/kernel';
import { settingKeysIn, settingsVariable, SETTINGS_VARIABLE } from '@platform/templating';

/** §4: the public values are read again after a minute. */
export const PUBLIC_SETTINGS_TTL_MS = 60_000;

/** Reads every public value; core-api's `GET /v1/settings/public` in production. */
export type PublicSettingsSource = () => Promise<Record<string, unknown>>;

/** The public values last read; none before the first read. */
export type PublicSettings = () => Record<string, unknown>;

export function createPublicSettingsCache(deps: {
  source: PublicSettingsSource;
  clock: Clock;
  ttlMs?: number;
  onError?: (error: unknown) => void;
}) {
  const ttl = deps.ttlMs ?? PUBLIC_SETTINGS_TTL_MS;
  let current: Record<string, unknown> = {};
  let readAt = Number.NEGATIVE_INFINITY;
  let pending: Promise<void> | null = null;

  /** Reads the values again; a failure keeps the last ones. */
  async function refresh(): Promise<void> {
    try {
      current = await deps.source();
    } catch (error) {
      deps.onError?.(error);
    }
    // Tried again after a while, not on every send.
    readAt = deps.clock.now().getTime();
  }

  /** The values now; starts a refresh in the background once they are old. */
  const values: PublicSettings = () => {
    if (!pending && deps.clock.now().getTime() - readAt >= ttl) {
      pending = refresh().finally(() => {
        pending = null;
      });
    }
    return current;
  };

  return { refresh, values };
}

/** Every text a message template's channels hold. */
function textsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(textsOf);
  return [];
}

/** The settings a message names, each once. */
export function messageSettingKeys(content: MessageContent): string[] {
  return [
    ...new Set(
      textsOf(content.channels).flatMap((text) => (text.includes('{{') ? settingKeysIn(text) : [])),
    ),
  ];
}

export type Filled =
  { ok: true; variables: Record<string, unknown> } | { ok: false; missing: string[] };

/** A setting's value pinned by its sender, as `variables.settings` nests it; none when absent. */
export const pinned = (key: string, value: number | undefined): Record<string, unknown> =>
  value === undefined ? {} : { [SETTINGS_VARIABLE]: settingsVariable({ [key]: value }) };

/** The value the sender pinned for `key` (`settings.a.b.c`), if it pinned one. */
function pinnedValue(
  variables: Record<string, unknown>,
  key: string,
): { found: false } | { found: true; value: unknown } {
  let node: unknown = variables[SETTINGS_VARIABLE];
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object' || !Object.hasOwn(node, part)) {
      return { found: false };
    }
    node = (node as Record<string, unknown>)[part];
  }
  return { found: true, value: node };
}

/** The variables with the settings the message names; unchanged when it names none. */
export function fillSettings(
  content: MessageContent,
  variables: Record<string, unknown>,
  settings: PublicSettings | undefined,
): Filled {
  const keys = messageSettingKeys(content);
  if (keys.length === 0) return { ok: true, variables };
  const named = new Map<string, unknown>();
  for (const key of keys) {
    const pin = pinnedValue(variables, key);
    if (pin.found) named.set(key, pin.value);
  }
  const values = named.size < keys.length ? (settings?.() ?? {}) : {};
  for (const key of keys) {
    if (!named.has(key) && Object.hasOwn(values, key)) named.set(key, values[key]);
  }
  const missing = keys.filter((key) => !named.has(key));
  if (missing.length > 0) return { ok: false, missing };
  return {
    ok: true,
    variables: { ...variables, [SETTINGS_VARIABLE]: settingsVariable(Object.fromEntries(named)) },
  };
}

/** A direct send cannot wait for a retry: it is refused, and the caller tries again. */
export const settingsUnavailable = (missing: string[]) =>
  new AppError('SETTINGS_UNAVAILABLE', 503, 'The message needs settings not read yet; try again.', {
    missing,
  });
