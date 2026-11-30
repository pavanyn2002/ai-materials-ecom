// Identity's settings on core-api's register (docs/design/configuration.md §6, §10 S3): an
// invitation's life, how long codes, sessions and access logs are kept, and the privacy notice's
// version recorded with consents, and the GST states an address may name (`tax.gst.states`,
// adaptability.md §4.1: a new territory is accepted from its date). Sign-in never waits on core-api: server.ts reads once before
// taking traffic (a few seconds at most), then the values held answer at once and are read again in
// the background; before the first read succeeds the shipped defaults below apply (C10). A consent
// records the notice version in force at its own instant, a scheduled one included.
import { GST_STATES } from '@platform/contracts/gst-states';
import { POLICIES } from '@platform/contracts/policies';
import { createRemoteSettings, type Clock, type RemoteSettings } from '@platform/kernel';

export const IDENTITY_SETTING_DEFAULTS = {
  'identity.invites.ttl_days': 7,
  'privacy.retention.access_logs_days': 366,
  'policy.privacy.version': POLICIES.privacy.version,
  // The shipped snapshot until a read succeeds, and whenever core-api answers no usable list.
  'tax.gst.states': GST_STATES,
};
export type IdentitySettingKey = keyof typeof IDENTITY_SETTING_DEFAULTS;
export type IdentitySettings = Pick<
  RemoteSettings<IdentitySettingKey>,
  'number' | 'textAt' | 'confirmedNumber' | 'listAt'
>;

export function createIdentitySettings(deps: {
  read: (keys: readonly IdentitySettingKey[]) => Promise<
    readonly {
      key: string;
      value: unknown;
      next?: { validFrom: string; value: unknown } | undefined;
    }[]
  >;
  clock: Clock;
  onError?: (error: unknown) => void;
  onUnknown?: (keys: readonly IdentitySettingKey[]) => void;
}): RemoteSettings<IdentitySettingKey> {
  return createRemoteSettings<IdentitySettingKey>({
    defaults: IDENTITY_SETTING_DEFAULTS,
    clock: deps.clock,
    read: deps.read,
    onError: deps.onError,
    onUnknown: deps.onUnknown,
  });
}

/** The shipped values alone: tests, and tools built without core-api. */
export const shippedIdentitySettings: IdentitySettings = {
  number: async (key) => IDENTITY_SETTING_DEFAULTS[key] as number,
  textAt: async (key) => IDENTITY_SETTING_DEFAULTS[key] as string,
  confirmedNumber: async (key) => IDENTITY_SETTING_DEFAULTS[key] as number,
  listAt: async <T>(key: IdentitySettingKey) => [
    ...(IDENTITY_SETTING_DEFAULTS[key] as unknown as readonly T[]),
  ],
};

/**
 * Identity without core-api (`CORE_API_URL` unset): the shipped values, and no retention a purge
 * may act on, as Payments refuses without it (§7). Erasing on a default could cut a longer
 * retention the register holds.
 */
export const unconfirmedIdentitySettings: IdentitySettings = {
  ...shippedIdentitySettings,
  confirmedNumber: async () => null,
};
