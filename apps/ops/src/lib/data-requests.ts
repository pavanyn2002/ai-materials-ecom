// Customers' data requests as Ops see them (docs/design/data-rights.md §3, §4.1): the states and
// why one needs a person, in words, the queue's rows, and each part's progress. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { moment } from './orders';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type DataRequestDetail = Json<'/admin/data-requests/{id}'>;
export type OpsDataRequest = DataRequestDetail['request'];
export type DataRequestStatus = OpsDataRequest['status'];
export type DataRequestPart = DataRequestDetail['parts'][number];

export const DATA_REQUEST_ID = /^dsr_[0-9A-HJKMNP-TV-Z]{26}$/;

export const DATA_REQUEST_STATUS: Record<DataRequestStatus, { label: string; tone: Tone }> = {
  needs_person: { label: 'Needs a person', tone: 'warning' },
  cooling_off: { label: 'Cooling-off', tone: 'info' },
  in_progress: { label: 'In progress', tone: 'info' },
  ready: { label: 'Ready to download', tone: 'success' },
  done: { label: 'Erased', tone: 'success' },
  expired: { label: 'Download expired', tone: 'neutral' },
  cancelled: { label: 'Cancelled by the customer', tone: 'neutral' },
  rejected: { label: 'Closed by Ops', tone: 'neutral' },
};

/** The queue's tabs, one per state, as core-api filters them; the first is the default. */
export const DATA_REQUEST_VIEWS: readonly { key: DataRequestStatus; label: string }[] = [
  { key: 'needs_person', label: 'Needs a person' },
  { key: 'cooling_off', label: 'Cooling-off' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'ready', label: 'Ready' },
  { key: 'done', label: 'Erased' },
  { key: 'rejected', label: 'Closed' },
];

export const isDataRequestStatus = (value: string): value is DataRequestStatus =>
  Object.hasOwn(DATA_REQUEST_STATUS, value);

const ATTENTION: Record<NonNullable<OpsDataRequest['attention']>, string> = {
  blocked:
    'The customer has open business. It finishes by itself once that closes (checked daily); retry to check now.',
  part_failed:
    'A part of the platform kept failing (see its last error below). Fix the cause, then retry.',
  bundle_failed: 'The download could not be assembled. Retry to gather and bundle it again.',
};

/**
 * The consent the customer acted under (dpdp-loose-ends.md A3): their account consent by id and
 * the privacy notice's version, the notice alone when they had no consent record, or "not
 * recorded" for a request from before FG-07.
 */
export function consentText(request: Pick<OpsDataRequest, 'consentId' | 'noticeVersion'>): string {
  if (request.consentId && request.noticeVersion)
    return `Account consent ${request.consentId}, privacy notice ${request.noticeVersion}`;
  if (request.noticeVersion)
    return `No consent record; privacy notice ${request.noticeVersion} in force`;
  return 'Not recorded (opened before consents were kept with requests)';
}

/** Why a request needs a person, and what to do; empty when it does not. */
export const attentionText = (request: OpsDataRequest): string =>
  request.attention ? ATTENTION[request.attention] : '';

export interface DataRequestRow {
  id: string;
  kind: string;
  statusLabel: string;
  tone: Tone;
  customerId: string;
  opened: string;
  why: string;
}

export function dataRequestRow(request: OpsDataRequest): DataRequestRow {
  const status = DATA_REQUEST_STATUS[request.status];
  return {
    id: request.id,
    kind: request.kind === 'export' ? 'Download' : 'Erasure',
    statusLabel: status.label,
    tone: status.tone,
    customerId: request.userId,
    opened: moment(request.createdAt),
    why:
      request.attention === 'blocked'
        ? `${request.blockers.length} open ${request.blockers.length === 1 ? 'item' : 'items'}`
        : request.attention === 'part_failed'
          ? 'A part kept failing'
          : request.attention === 'bundle_failed'
            ? 'The bundle failed'
            : '',
  };
}

/** A part's progress in words: done, waiting for its next try, or given up on. */
export function partProgress(part: DataRequestPart): string {
  if (part.status === 'done') return part.doneAt ? `Done ${moment(part.doneAt)}` : 'Done';
  if (part.attempts === 0) return 'Waiting';
  const error = part.lastError ? ` (${part.lastError})` : '';
  return part.nextAttemptAt
    ? `Failed ${part.attempts}×${error}; next try ${moment(part.nextAttemptAt)}`
    : `Failed ${part.attempts}×${error}; stopped`;
}

/** What an erasure kept, by data class, with the law and the date. */
export function heldLines(request: OpsDataRequest): string[] {
  return (request.summary ?? []).flatMap((part) =>
    part.held.map(
      (h) => `${part.part}: ${h.count} ${h.dataClass} until ${moment(h.until)} — ${h.reason}`,
    ),
  );
}

export const canRetry = (request: OpsDataRequest) => request.status === 'needs_person';
