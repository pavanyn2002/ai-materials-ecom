// Service requests from the warranty wallet (docs/design/warranties.md §1, §3, §4; R2-41): what a
// request filed now would be (a free claim to the vendor or the seller, or paid work), each
// request's state in words by its route, which steps the customer may take in each state, and the
// form's checks. core-api stays the authority (W3–W5, the SERVICE_REQUEST machine); these rules
// only decide what to show and offer.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libAccountServiceRequests } from '../../i18n/messages/lib-account-service-requests';
import type { Tone } from './format';
import { MEDIA_ID } from './ids';
import type { Warranty } from './warranties';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P]['get'] extends {
  responses: { 200: { content: { 'application/json': infer R } } };
}
  ? R
  : never;

export type ServiceRequest = Ok<'/v1/service-requests/{id}'>;
export type RequestSummary = Ok<'/v1/service-requests'>['requests'][number];
export type RequestStatus = ServiceRequest['status'];
export type RequestRoute = ServiceRequest['route'];
export type VisitSlots = Ok<'/v1/warranties/{id}/visit-slots'>;

const t = (locale: Locale) => translator(locale, libAccountServiceRequests);

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const REQUEST_ID = new RegExp(`^srq_${ULID}$`);

/** §2 bounds, as core-api holds them. */
export const MIN_DESCRIPTION = 3;
export const MAX_DESCRIPTION = 2000;
export const MAX_REQUEST_PHOTOS = 6;
export const MAX_NOTE = 2000;

/** W5: these end a request; any other holds its warranty. */
const ENDED: readonly RequestStatus[] = ['resolved', 'closed', 'withdrawn'];
export const isLive = (status: RequestStatus) => !ENDED.includes(status);

/** The live request of a warranty's list, if any (W5: at most one). */
export const liveRequest = <R extends Pick<RequestSummary, 'status'>>(list: readonly R[]) =>
  list.find((r) => isLive(r.status));

/**
 * W3 as the page sees it: a claim while the warranty is covered (the vendor answers for work, the
 * seller for goods), otherwise paid work. core-api decides again when the request is filed.
 */
export function filingRoute(w: Pick<Warranty, 'kind' | 'covered' | 'status'>): RequestRoute {
  if (!w.covered || w.status !== 'active') return 'paid';
  return w.kind === 'service' ? 'vendor' : 'seller';
}

/** The form is offered while the warranty stands and no request is under way (W5). */
export const canAsk = (
  w: Pick<Warranty, 'status'>,
  requests: readonly Pick<RequestSummary, 'status'>[],
) => w.status !== 'void' && liveRequest(requests) === undefined;

/** What a request filed now is, in a sentence, before the customer writes it. */
export function filingLine(route: RequestRoute, partyName: string | null, locale: Locale): string {
  const say = t(locale);
  switch (route) {
    case 'vendor':
      return say('filingVendor', { party: partyName ?? say('theContractorWho') });
    case 'seller':
      return say('filingSeller', { party: partyName ?? say('theSeller') });
    case 'paid':
      return say('filingPaid');
  }
}

/** Who answers the request, in a few words. */
export function routeLine(route: RequestRoute, partyName: string | null, locale: Locale): string {
  const say = t(locale);
  switch (route) {
    case 'vendor':
      return say('routeFree', { party: partyName ?? say('theContractor') });
    case 'seller':
      return say('routeFree', { party: partyName ?? say('theSeller') });
    case 'paid':
      return say('routePaid');
  }
}

/** A request's state in words, by its route (ui-direction.md §4: a word with every colour). */
export function requestStatus(
  r: Pick<ServiceRequest, 'route' | 'status'>,
  locale: Locale,
): {
  label: string;
  tone: Tone;
} {
  const say = t(locale);
  switch (r.status) {
    case 'open':
      if (r.route === 'paid') return { label: say('openPaid'), tone: 'waiting' };
      return r.route === 'vendor'
        ? { label: say('openVendor'), tone: 'waiting' }
        : { label: say('openSeller'), tone: 'waiting' };
    case 'in_progress':
      if (r.route === 'paid') return { label: say('progressPaid'), tone: 'safe' };
      return r.route === 'vendor'
        ? { label: say('progressVendor'), tone: 'safe' }
        : { label: say('progressSeller'), tone: 'safe' };
    case 'declined':
      return { label: say('declined'), tone: 'problem' };
    case 'done':
      return { label: say('done'), tone: 'waiting' };
    case 'resolved':
      return { label: say('resolved'), tone: 'done' };
    case 'closed':
      return { label: say('closed'), tone: 'neutral' };
    case 'withdrawn':
      return { label: say('withdrawn'), tone: 'neutral' };
  }
}

