// The projects board (ops-operations.md §3, §5): exceptions in words and the late deliveries
// beside them, and a project's milestones as Ops read them. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { rupees } from './money';
import { age, calendarDay, ORDER_STATUS, type OrderStatus } from './orders';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type ProjectException = Json<'/admin/projects/exceptions'>['exceptions'][number];
export type ExceptionKind = ProjectException['kind'];
export type Milestone = Json<'/admin/projects/{id}/milestones'>['milestones'][number];
export type OpsOrder = Json<'/admin/materials-orders'>['orders'][number];
export type Project = Json<'/admin/projects/{id}'>['project'];
/** A cancelled project's terminated contract and its statement (milestones.md §3b, TP-07). */
export type Termination = Json<'/admin/projects/{id}/termination'>;

/** Who cancelled, as a termination records it. */
export const TERMINATION_CAUSE: Record<Termination['cause'], string> = {
  customer: 'Cancelled by the customer',
  staff: 'Cancelled by Ops',
  approved: 'Cancelled by Ops, with a second staff member’s approval',
};

export const EXCEPTION_KIND: Record<ExceptionKind, { label: string; tone: Tone }> = {
  milestone_issue: { label: 'Issue raised', tone: 'danger' },
  milestone_overdue: { label: 'Milestone overdue', tone: 'warning' },
  release_overdue: { label: 'Release overdue', tone: 'warning' },
  invitation_stalled: { label: 'Invitations stalled', tone: 'warning' },
};

/** The board's views: every kind together, then each kind. */
export const EXCEPTION_VIEWS: { key: string; label: string; kinds: readonly ExceptionKind[] }[] = [
  { key: 'all', label: 'All exceptions', kinds: ['milestone_issue', 'milestone_overdue', 'release_overdue', 'invitation_stalled'] },
  { key: 'issue', label: 'Issues raised', kinds: ['milestone_issue'] },
  { key: 'overdue', label: 'Milestones overdue', kinds: ['milestone_overdue'] },
  { key: 'release', label: 'Releases overdue', kinds: ['release_overdue'] },
  { key: 'invitations', label: 'Invitations stalled', kinds: ['invitation_stalled'] },
]; // prettier-ignore

const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Photos as Ops' file route serves them (Media's short-lived link, checked for the staff member),
 * numbered for their alt text; anything not a media id is left out.
 */
export function filePhotos(photoIds: readonly string[], whose: string) {
  const ids = photoIds.filter((id) => MEDIA_ID.test(id));
  return ids.map((id, index) => ({
    id,
    src: `/files/${id}`,
    alt: `${whose} ${index + 1} of ${ids.length}`,
  }));
}

/** The photos the customer sent with the request (storefront-gaps.md §3). */
export const requestPhotos = (photoIds: readonly string[]) =>
  filePhotos(photoIds, "The customer's photo");

/** `false_ceiling` → False ceiling. */
export const serviceName = (code: string) =>
  code.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export interface ExceptionRow {
  id: string;
  kind: ExceptionKind;
  kindLabel: string;
  tone: Tone;
  projectId: string;
  city: string;
  service: string;
  vendorOrgId: string | null;
  /** The vendor's legal name where the viewer may read the network (FI-15); else the id shows. */
  vendorName?: string | undefined;
  milestone: string;
  due: string;
  amount: string;
  issue: string | null;
  since: string;
  age: string;
}

/** A stalled invitation in words (projects.md §13 S1): who is still waiting and who declined. */
export function invitationsLine(i: { waiting: number; declined: number }): string {
  const waiting =
    i.waiting === 0
      ? 'No vendor left invited'
      : `${i.waiting} vendor${i.waiting === 1 ? '' : 's'} not answering`;
  return i.declined === 0 ? waiting : `${waiting}, ${i.declined} declined`;
}

