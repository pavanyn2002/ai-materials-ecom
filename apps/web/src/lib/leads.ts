// The public lead form (public-site.md §3, W1; crm.md L6): what a visitor sends us to be called
// back. The form is checked here, the honeypot answered as if it worked, and the visitor's
// campaign touches travel with the lead exactly as the attribution cookie holds them.
import { decodeAttribution, type Attribution } from '@platform/attribution';
import { isSitePath } from '@platform/contracts/content';
import { z } from 'zod';
import { translator, type Locale } from '../i18n/catalogue';
import { libLeads } from '../i18n/messages/lib-leads';

/**
 * When presales call back (crm.md L3): `crm.leads.first_response_minutes` in business hours,
 * `crm.business_hours.open_hour_ist` to `…close_hour_ist`, the public settings CRM's clock runs on.
 */
export interface LeadPromise {
  responseMinutes: number;
  openHour: number;
  closeHour: number;
}

/** The registry's shipped promise: within 15 minutes, 9 am to 9 pm (C10). */
export const SHIPPED_LEAD_PROMISE: LeadPromise = {
  responseMinutes: 15,
  openHour: 9,
  closeHour: 21,
};

/** The promise from the settings in force; the shipped hours while the two do not make a day. */
export const leadPromiseOf = (s: {
  leadResponseMinutes: number;
  leadOpenHour: number;
  leadCloseHour: number;
}): LeadPromise => ({
  responseMinutes: s.leadResponseMinutes,
  ...(s.leadOpenHour < s.leadCloseHour
    ? { openHour: s.leadOpenHour, closeHour: s.leadCloseHour }
    : { openHour: SHIPPED_LEAD_PROMISE.openHour, closeHour: SHIPPED_LEAD_PROMISE.closeHour }),
});

/** An hour of the day in IST as people say it: "9 am", "12 noon", "9 pm", "midnight". */
export function hourText(hour: number, locale: Locale): string {
  const t = translator(locale, libLeads);
  if (hour === 0 || hour === 24) return t('midnight');
  if (hour === 12) return t('noon');
  return hour < 12 ? t('am', { hour }) : t('pm', { hour: hour - 12 });
}

/** "15 minutes", "1 hour", "2 hours". */
const minutesText = (minutes: number, locale: Locale) =>
  minutes % 60 === 0
    ? translator(locale, libLeads)('hours', { n: minutes / 60 })
    : translator(locale, libLeads)('minutes', { n: minutes });

/** The promise's parts in words, for its sentences. */
const promiseValues = (p: LeadPromise, locale: Locale) => ({
  within: minutesText(p.responseMinutes, locale),
  open: hourText(p.openHour, locale),
  close: hourText(p.closeHour, locale),
});

/** The call-back promise as the form's steps say it: "within 15 minutes, 9 am to 9 pm". */
export const leadCallBack = (p: LeadPromise, locale: Locale) =>
  translator(locale, libLeads)('callBack', promiseValues(p, locale));

/** Codes the page turns into fixed words after a submission (W5); `sent` states the promise. */
const LEAD_ANSWERS = ['invalid', 'limited', 'failed'] as const;
export type LeadStatus = 'sent' | (typeof LEAD_ANSWERS)[number];

export function leadStatusText(
  code: string | undefined,
  locale: Locale,
  promise: LeadPromise = SHIPPED_LEAD_PROMISE,
): string | undefined {
  const t = translator(locale, libLeads);
  if (code === 'sent') return t('sent', promiseValues(promise, locale));
  const answer = LEAD_ANSWERS.find((known) => known === code);
  return answer ? t(answer) : undefined;
}

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    schema.optional(),
  );

const LeadForm = z.object({
  name: z.string().trim().min(2).max(120),
  // An Indian mobile number as people type it: +91, spaces and dashes allowed.
  phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^(\+91|0)?[6-9]\d{9}$/)),
  email: optional(z.string().trim().max(200).pipe(z.email())),
  serviceCode: optional(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/)),
  city: optional(z.string().trim().min(2).max(80)),
  pincode: optional(
    z
      .string()
      .trim()
      .regex(/^[1-9]\d{5}$/),
  ),
  message: optional(z.string().trim().max(2000)),
  consent: z.literal('yes'),
});

export interface LeadBody {
  name: string;
  phone: string;
  email?: string;
  serviceCode?: string;
  city?: string;
  pincode?: string;
  message?: string;
  attribution?: Attribution;
  consent: true;
}

export type LeadParse = { kind: 'lead'; body: LeadBody } | { kind: 'bot' } | { kind: 'invalid' };

/** E.164 for India: the CRM matches numbers by their hash, so every form says it the same way. */
export const indianMobile = (digits: string) => `+91${digits.slice(-10)}`;

/**
 * The lead to send from a submitted form. A filled honeypot is a bot: answered as sent, never
 * posted. The attribution cookie's value is decoded as it is; nothing personal is added (C5).
 */
export function parseLead(form: FormData, attributionCookie: string | undefined): LeadParse {
  if (String(form.get('website') ?? '').trim() !== '') return { kind: 'bot' };
  const parsed = LeadForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { kind: 'invalid' };
  const { consent: _consent, phone, ...rest } = parsed.data;
  const attribution = decodeAttribution(attributionCookie);
  const fields = Object.fromEntries(
    Object.entries(rest).filter(([, value]) => value !== undefined),
  ) as Omit<LeadBody, 'phone' | 'consent' | 'attribution'>;
  return {
    kind: 'lead',
    body: {
      ...fields,
      phone: indianMobile(phone),
      ...(attribution ? { attribution } : {}),
      consent: true,
    },
  };
}

/** What the CRM's answer means for the visitor. */
export function leadOutcome(status: number): LeadStatus {
  if (status === 202 || status === 200 || status === 201) return 'sent';
  if (status === 429) return 'limited';
  if (status === 400 || status === 422) return 'invalid';
  return 'failed';
}

/** A page on this site to come back to (no other origin, no query): else the homepage. */
export function sitePath(value: unknown): string {
  return isSitePath(value) ? value : '/';
}

/** The page with the form's outcome, at the form. */
export const leadReturn = (path: string, status: LeadStatus) =>
  `${sitePath(path)}?lead=${status}#lead`;