/**
 * A seller claim's warranty return in Commerce (W6: always a replacement), in words; undefined
 * for a state we do not know.
 */
export function warrantyReturnStatus(status: string, locale: Locale): string | undefined {
  const key = `return.${status}`;
  return hasKey(libAccountServiceRequests, key) ? t(locale)(key) : undefined;
}

export interface RequestSteps {
  /** A vendor claim still without its revisit: the customer picks a time. */
  bookVisit: boolean;
  /** The vendor says it is done: confirm, or say it is not fixed. */
  confirm: boolean;
  /** Nobody has started on it: the customer may withdraw. */
  withdraw: boolean;
  /** Paid work not yet booked: book it as a quick job. */
  bookRepair: boolean;
}

/** §3: which of the customer's steps the request takes in its state. */
export const requestSteps = (r: Pick<ServiceRequest, 'route' | 'status'>): RequestSteps => ({
  bookVisit: r.route === 'vendor' && r.status === 'open',
  confirm: r.status === 'done',
  withdraw: r.status === 'open' || r.status === 'declined',
  bookRepair: r.route === 'paid' && r.status === 'open',
});

/** Revisit slots are asked only for a covered service warranty (core-api refuses others). */
export const hasRevisits = (w: Pick<Warranty, 'kind' | 'covered' | 'status'>) =>
  filingRoute(w) === 'vendor';

const Description = z.string().trim().min(MIN_DESCRIPTION).max(MAX_DESCRIPTION);
const When = z.iso.datetime({ offset: true });
export const NotFixedNote = z.string().trim().min(3).max(MAX_NOTE);

export type RequestForm =
  | {
      ok: true;
      value: { description: string; photoIds: string[]; startsAt?: string };
    }
  | { ok: false; error: string };

/**
 * The ask form's fields, checked as core-api will: a description of 3 to 2,000 characters, up to
 * 6 uploaded photos (media ids only, each once; a claim on goods needs one), and a revisit time
 * only on a claim to the vendor.
 */
export function parseRequestForm(form: FormData, route: RequestRoute): RequestForm {
  const description = Description.safeParse(form.get('description') ?? '');
  if (!description.success) return { ok: false, error: 'request_text' };
  const raw = form.getAll('photoIds').filter((v): v is string => typeof v === 'string');
  const photoIds = [...new Set(raw)];
  if (photoIds.length > MAX_REQUEST_PHOTOS || !photoIds.every((id) => MEDIA_ID.test(id))) {
    return { ok: false, error: 'request_photos' };
  }
  if (route === 'seller' && photoIds.length === 0) {
    return { ok: false, error: 'request_photo_needed' };
  }
  const time = String(form.get('startsAt') ?? '');
  if (time === '' || route !== 'vendor') {
    return { ok: true, value: { description: description.data, photoIds } };
  }
  const startsAt = When.safeParse(time);
  if (!startsAt.success) return { ok: false, error: 'slot' };
  return {
    ok: true,
    value: {
      description: description.data,
      photoIds,
      startsAt: new Date(startsAt.data).toISOString(),
    },
  };
}

/**
 * The words core-api's refusals take on the request form: a void warranty here is about asking
 * for service, not its documents (messages.ts keeps both).
 */
export const fileErrorCode = (code: string) => (code === 'WARRANTY_VOID' ? 'request_void' : code);

/** Where a request's page is; customer emails link here. */
export const requestPath = (id: string) => `/account/service-requests/${id}`;

/** The paid repair's booking step on the request page, from its URL (ids only, re-read). */
export function repairStep(search: { quote?: string }): { quoteId?: string } {
  return search.quote && /^pkq_[0-9A-HJKMNP-TV-Z]{26}$/.test(search.quote)
    ? { quoteId: search.quote }
    : {};
}