/** A board row; core-api sends them oldest first and the board keeps that order. */
export function exceptionRow(e: ProjectException, now: Date): ExceptionRow {
  return {
    id: `${e.kind}:${e.milestoneId ?? e.projectId}`,
    kind: e.kind,
    kindLabel: EXCEPTION_KIND[e.kind].label,
    tone: EXCEPTION_KIND[e.kind].tone,
    projectId: e.projectId,
    city: e.city,
    service: serviceName(e.serviceCode),
    vendorOrgId: e.vendorOrgId,
    milestone: e.invitations ? invitationsLine(e.invitations) : (e.milestoneTitle ?? '—'),
    due: e.dueOn ? calendarDay(e.dueOn) : '—',
    amount: e.amountPaise ? rupees(e.amountPaise) : '—',
    issue: e.issue,
    since: e.since,
    age: age(e.since, now),
  };
}

export interface LateOrderRow {
  id: string;
  projectId: string;
  seller: string;
  place: string;
  status: string;
  promised: string;
  amount: string;
}

/** A late delivery (§3: confirmed or dispatched, promised before today in India). */
export function lateOrderRow(o: OpsOrder): LateOrderRow {
  return {
    id: o.id,
    projectId: o.projectId,
    seller: o.seller.name,
    place: `${o.city} ${o.pincode}`,
    status: ORDER_STATUS[o.status as OrderStatus].label,
    promised: o.promisedDate ? calendarDay(o.promisedDate) : '—',
    amount: rupees(o.money.amountPaise),
  };
}

export const MILESTONE_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Not yet funded', tone: 'neutral' },
  funding: { label: 'Customer paying', tone: 'info' },
  funded: { label: 'Funded: work under way', tone: 'info' },
  completed: { label: 'Completed: customer to approve', tone: 'success' },
  approved: { label: 'Approved: releasing', tone: 'success' },
  issue: { label: 'Issue raised', tone: 'danger' },
  settling: { label: 'Settling in part', tone: 'warning' },
  released: { label: 'Released to the vendor', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  refunding: { label: 'Being refunded', tone: 'warning' },
  refunded: { label: 'Refunded', tone: 'neutral' },
  superseded: { label: 'Replaced by a change', tone: 'neutral' },
};

/**
 * Whether a milestone's money is moving without anyone acting (FI-07): approved and waiting for
 * its release to land, or a part settlement or a refund under way. The project page reads itself
 * again while one shows.
 */
export const milestoneInFlight = (milestone: { status: string }): boolean =>
  milestone.status === 'approved' ||
  milestone.status === 'settling' ||
  milestone.status === 'refunding';

/** A milestone status in words; an unknown one as itself. */
export const milestoneStatus = (status: string) =>
  MILESTONE_STATUS[status] ?? { label: status, tone: 'neutral' as Tone };

export const PROJECT_STATUS: Record<Project['status'], { label: string; tone: Tone }> = {
  requested: { label: 'Requested', tone: 'neutral' },
  inspected: { label: 'Inspected', tone: 'info' },
  shortlisted: { label: 'Shortlisted', tone: 'info' },
  quoting: { label: 'Quoting', tone: 'info' },
  contracted: { label: 'Contracted', tone: 'success' },
  completed: { label: 'Completed', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export const BUDGET_BAND: Record<Project['request']['budgetBand'], string> = {
  under_1l: 'Under ₹1 lakh',
  '1l_3l': '₹1–3 lakh',
  '3l_7l': '₹3–7 lakh',
  '7l_15l': '₹7–15 lakh',
  over_15l: 'Over ₹15 lakh',
};

export const TIMELINE: Record<Project['request']['timeline'], string> = {
  now: 'Now',
  within_1m: 'Within a month',
  within_3m: 'Within 3 months',
  later: 'Later',
};

export const PROPERTY_TYPE: Record<Project['request']['propertyType'], string> = {
  apartment: 'Apartment',
  independent_house: 'Independent house',
  villa: 'Villa',
  commercial: 'Commercial',
};
