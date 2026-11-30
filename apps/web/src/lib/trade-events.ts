// Trade events (docs/design/trade-events.md, R2-63): the events Ops publish in the CMS, split into
// upcoming and past for `/trade`, and an event's RSVP as a CRM lead (E2) whose latest campaign
// touch is the event (`event:<slug>`, nothing personal: E3). Pure, so tested without the CMS.
import {
  decodeAttribution,
  nextAttribution,
  type Attribution,
  type Touch,
} from '@platform/attribution';
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../i18n/catalogue';
import { libTradeEvents } from '../i18n/messages/lib-trade-events';
import type { ContentDoc, Lexical } from './cms';
import { indianMobile, leadStatusText, type LeadBody, type LeadStatus } from './leads';
import type { Media } from './types';
import { eventPath } from './storefront/paths';

export const EVENTS_COLLECTION = 'events';
export { eventPath, TRADE_SECTION } from './storefront/paths';

export interface TradeEvent extends ContentDoc {
  title: string;
  kind: 'event' | 'launch' | 'training';
  startsAt: string;
  endsAt: string;
  venue?: string | null;
  city?: string | null;
  online?: boolean | null;
  summary: string;
  body?: Lexical | null;
  audience: 'trade' | 'everyone';
  capacity?: number | null;
  heroImage?: Media | number | null;
}

/** An event's kind in words; a kind the CMS adds later reads as an event. */
export const kindLabel = (kind: string, locale: Locale): string => {
  const key = `kind_${kind}`;
  return translator(locale, libTradeEvents)(hasKey(libTradeEvents, key) ? key : 'kind_event');
};

/** E1: an event past its end shows as past and takes no RSVP. */
export const hasEnded = (event: Pick<TradeEvent, 'endsAt'>, now: Date) =>
  Date.parse(event.endsAt) <= now.getTime();

/** Upcoming events soonest first (one under way counts), past ones latest first. */
export function splitEvents<T extends Pick<TradeEvent, 'startsAt' | 'endsAt'>>(
  events: readonly T[],
  now: Date,
): { upcoming: T[]; past: T[] } {
  const byStart = (a: T, b: T) => Date.parse(a.startsAt) - Date.parse(b.startsAt);
  return {
    upcoming: events.filter((e) => !hasEnded(e, now)).sort(byStart),
    past: events.filter((e) => hasEnded(e, now)).sort((a, b) => byStart(b, a)),
  };
}

// i18n-ignore: time zone name (code)
const IST = 'Asia/Kolkata';

/** "20 Nov 2026, 6:00 pm", in IST. */
export const eventTime = (at: string) =>
  new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: IST,
  }).format(new Date(at));

/** Where it happens, in words: online, or the venue and city as far as they are given. */
export const eventPlace = (event: Pick<TradeEvent, 'online' | 'venue' | 'city'>, locale: Locale) =>
  event.online
    ? translator(locale, libTradeEvents)('online')
    : [event.venue, event.city].filter((part): part is string => Boolean(part)).join(', ') ||
      translator(locale, libTradeEvents)('venueTba');

/** The touch an RSVP credits: the event is the lead's latest campaign (E2, E3). */
export const eventTouch = (slug: string, at: Date): Touch => ({
  source: 'event',
  medium: 'rsvp',
  campaign: `event:${slug}`,
  term: null,
  content: null,
  clickId: null,
  referrerHost: null,
  landingPath: eventPath(slug),
  at: at.toISOString(),
});

/** The visitor's touches with the last one replaced by the event; the first kept, else the event. */
export const rsvpAttribution = (cookie: string | undefined, slug: string, at: Date): Attribution =>
  nextAttribution(decodeAttribution(cookie), eventTouch(slug, at));

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    schema.optional(),
  );

const RsvpForm = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^(\+91|0)?[6-9]\d{9}$/)),
  email: optional(z.string().trim().max(200).pipe(z.email())),
  business: optional(z.string().trim().max(120)),
  consent: z.literal('yes'),
});

export type RsvpParse =
  { kind: 'lead'; body: LeadBody } | { kind: 'bot' } | { kind: 'invalid' } | { kind: 'closed' };

/**
 * The lead an RSVP sends (E2). A filled honeypot is a bot: answered as sent, never posted, as the
 * site's lead form does. An event that has ended takes no RSVP (E1).
 */
export function parseRsvp(
  form: FormData,
  event: Pick<TradeEvent, 'slug' | 'title' | 'startsAt' | 'endsAt'>,
  attributionCookie: string | undefined,
  now: Date,
): RsvpParse {
  if (String(form.get('website') ?? '').trim() !== '') return { kind: 'bot' };
  if (hasEnded(event, now)) return { kind: 'closed' };
  const parsed = RsvpForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { kind: 'invalid' };
  const { name, phone, email, business } = parsed.data;
  const message = `RSVP: ${event.title} on ${eventTime(event.startsAt)}${business ? ` (business: ${business})` : ''}`;
  return {
    kind: 'lead',
    body: {
      name,
      phone: indianMobile(phone),
      ...(email ? { email } : {}),
      message,
      attribution: rsvpAttribution(attributionCookie, event.slug, now),
      consent: true,
    },
  };
}

export type RsvpStatus = LeadStatus | 'closed';

/** Fixed words for the RSVP's outcome; `sent` never says whether the number was known (L6). */
export function rsvpStatusText(code: string | undefined, locale: Locale): string | undefined {
  const t = translator(locale, libTradeEvents);
  if (code === 'sent') return t('rsvpSent');
  if (code === 'closed') return t('rsvpClosed');
  if (code === 'invalid') return t('rsvpInvalid');
  return code === 'limited' || code === 'failed' ? leadStatusText(code, locale) : undefined;
}

/** The event's page with the outcome, at the form. */
export const rsvpReturn = (slug: string, status: RsvpStatus) =>
  `${eventPath(slug)}?rsvp=${status}#rsvp`;
