// Payments' limits on core-api's register (docs/design/configuration.md §10 S3): payment links'
// life, the reconciliation's grace, look-back, daily start and payout wait, and how long raw
// webhook bodies are kept. Unlike tax (settings.ts), a limit never stops Payments: the last value
// read stands while core-api cannot answer, else the shipped default below (C10).
import { createRemoteSettings, type Clock, type RemoteSettings } from '@platform/kernel';
import type { SettingsSource } from './settings';

export const LIMIT_DEFAULTS = {
  'payments.links.default_days': 7,
  'payments.links.max_days': 30,
  'finance.reconciliation.grace_days': 2,
  'finance.reconciliation.lookback_days': 30,
  'finance.reconciliation.run_after_minutes_ist': 6 * 60 + 30,
  'finance.reconciliation.payout_wait_hours': 24,
  'privacy.retention.webhook_payloads_days': 90,
} as const;
export type LimitKey = keyof typeof LIMIT_DEFAULTS;
export type Limits = Pick<RemoteSettings<LimitKey>, 'number' | 'confirmedNumber'>;

export function createLimits(deps: {
  source: SettingsSource;
  clock: Clock;
  onError?: (error: unknown) => void;
  onUnknown?: (keys: readonly LimitKey[]) => void;
}): RemoteSettings<LimitKey> {
  return createRemoteSettings<LimitKey>({
    defaults: LIMIT_DEFAULTS,
    clock: deps.clock,
    read: (keys) => deps.source(keys, deps.clock.now()),
    onError: deps.onError,
    onUnknown: deps.onUnknown,
  });
}

/** The shipped values alone: for a service built without core-api, as tests are. */
export const shippedLimits: Limits = {
  number: async (key: LimitKey) => LIMIT_DEFAULTS[key],
  confirmedNumber: async (key: LimitKey) => LIMIT_DEFAULTS[key],
};
