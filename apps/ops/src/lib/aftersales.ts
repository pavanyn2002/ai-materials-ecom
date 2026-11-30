// The aftersales queue (docs/design/warranties.md §3, §4, W4; R2-41): warranty claims and paid
// service requests as Ops work them. The filter from the URL and as core-api takes it, the labels,
// which deadline is overdue, and which of Ops' steps a request takes in its state. Pure:
// unit-tested. core-api stays the authority on every step.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { withQuery } from './messages';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type RequestSummary = Ok<'/admin/aftersales/requests'>['requests'][number];
export type StaffRequest = Ok<'/admin/aftersales/requests/{id}'>;
export type RequestStatus = RequestSummary['status'];
export type RequestRoute = RequestSummary['route'];
export type AdminRequestsQuery = NonNullable<
  CoreApiPaths['/admin/aftersales/requests']['get']['parameters']['query']
>;

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const REQUEST_ID = new RegExp(`^srq_${ULID}$`);

export const REQUEST_STATUS: Record<RequestStatus, { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'info' },
  in_progress: { label: 'In progress', tone: 'info' },
  declined: { label: 'Declined by the seller', tone: 'warning' },
  done: { label: 'Done, awaiting the customer', tone: 'success' },
  resolved: { label: 'Resolved', tone: 'success' },
  closed: { label: 'Closed by Ops', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};

export const REQUEST_ROUTE: Record<RequestRoute, string> = {
  vendor: 'Vendor revisit',
  seller: 'Seller claim',
  paid: 'Paid service',
};

export const WARRANTY_KIND: Record<RequestSummary['warrantyKind'], string> = {
  product: 'Product',
  service: 'Workmanship',
};

const ALL_STATUSES = Object.keys(REQUEST_STATUS) as RequestStatus[];
const ALL_ROUTES = Object.keys(REQUEST_ROUTE) as RequestRoute[];
export const STATUS_OPTIONS = ALL_STATUSES.map((s) => ({
  value: s,
  label: REQUEST_STATUS[s].label,
}));
export const ROUTE_OPTIONS = ALL_ROUTES.map((r) => ({ value: r, label: REQUEST_ROUTE[r] }));

/** W5: these end a request; every other state is live. */
const ENDED: readonly RequestStatus[] = ['resolved', 'closed', 'withdrawn'];
export const isLive = (status: RequestStatus) => !ENDED.includes(status);

// ── The queue's filter (§4) ──

export interface QueueFilter {
  /** Left out: every live request (core-api's default). */
  status: RequestStatus | undefined;
  route: RequestRoute | undefined;
  breached: boolean;
}

const pick = <T extends string>(all: readonly T[], value: string | undefined) =>
  all.find((v) => v === value);

/** The filter from the URL; anything else is left out. */
export function parseFilter(query: {
  status?: string | undefined;
  route?: string | undefined;
  breached?: string | undefined;
}): QueueFilter {
  return {
    status: pick(ALL_STATUSES, query.status),
    route: pick(ALL_ROUTES, query.route),
    breached: query.breached === 'true',
  };
}

/** The filter as `GET /admin/aftersales/requests` takes it. */
export function filterQuery(filter: QueueFilter): AdminRequestsQuery {
  return {
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.route ? { route: filter.route } : {}),
    ...(filter.breached ? { breached: 'true' as const } : {}),
  };
}

export const QUEUE = '/aftersales';

export const filterHref = (filter: Partial<QueueFilter>) =>
  withQuery(QUEUE, {
    status: filter.status,
    route: filter.route,
    breached: filter.breached ? 'true' : undefined,
  });

export const isFiltered = (filter: QueueFilter) =>
  Boolean(filter.status || filter.route || filter.breached);

// ── Deadlines (Q6, W4) ──

const HOUR = 3_600_000;
/** Hours up to two days, then days: "5h", "47h", "3d". */
const span = (ms: number) => {
  const hours = Math.max(1, Math.round(ms / HOUR));
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
};

export interface Deadline {
  which: 'respond' | 'resolve';
  label: string;
  at: string;
  /** "5h over" while the deadline is missed and still applies; null otherwise. */
  over: string | null;
}

/**
 * A claim's two deadlines and which one is missed now (W4): the response until someone answered,
 * the resolution until the vendor finished (`done`) or it ended. A paid request has none.
 * `responded` is the detail's `respondedAt`; the queue's rows lack it, and a claim is answered
 * once it leaves `open`.
 */
export function deadlinesOf(
  r: Pick<RequestSummary, 'status' | 'respondBy' | 'resolveBy'>,
  now: Date,
  responded: boolean = r.status !== 'open',
): Deadline[] {
  const live = isLive(r.status);
  const overBy = (at: string, applies: boolean) => {
    const late = now.getTime() - Date.parse(at);
    return applies && live && late >= 0 ? `${span(late)} over` : null;
  };
  const out: Deadline[] = [];
  if (r.respondBy) {
    out.push({
      which: 'respond',
      label: 'Respond by',
      at: r.respondBy,
      over: overBy(r.respondBy, !responded),
    });
  }
  if (r.resolveBy) {
    out.push({
      which: 'resolve',
      label: 'Resolve by',
      at: r.resolveBy,
      over: overBy(r.resolveBy, r.status !== 'done'),
    });
  }
  return out;
}

/** Who holds the request, as the queue says it. */
export const assigneeLabel = (assigneeId: string | null, me: string) =>
  assigneeId === null ? 'Unassigned' : assigneeId === me ? 'You' : assigneeId;

// ── Ops' steps (§3, §4) ──

export interface RequestActions {
  /** Take it: the request is assigned to the signed-in staff member. */
  assign: boolean;
  /** Book the vendor's revisit from its free times (notice waived). */
  visit: boolean;
  /** Override a seller's decline: the warranty return opens. */
  override: boolean;
  /** Close with a resolution the customer reads. */
  close: boolean;
}

const NONE: RequestActions = { assign: false, visit: false, override: false, close: false };

/** The steps shown for a request in its state, to a staff member who may manage aftersales. */
export function actionsFor(
  r: Pick<StaffRequest, 'status' | 'route' | 'assigneeId'>,
  canManage: boolean,
  me: string,
): RequestActions {
  if (!canManage || !isLive(r.status)) return NONE;
  return {
    assign: r.assigneeId !== me,
    visit: r.route === 'vendor' && r.status === 'open',
    override: r.route === 'seller' && r.status === 'declined',
    close: true,
  };
}

export const MAX_RESOLUTION = 2000;
export const MAX_QUANTITY = 100_000;

/** The resolution as core-api takes it (3 to 2,000 characters, trimmed); null when not. */
export function resolutionOf(value: FormDataEntryValue | null): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length >= 3 && text.length <= MAX_RESOLUTION ? text : null;
}

/** An override's quantity: blank is the whole line delivered; otherwise 1 to 100,000. */
export function quantityOf(
  value: FormDataEntryValue | null,
): { ok: true; quantity: number | undefined } | { ok: false } {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return { ok: true, quantity: undefined };
  if (!/^\d{1,6}$/.test(text)) return { ok: false };
  const quantity = Number(text);
  return quantity >= 1 && quantity <= MAX_QUANTITY ? { ok: true, quantity } : { ok: false };
}

/** A revisit start offered by the slots read: an ISO instant, as core-api gave it. */
export function startOf(value: FormDataEntryValue | null): string | null {
  const text = typeof value === 'string' ? value : '';
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(text) &&
    !Number.isNaN(Date.parse(text))
    ? text
    : null;
}
