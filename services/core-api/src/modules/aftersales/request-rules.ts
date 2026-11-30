// Service request rules (docs/design/warranties.md §3, §5, W3–W5): the route a request takes, its
// SLA deadlines, the SERVICE_REQUEST machine and the auto-confirm. Pure, so tested without a
// database.
import { stateMachine } from '@platform/kernel';
import { coveredOn } from './rules';
import type { WarrantyKind, WarrantyStatus } from './rules';

export const REQUEST_ROUTES = ['vendor', 'seller', 'paid'] as const;
export type RequestRoute = (typeof REQUEST_ROUTES)[number];

export const REQUEST_STATUSES = [
  'open',
  'in_progress',
  'declined',
  'done',
  'resolved',
  'closed',
  'withdrawn',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/** W5: a request still live holds its warranty; these end it. */
export const REQUEST_ENDED: readonly RequestStatus[] = ['resolved', 'closed', 'withdrawn'];
export const REQUEST_LIVE: readonly RequestStatus[] = REQUEST_STATUSES.filter(
  (s) => !REQUEST_ENDED.includes(s),
);

/** §3. `closed` is Ops' word from any live state; `withdrawn` the customer's before work starts. */
export const SERVICE_REQUEST = stateMachine<RequestStatus>('service_request', {
  open: ['in_progress', 'declined', 'withdrawn', 'closed'],
  in_progress: ['done', 'resolved', 'open', 'closed'],
  declined: ['in_progress', 'withdrawn', 'closed'],
  done: ['resolved', 'open', 'closed'],
  resolved: [],
  closed: [],
  withdrawn: [],
});

/** §2 bounds. */
export const MAX_DESCRIPTION = 2000;
/**
 * Photos on a claim and on a revisit's proof, at most: the database's ceilings and the routes'
 * bounds (adaptability.md §7). The limits in force are `aftersales.requests.max_photos` and
 * `…max_proof_photos`, shipped at 6 and 20.
 */
export const REQUEST_PHOTOS_CEILING = 20;
export const PROOF_PHOTOS_CEILING = 50;
export const MAX_RESOLUTION = 2000;
export const REQUEST_SWEEP_BATCH = 100;

/**
 * W3: a claim only while the warranty is in force on the day it is filed (IST); the route is
 * fixed then: the vendor answers for work, the seller for goods; otherwise it is paid work.
 */
export function routeOf(
  warranty: { kind: WarrantyKind; status: WarrantyStatus; startsOn: string; endsOn: string },
  today: string,
): RequestRoute {
  if (!coveredOn(warranty, today)) return 'paid';
  return warranty.kind === 'service' ? 'vendor' : 'seller';
}

/** Q6: a claim's two deadlines, as hours to respond and days to resolve. */
export interface Sla {
  respondHours: number;
  resolveDays: number;
}

const HOUR_MS = 3_600_000;

/** W4: both deadlines for a claim, from `from` in calendar time; a paid request has none. */
export function requestDeadlines(
  route: RequestRoute,
  from: Date,
  sla: Sla,
): { respondBy: Date; resolveBy: Date } | null {
  if (route === 'paid') return null;
  return {
    respondBy: new Date(from.getTime() + sla.respondHours * HOUR_MS),
    resolveBy: new Date(from.getTime() + sla.resolveDays * 24 * HOUR_MS),
  };
}

/**
 * W4: which deadline a live claim has missed at `now` and not yet recorded. The response is met
 * once anyone answered (`respondedAt`); the resolution once the vendor finished (`done`) or it
 * ended.
 */
export function breachesOf(
  r: {
    route: RequestRoute;
    status: RequestStatus;
    respondBy: Date | null;
    resolveBy: Date | null;
    respondedAt: Date | null;
    respondBreachedAt: Date | null;
    resolveBreachedAt: Date | null;
  },
  now: Date,
): ('respond' | 'resolve')[] {
  if (r.route === 'paid' || REQUEST_ENDED.includes(r.status)) return [];
  const out: ('respond' | 'resolve')[] = [];
  if (r.respondBy && !r.respondedAt && !r.respondBreachedAt && r.respondBy <= now) {
    out.push('respond');
  }
  if (r.resolveBy && r.status !== 'done' && !r.resolveBreachedAt && r.resolveBy <= now) {
    out.push('resolve');
  }
  return out;
}

/** Q7: a revisit the customer never confirmed is resolved this long after it was done. */
export const confirmDue = (visitedAt: Date, days: number, now: Date): boolean =>
  now.getTime() >= visitedAt.getTime() + days * 24 * HOUR_MS;
