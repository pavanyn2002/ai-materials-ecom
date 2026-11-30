// Communications' settings on core-api's register (docs/design/configuration.md §6, §10 S3): staff
// alert lists, the phone channels' order, how long message variables and inbox messages are kept
// and how many days the notification centre lists. Read through `GET /internal/settings/values`,
// kept 30 seconds; when core-api cannot answer, the last value read stands, else the shipped
// default below (C10, §7).
import {
  createRemoteSettings,
  withinRetention,
  type Clock,
  type RemoteSettings,
} from '@platform/kernel';
import type { ChannelKind } from './db/schema';

export const COMMS_SETTING_DEFAULTS = {
  // Empty: the deployment's own list (`*_ALERT_EMAILS`) still applies.
  'comms.lists.finance': [] as string[],
  'comms.lists.support': [] as string[],
  'comms.lists.presales': [] as string[],
  'comms.phone.channel_order': ['sms', 'whatsapp'] as ChannelKind[],
  // The notification centre's window (TP-17's INBOX_DAYS; TF-10).
  'comms.inbox.shown_days': 180,
  // TC-05 (messaging-consent.md §4): consent on SMS and WhatsApp, the lawyer's to confirm.
  'comms.consent.notice_version': 'channels-2026-11',
  'comms.consent.phone_own_opt_in': false,
  'comms.consent.stop_words': ['STOP', 'UNSUBSCRIBE'] as string[],
  'comms.consent.start_words': ['START'] as string[],
  'privacy.retention.message_payloads_days': 90,
  'privacy.retention.inbox_days': 366,
};
export type CommsSettingKey = keyof typeof COMMS_SETTING_DEFAULTS;
export type CommsSettings = Pick<
  RemoteSettings<CommsSettingKey>,
  'number' | 'list' | 'confirmedNumber'
> &
  /** The register's (the shipped values and tests' fakes go without: their defaults stand). */
  Partial<Pick<RemoteSettings<CommsSettingKey>, 'boolean' | 'text'>>;

export function createCommsSettings(deps: {
  read: (keys: readonly CommsSettingKey[]) => Promise<readonly { key: string; value: unknown }[]>;
  clock: Clock;
  onError?: (error: unknown) => void;
  onUnknown?: (keys: readonly CommsSettingKey[]) => void;
}): RemoteSettings<CommsSettingKey> {
  return createRemoteSettings<CommsSettingKey>({
    defaults: COMMS_SETTING_DEFAULTS,
    clock: deps.clock,
    read: deps.read,
    onError: deps.onError,
    onUnknown: deps.onUnknown,
  });
}

/** The shipped values alone: for Communications built without core-api, as tests are. */
export const shippedCommsSettings: CommsSettings = {
  number: async (key) => COMMS_SETTING_DEFAULTS[key] as number,
  list: async <T>(key: CommsSettingKey) => COMMS_SETTING_DEFAULTS[key] as T[],
  confirmedNumber: async (key) => COMMS_SETTING_DEFAULTS[key] as number,
};

/**
 * A retention for a purge: confirmed by core-api now and kept within the registry's bounds, or
 * null, and the purge waits (erasing cannot be undone).
 */
export async function confirmedRetention(
  settings: CommsSettings,
  key: 'privacy.retention.message_payloads_days' | 'privacy.retention.inbox_days',
): Promise<number | null> {
  const days = await settings.confirmedNumber(key);
  return days === null ? null : withinRetention(key, days);
}

/** A staff list: the register's addresses, or the deployment's own while the register has none. */
export async function staffLists(
  settings: CommsSettings,
  env: Readonly<Record<string, string[]>>,
): Promise<Record<string, string[]>> {
  const names = ['finance', 'support', 'presales'] as const;
  const lists: Record<string, string[]> = { ...env };
  for (const name of names) {
    const register = await settings.list<string>(`comms.lists.${name}`);
    if (register.length > 0) lists[name] = register;
  }
  return lists;
}
