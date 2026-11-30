// The quick-job dispatch board (ops-operations.md §3, quick-jobs.md Q5): a job's states in words,
// the flags that need Ops, the board's views and rows, and the times Ops type. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { heldPaise } from './decisions';
import { rupees } from './money';
import { age, moment } from './orders';

export type AdminJob =
  CoreApiPaths['/admin/quick-jobs']['get']['responses'][200]['content']['application/json']['jobs'][number];
export type JobStatus = AdminJob['status'];

export const JOB_STATUS: Record<JobStatus, { label: string; tone: Tone }> = {
  pending_payment: { label: 'Waiting for payment', tone: 'neutral' },
  // An installation paid with its goods, its time chosen by the customer after delivery.
  unscheduled: { label: 'Installation: time not chosen', tone: 'neutral' },
  paid: { label: 'Paid: to confirm', tone: 'warning' },
  assigned: { label: 'Confirmed: vendor to accept', tone: 'info' },
  accepted: { label: 'Accepted by the vendor', tone: 'info' },
  completed: { label: 'Completed: customer to approve', tone: 'success' },
  approved: { label: 'Approved', tone: 'success' },
  issue: { label: 'Issue raised', tone: 'danger' },
  settling: { label: 'Settling in part', tone: 'warning' },
  released: { label: 'Released to the vendor', tone: 'neutral' },
  refunding: { label: 'Being refunded', tone: 'warning' },
  refunded: { label: 'Refunded', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** The states the board loads: work Ops may still act on or watch (a split settling too). */
export const OPEN_STATUSES = [
  'unscheduled',
  'paid',
  'assigned',
  'accepted',
  'completed',
  'issue',
  'settling',
] as const;

/** core-api assigns (or reassigns) and cancels in these states; resolves only an issue. */
const DISPATCHABLE: readonly JobStatus[] = ['paid', 'assigned', 'accepted'];
export const canAssign = (status: JobStatus) => DISPATCHABLE.includes(status);
/** An installation without its time yet may be cancelled too (installation.md §3). */
export const canCancel = (status: JobStatus) => status === 'unscheduled' || canAssign(status);
export const canResolve = (status: JobStatus) => status === 'issue';

export type DispatchFlag = 'unconfirmed' | 'unanswered' | 'starts_soon';

export const FLAG_LABEL: Record<DispatchFlag, string> = {
  unconfirmed: 'Paid, not confirmed',
  unanswered: 'Not accepted 2h after confirmation',
  starts_soon: 'Not accepted, starts within 24h',
};

const HOUR_MS = 3_600_000;
/** Q5: an assignment unanswered this long after confirmation is flagged. */
export const UNANSWERED_MS = 2 * HOUR_MS;
/** Q5: a job not accepted this close to its start is flagged. */
export const STARTS_SOON_MS = 24 * HOUR_MS;

type FlagFacts = Pick<AdminJob, 'status' | 'startsAt' | 'confirmedAt' | 'acceptedAt'>;

/** Why a job needs Ops now (§3); empty when it does not. */
export function dispatchFlags(job: FlagFacts, now: Date): DispatchFlag[] {
  const flags: DispatchFlag[] = [];
  const waiting = job.status === 'paid' || job.status === 'assigned';
  if (job.status === 'paid' && !job.confirmedAt) flags.push('unconfirmed');
  if (
    job.status === 'assigned' &&
    !job.acceptedAt &&
    job.confirmedAt &&
    now.getTime() - Date.parse(job.confirmedAt) >= UNANSWERED_MS
  ) {
    flags.push('unanswered');
  }
  if (
    waiting &&
    !job.acceptedAt &&
    job.startsAt &&
    Date.parse(job.startsAt) - now.getTime() < STARTS_SOON_MS
  ) {
    flags.push('starts_soon');
  }
  return flags;
}

export interface JobRow {
  id: string;
  status: JobStatus;
  statusLabel: string;
  tone: Tone;
  flags: DispatchFlag[];
  flagText: string;
  service: string;
  place: string;
  /** Null for an installation whose customer has not chosen a time (installation.md §3). */
  startsAt: string | null;
  starts: string;
  amount: string;
  /** What the job's hold took in, in paise: the most a split can give back, less a paisa. */
  heldPaise: string;
  vendorOrgId: string | null;
  vendorName: string | null;
  customerId: string;
  declinedBy: string[];
  confirmed: string | null;
  accepted: string | null;
  issue: string | null;
  notes: string | null;
  age: string;
}

/** A board row from core-api's job. */
export function jobRow(job: AdminJob, now: Date): JobRow {
  const flags = dispatchFlags(job, now);
  return {
    id: job.id,
    status: job.status,
    statusLabel: JOB_STATUS[job.status].label,
    tone: JOB_STATUS[job.status].tone,
    flags,
    flagText: flags.map((f) => FLAG_LABEL[f]).join('; '),
    service: `${job.packageName} (${job.quantity} ${job.unit})`,
    place: `${job.city} ${job.pincode}`,
    startsAt: job.startsAt,
    starts: job.startsAt ? moment(job.startsAt) : 'Customer to choose after delivery',
    amount: rupees(job.money.totalPaise),
    heldPaise: heldPaise(job.money),
    vendorOrgId: job.vendorOrgId,
    vendorName: job.vendor?.name ?? null,
    customerId: job.customerId,
    declinedBy: job.declinedBy,
    confirmed: job.confirmedAt ? moment(job.confirmedAt) : null,
    accepted: job.acceptedAt ? moment(job.acceptedAt) : null,
    issue: job.issue,
    notes: job.notes,
    age: age(job.createdAt, now),
  };
}

/** Flagged first, then the soonest start (a time not chosen last): what needs Ops is at the top. */
export const byUrgency = (a: JobRow, b: JobRow) =>
  Number(b.flags.length > 0) - Number(a.flags.length > 0) ||
  Number(a.startsAt === null) - Number(b.startsAt === null) ||
  (a.startsAt ?? '').localeCompare(b.startsAt ?? '');

export const DISPATCH_VIEWS: { key: string; label: string; matches: (row: JobRow) => boolean }[] = [
  { key: 'flagged', label: 'Needs Ops', matches: (row) => row.flags.length > 0 },
  { key: 'paid', label: 'Paid: to confirm', matches: (row) => row.status === 'paid' },
  { key: 'assigned', label: 'Confirmed', matches: (row) => row.status === 'assigned' },
  { key: 'accepted', label: 'Accepted', matches: (row) => row.status === 'accepted' },
  { key: 'completed', label: 'Completed', matches: (row) => row.status === 'completed' },
  { key: 'issue', label: 'Issues', matches: (row) => row.status === 'issue' },
  { key: 'settling', label: 'Settling in part', matches: (row) => row.status === 'settling' },
  {
    key: 'unscheduled',
    label: 'Installations: time not chosen',
    matches: (row) => row.status === 'unscheduled',
  },
  { key: 'open', label: 'All open', matches: () => true },
];

/** A job Ops may confirm in bulk to the vendor already holding the time. */
export const confirmable = (row: Pick<JobRow, 'status' | 'vendorOrgId'>) =>
  row.status === 'paid' && row.vendorOrgId !== null;

/**
 * A `datetime-local` value typed in India ("2026-10-20T10:30") as an ISO instant; null when it is
 * not one.
 */
export function istToIso(local: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (!match) return null;
  const at = new Date(`${match[1]}T${match[2]}:${match[3]}:00+05:30`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** A note or reason as core-api takes it: trimmed, `min` to `max` characters, else null. */
export function textOf(raw: string, min: number, max: number): string | null {
  const clean = raw.trim();
  return clean.length >= min && clean.length <= max ? clean : null;
}
