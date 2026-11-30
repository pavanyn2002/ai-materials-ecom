// The customer's data rights (docs/design/data-rights.md §3, §6): their latest download and
// erasure requests in plain words, and every consent Identity recorded. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import type { IdentityPaths } from '@platform/contracts/clients/identity';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libAccountDataRights } from '../../i18n/messages/lib-account-data-rights';
import { day } from './format';

const t = (locale: Locale) => translator(locale, libAccountDataRights);

export type DataRequest =
  CoreApiPaths['/v1/me/data-requests']['get']['responses'][200]['content']['application/json']['requests'][number];
type Consents =
  IdentityPaths['/v1/me/consents']['get']['responses'][200]['content']['application/json']['consents'];

export type RequestKind = DataRequest['kind'];
export const isRequestKind = (value: unknown): value is RequestKind =>
  value === 'export' || value === 'erasure';
/** What a code confirms: opening a request, or taking a ready download (data-rights.md I1, I3). */
export type ConfirmKind = RequestKind | 'download';
export const isConfirmKind = (value: unknown): value is ConfirmKind =>
  isRequestKind(value) || value === 'download';

export interface DownloadState {
  /** What the customer reads. */
  text: string;
  /** The request whose bundle can be downloaded now. */
  downloadId: string | null;
  /** Whether a new download can be asked for. */
  canAsk: boolean;
}

export interface ErasureState {
  text: string;
  /** What must close first (a blocked erasure). */
  waitingFor: string[];
  /** The request that can still be cancelled. */
  cancelId: string | null;
  canAsk: boolean;
}

const latest = (requests: readonly DataRequest[], kind: RequestKind) =>
  requests.filter((r) => r.kind === kind).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

/** The download as the page shows it: being prepared, ready until a date, or askable. */
export function downloadState(requests: readonly DataRequest[], locale: Locale): DownloadState {
  const say = t(locale);
  const r = latest(requests, 'export');
  const fresh = { text: '', downloadId: null, canAsk: true };
  if (!r) return { ...fresh, text: say('downloadAsk') };
  switch (r.status) {
    case 'in_progress':
      return { text: say('downloadGathering'), downloadId: null, canAsk: false };
    case 'ready':
      return {
        text: r.expiresAt
          ? say('downloadReady', { date: day(r.expiresAt) })
          : say('downloadReadySoon'),
        downloadId: r.id,
        canAsk: true,
      };
    case 'needs_person':
      return { text: say('downloadByHand'), downloadId: null, canAsk: false };
    case 'rejected':
      return { ...fresh, text: say('closed', { reason: r.closeReason ?? '' }) };
    default:
      return { ...fresh, text: say('downloadExpired') };
  }
}

/** The erasure as the page shows it: scheduled, waiting for open business, under way or askable. */
export function erasureState(requests: readonly DataRequest[], locale: Locale): ErasureState {
  const say = t(locale);
  const r = latest(requests, 'erasure');
  const fresh = { waitingFor: [], cancelId: null, canAsk: true };
  if (!r || r.status === 'cancelled') return { ...fresh, text: say('erasureAsk') };
  switch (r.status) {
    case 'cooling_off':
      return {
        text: r.eraseAfter
          ? say('erasureScheduled', { date: day(r.eraseAfter) })
          : say('erasureScheduledShown'),
        waitingFor: [],
        cancelId: r.id,
        canAsk: false,
      };
    case 'needs_person':
      return r.waitingFor.length > 0
        ? {
            text: say('erasureWaiting'),
            waitingFor: r.waitingFor,
            cancelId: null,
            canAsk: false,
          }
        : {
            text: say('erasureByHand'),
            waitingFor: [],
            cancelId: null,
            canAsk: false,
          };
    case 'in_progress':
      return {
        text: say('erasureInProgress'),
        waitingFor: [],
        cancelId: null,
        canAsk: false,
      };
    case 'rejected':
      return { ...fresh, text: say('closed', { reason: r.closeReason ?? '' }) };
    default:
      return { ...fresh, text: say('erasureDone') };
  }
}

export interface ConsentRow {
  purpose: string;
  label: string;
  state: string;
}

/** Every consent Identity recorded, with the notice version and when it was given or withdrawn. */
export function consentRows(consents: Consents, locale: Locale): ConsentRow[] {
  const say = t(locale);
  const given = (c: Consents[number]) => {
    const date = c.givenAt ? day(c.givenAt) : null;
    const version = c.noticeVersion || null;
    if (date && version) return say('givenOnNotice', { date, version });
    if (date) return say('givenOn', { date });
    return version ? say('givenNotice', { version }) : say('given');
  };
  return consents.map((c) => {
    const key = `purpose.${c.purpose}`;
    return {
      purpose: c.purpose,
      label: hasKey(libAccountDataRights, key) ? say(key) : c.purpose,
      state: c.granted
        ? given(c)
        : c.withdrawnAt
          ? say('withdrawnOn', { date: day(c.withdrawnAt) })
          : say('notGiven'),
    };
  });
}

/** Where a request is confirmed with a code (the page after Identity sends it). */
export function confirmPath(
  kind: ConfirmKind,
  challengeId: string,
  sentTo: string,
  requestId?: string,
): string {
  const query = new URLSearchParams({ kind, challenge: challengeId, to: sentTo });
  if (requestId) query.set('request', requestId);
  return `/account/privacy/confirm?${query.toString()}`;
}
