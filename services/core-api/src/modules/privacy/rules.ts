// The data requests' rules (docs/design/data-rights.md §3, §7): timings, retries and what a part's
// failure may say. Pure: unit-tested.
import { AppError } from '@platform/kernel';
import type { DataRequestKind, DataRequestStatus } from './schema';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** I1: a step-up code counts for this long (Identity's own window, identity.md §4.6). */
export const STEP_UP_WINDOW_MS = 10 * MINUTE_MS;
/** §7: a part is tried this many times before the request needs a person (about a day). */
export const MAX_ATTEMPTS = 8;
/** §7: a request is leased this long while an instance works on it. */
export const LEASE_MS = 5 * MINUTE_MS;
/** I5: a blocked erasure is checked again after this. */
export const BLOCKED_RECHECK_MS = 24 * HOUR_MS;
/** §7: a bundle not stored within this long needs a person. */
export const BUNDLE_TIMEOUT_MS = 24 * HOUR_MS;
/** While the bundle is made, the job looks again after this. */
export const BUNDLE_POLL_MS = MINUTE_MS;
/** I3: a download link lasts this long. */
export const LINK_TTL_SECONDS = 300;
/** Requests a person sees on their page, newest first. */
export const MY_REQUESTS_LIMIT = 20;
/** The queue's page. */
export const QUEUE_LIMIT = 100;

/** The open states: one request of a kind at a time (I8). */
export const OPEN_STATUSES: readonly DataRequestStatus[] = [
  'cooling_off',
  'in_progress',
  'needs_person',
];

const BACKOFF_MS = [MINUTE_MS, 5 * MINUTE_MS, 15 * MINUTE_MS, HOUR_MS];

/** §7: after the `attempts`th failure, wait 1, 5, 15 and 60 minutes, then 4 hours each time. */
export function retryDelayMs(attempts: number): number {
  return BACKOFF_MS[attempts - 1] ?? 4 * HOUR_MS;
}

/**
 * What a failure may record (I7): an `AppError`'s code, or a generic one. A message could carry
 * whatever the failing part put in it, so it is never kept or logged.
 */
export function errorCode(error: unknown): string {
  if (error instanceof AppError) return error.code;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : 'PART_FAILED';
}

/** The first status a verified request takes (§3). */
export const firstStatus = (kind: DataRequestKind): DataRequestStatus =>
  kind === 'erasure' ? 'cooling_off' : 'in_progress';

/** Transitions a person or Ops may ask for, from where they may ask (§3). */
export const MAY = {
  cancel: (kind: DataRequestKind, status: DataRequestStatus) =>
    kind === 'erasure' && status === 'cooling_off',
  download: (kind: DataRequestKind, status: DataRequestStatus) =>
    kind === 'export' && status === 'ready',
  retry: (_kind: DataRequestKind, status: DataRequestStatus) => status === 'needs_person',
  reject: (_kind: DataRequestKind, status: DataRequestStatus) => status === 'needs_person',
} as const;

/** The bundle's file name for a part: `identity.json`, `core-api.commerce.json`. */
export const fileOf = (part: string): string => `${part}.json`;
