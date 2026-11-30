// The customer's support requests (docs/design/support.md §3, §4): the kinds in plain words, each
// state and deadline as a sentence, when a reply or a rating is offered, and the new-request
// form's parsing. core-api stays the authority (S1–S6): these rules only decide what to offer.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { z } from 'zod';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountSupport } from '../../i18n/messages/lib-account-support';
import { PUBLIC_SETTING_DEFAULTS } from '../public-settings';
import { day, moment, type Tone } from './format';
import { JOB_ID, ORDER_ID } from './ids';

type TicketView =
  CoreApiPaths['/v1/support/tickets/{id}']['get']['responses'][200]['content']['application/json'];
export type Ticket = TicketView['ticket'];
export type TicketEntry = TicketView['entries'][number];
export type TicketKind = Ticket['kind'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const TICKET_ID = new RegExp(`^tkt_${ULID}$`);
export const PROJECT_ID = new RegExp(`^prj_${ULID}$`);
export const MILESTONE_ID = new RegExp(`^pms_${ULID}$`);

// The reopen window (support.md §3) and the grievance timelines (Consumer Protection (E-Commerce)
// Rules 2020 r.4(5)) are settings (configuration.md C7): pages pass the values in force, and the
// shipped ones stand in without a request.
const SHIPPED = PUBLIC_SETTING_DEFAULTS;
const DAY_MS = 86_400_000;

const t = (locale: Locale) => translator(locale, libAccountSupport);

/** The kinds as the form offers them, each with one line, the grievance deadline in force. */
export const kindsWith = (
  grievanceResolveDays: number,
  locale: Locale,
): Record<TicketKind, { label: string; line: string }> => {
  const say = t(locale);
  return {
    question: { label: say('kind.question'), line: say('line.question') },
    complaint: { label: say('kind.complaint'), line: say('line.complaint') },
    dispute: { label: say('kind.dispute'), line: say('line.dispute') },
    grievance: {
      label: say('kind.grievance'),
      line: say('line.grievance', { days: grievanceResolveDays }),
    },
  };
};

/** The kinds' labels (and shipped lines), where no deadline is shown. */
export const kinds = (locale: Locale) => kindsWith(SHIPPED.grievanceResolveDays, locale);

const TICKET_TONE: Record<Ticket['status'], Tone> = {
  open: 'waiting',
  waiting: 'waiting',
  resolved: 'done',
  closed: 'neutral',
};

/** A request's state in words, and its tone. */
export const ticketStatus = (
  status: Ticket['status'],
  locale: Locale,
): { label: string; tone: Tone } => ({
  label: t(locale)(`status.${status}`),
  tone: TICKET_TONE[status],
});

type Dated = Pick<Ticket, 'status' | 'respondBy' | 'resolveBy' | 'firstResponseAt' | 'resolvedAt'>;

/** The one line a list shows: when we answer, when we resolve, or that it is resolved. */
export function promiseLine(ticket: Dated, locale: Locale): string {
  const say = t(locale);
  if (ticket.status === 'resolved' || ticket.status === 'closed') {
    return ticket.resolvedAt
      ? say('resolvedOn', { date: day(ticket.resolvedAt) })
      : say('status.resolved');
  }
  if (!ticket.firstResponseAt) return say('replyBy', { when: moment(ticket.respondBy) });
  return say('resolveBy', { date: day(ticket.resolveBy) });
}

/** The last day writing reopens a resolved request; null when it is not resolved. */
export function reopenUntil(
  ticket: Pick<Ticket, 'status' | 'resolvedAt'>,
  reopenDays = SHIPPED.reopenDays,
): Date | null {
  if (ticket.status !== 'resolved' || !ticket.resolvedAt) return null;
  return new Date(Date.parse(ticket.resolvedAt) + reopenDays * DAY_MS);
}

/** The customer may write while it is open, and on a resolved one within the week (S6, §3). */
export function canWrite(
  ticket: Pick<Ticket, 'status' | 'resolvedAt'>,
  now: Date,
  reopenDays = SHIPPED.reopenDays,
): boolean {
  if (ticket.status === 'open' || ticket.status === 'waiting') return true;
  const until = reopenUntil(ticket, reopenDays);
  return until !== null && now.getTime() <= until.getTime();
}

/** A rating is asked once, after resolution (S6). */
export const canRate = (ticket: Pick<Ticket, 'status' | 'csatScore'>) =>
  (ticket.status === 'resolved' || ticket.status === 'closed') && ticket.csatScore === null;

/** Who an entry is from and what it says, for the customer's timeline (customer-visible only). */
export function entryLine(
  entry: TicketEntry,
  locale: Locale,
): { who: string; text: string | null; mine: boolean } {
  const say = t(locale);
  const mine = entry.actorType === 'user';
  switch (entry.kind) {
    case 'created':
      return {
        who: mine ? say('youOpened') : say('teamLogged'),
        text: entry.body,
        mine,
      };
    case 'customer_message':
      return { who: say('you'), text: entry.body, mine: true };
    case 'reply':
      return { who: say('ourTeam'), text: entry.body, mine: false };
    case 'reopened':
      return { who: mine ? say('youReopened') : say('teamReopened'), text: null, mine };
    case 'resolved':
      return { who: say('status.resolved'), text: entry.body, mine: false };
    case 'csat':
      return { who: say('yourRating'), text: entry.body, mine: true };
    default:
      return { who: say('update'), text: entry.body, mine: false };
  }
}

/** The complaint as it was recorded (consumer-protection-2026.md CP9), for the complainant's copy. */
export interface RecordedComplaint {
  /** The words recorded when the request was opened; null when erased or none came. */
  text: string | null;
  recordedAt: string;
  /** How it reached us, in words: the website, a call Support logged, or NCH with its docket. */
  how: string;
  /** The ids it is about, as the ticket links them. */
  about: string[];
}

/**
 * CP9: the first entry recorded with the request (core-api writes it in the same transaction and
 * never changes it but by erasure), and how the request reached us (CP8).
 */
export function recordedComplaint(
  ticket: Ticket,
  entries: readonly TicketEntry[],
  locale: Locale,
): RecordedComplaint {
  const created = entries.find((e) => e.kind === 'created');
  const about = [
    ticket.projectId,
    ticket.milestoneId,
    ticket.quickJobId,
    ticket.orderId,
    ticket.serviceRequestId,
  ].filter((id): id is string => id !== null);
  return {
    text: created?.body ?? null,
    recordedAt: created?.createdAt ?? ticket.createdAt,
    how: t(locale)(`how.${ticket.channel}`, { docket: ticket.externalRef ?? '' }),
    about,
  };
}

/** S1: only what the customer may see, even if more ever arrives. */
export const visibleEntries = (entries: readonly TicketEntry[]) =>
  entries.filter((e) => e.visibility === 'customer');

/** What a request is about: one project (and a milestone of it), quick job or order. */
export interface RequestLink {
  projectId?: string;
  milestoneId?: string;
  quickJobId?: string;
  orderId?: string;
}

/** The link a chosen id stands for (its prefix says what it is); null when it is none of them. */
export function linkOf(about: unknown, milestoneId?: unknown): RequestLink | null {
  if (typeof about !== 'string') return null;
  if (PROJECT_ID.test(about)) {
    return typeof milestoneId === 'string' && MILESTONE_ID.test(milestoneId)
      ? { projectId: about, milestoneId }
      : { projectId: about };
  }
  if (JOB_ID.test(about)) return { quickJobId: about };
  if (ORDER_ID.test(about)) return { orderId: about };
  return null;
}

/** What the new-request page preselects from its query: the first well-formed id. */
export function preselect(query: Record<string, string | undefined>): RequestLink {
  const { projectId, quickJobId, orderId, milestoneId } = query;
  return (
    (PROJECT_ID.test(projectId ?? '') ? linkOf(projectId, milestoneId) : null) ??
    (JOB_ID.test(quickJobId ?? '') ? linkOf(quickJobId) : null) ??
    (ORDER_ID.test(orderId ?? '') ? linkOf(orderId) : null) ??
    {}
  );
}

/** The chosen id of a link, as the form's select holds it. */
export const aboutOf = (link: RequestLink) => link.projectId ?? link.quickJobId ?? link.orderId;

/** The new-request page with what it is about chosen (the "Get help with this" links). */
export function newRequestPath(link: RequestLink): string {
  const query = new URLSearchParams(
    Object.entries(link).filter((entry): entry is [string, string] => Boolean(entry[1])),
  ).toString();
  return `/account/support/new${query ? `?${query}` : ''}`;
}

export const Message = z.string().trim().min(2).max(4000);
const NewRequest = z.object({
  kind: z.enum(['question', 'complaint', 'dispute', 'grievance']),
  subject: z.string().trim().min(3).max(200),
  message: Message,
});

export type NewRequestBody =
  CoreApiPaths['/v1/support/tickets']['post']['requestBody']['content']['application/json'];

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** A new request from the form, or the code of what is wrong with it. */
export function parseNewRequest(form: FormData): Parsed<NewRequestBody> {
  const parsed = NewRequest.safeParse({
    kind: form.get('kind'),
    subject: form.get('subject'),
    message: form.get('message'),
  });
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    const error =
      field === 'subject' ? 'support_subject' : field === 'message' ? 'support_message' : 'form';
    return { ok: false, error };
  }
  const about = form.get('about');
  const links = about ? linkOf(about, form.get('milestoneId')) : {};
  if (links === null) return { ok: false, error: 'form' };
  return {
    ok: true,
    value: { ...parsed.data, ...(Object.keys(links).length > 0 ? { links } : {}) },
  };
}

export const Score = z.coerce.number().int().min(1).max(5);
export const Comment = z.string().trim().max(1000);
