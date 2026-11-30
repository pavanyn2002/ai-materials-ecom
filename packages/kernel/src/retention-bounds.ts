// Retention bounds (docs/design/configuration.md §10 S3): the fewest and most days each retention
// setting may hold. core-api's registry types the keys with them, and each service's purge keeps
// what it read within them, so a purge never erases sooner than the law's floor (DPDP Rules
// r.8(3): a year for access logs and inbox messages) nor later than the console allows.
export const RETENTION_BOUNDS = {
  'privacy.retention.webhook_payloads_days': { min: 30, max: 365 },
  'privacy.retention.message_payloads_days': { min: 30, max: 365 },
  'privacy.retention.inbox_days': { min: 366, max: 3650 },
  'privacy.retention.access_logs_days': { min: 366, max: 3650 },
} as const;

export type RetentionKey = keyof typeof RETENTION_BOUNDS;

/** Days within the key's bounds, whatever was read. */
export function withinRetention(key: RetentionKey, days: number): number {
  const { min, max } = RETENTION_BOUNDS[key];
  return Math.min(max, Math.max(min, days));
}
