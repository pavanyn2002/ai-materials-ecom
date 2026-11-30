// The lead inbox's forms (docs/design/crm.md §5, §11), as core-api takes them: each checked here
// before anything is sent, with the code of what is wrong otherwise (messages.ts words it).
// core-api checks again. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import {
  ADDRESS_ID,
  BUDGETS,
  isClosing,
  isMove,
  isStage,
  PROPERTY_TYPES,
  RESOURCE_ID,
  SNIPPET_KINDS,
  TIMELINES,
  USER_ID,
  type LeadStatus,
} from './crm';
import { istToIso } from './dispatch';

type Body<P extends keyof CoreApiPaths, M extends 'post' | 'put'> = CoreApiPaths[P][M] extends {
  requestBody: { content: { 'application/json': infer T } };
}
  ? T
  : never;

export type NewLeadBody = Body<'/admin/crm/leads', 'post'>;
export type MoveBody = Body<'/admin/crm/leads/{id}/status', 'post'>;
export type ActivityBody = Body<'/admin/crm/leads/{id}/activities', 'post'>;
export type QualificationBody = Body<'/admin/crm/leads/{id}/qualification', 'put'>;
export type FollowUpBody = Body<'/admin/crm/leads/{id}/follow-up', 'put'>;
export type BookingBody = Body<'/admin/crm/leads/{id}/bookings', 'post'>;
export type AgentBody = Body<'/admin/crm/agents', 'put'>;
export type SnippetBody = Body<'/admin/crm/snippets', 'post'>;

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};
/** Trimmed text of `min` to `max` characters, or null. */
const within = (value: string, min: number, max: number) =>
  value.length >= min && value.length <= max ? value : null;
const oneOf = <K extends string>(labels: Record<K, string>, value: string): value is K =>
  Object.hasOwn(labels, value);

const SERVICE_CODE = /^[a-z][a-z0-9_]{1,39}$/;
const PINCODE = /^[1-9]\d{5}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CHANNELS = ['call', 'referral', 'walk_in'] as const;
/** core-api sets follow-ups at most this far ahead (crm/rules.ts FOLLOW_UP_MAX_DAYS). */
export const FOLLOW_UP_MAX_DAYS = 90;
const DAY_MS = 86_400_000;

/** A list typed with commas: trimmed, empty parts dropped, each once (case-insensitive). */
export function listOf(raw: string): string[] {
  const seen = new Set<string>();
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => {
      const key = part.toLowerCase();
      if (!part || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** A call, referral or walk-in logged from Ops (§4). */
export function parseNewLead(form: FormData): Parsed<NewLeadBody> {
  const channel = text(form, 'channel');
  if (!(CHANNELS as readonly string[]).includes(channel)) return fail('lead_channel');
  const phone = within(text(form, 'phone'), 8, 20);
  if (!phone) return fail('lead_phone');
  const body: NewLeadBody = { channel: channel as NewLeadBody['channel'], phone };
  const name = text(form, 'name');
  if (name) {
    if (!within(name, 2, 120)) return fail('lead_name');
    body.name = name;
  }
  const email = text(form, 'email');
  if (email) {
    if (!EMAIL.test(email) || email.length > 200) return fail('lead_email');
    body.email = email;
  }
  const serviceCode = text(form, 'serviceCode');
  if (serviceCode) {
    if (!SERVICE_CODE.test(serviceCode)) return fail('lead_service');
    body.serviceCode = serviceCode;
  }
  const city = text(form, 'city');
  if (city) {
    if (!within(city, 2, 80)) return fail('lead_city');
    body.city = city;
  }
  const pincode = text(form, 'pincode');
  if (pincode) {
    if (!PINCODE.test(pincode)) return fail('lead_pincode');
    body.pincode = pincode;
  }
  const message = text(form, 'message');
  if (message) {
    if (message.length > 2000) return fail('lead_message');
    body.message = message;
  }
  return { ok: true, value: body };
}

/**
 * A move from the stage the page showed (`from`): forward, closing as lost or junk with a reason
 * (L5), or reopening. A stale `from` is caught by core-api (INVALID_TRANSITION).
 */
export function parseMove(form: FormData): Parsed<MoveBody> {
  const from = text(form, 'from');
  const status = text(form, 'status');
  if (!isStage(from) || !isStage(status) || !isMove(from, status)) return fail('lead_status');
  if (!isClosing(status)) return { ok: true, value: { status } };
  const reason = within(text(form, 'reason'), 3, 500);
  return reason ? { ok: true, value: { status, reason } } : fail('lead_reason');
}

/** Who works the lead: an agent's staff id, or nobody. */
export function parseAssignee(form: FormData): Parsed<{ agent: string | null }> {
  const agent = text(form, 'agent');
  if (!agent) return { ok: true, value: { agent: null } };
  return USER_ID.test(agent) ? { ok: true, value: { agent } } : fail('lead_agent');
}

/** A call with the customer (the first response, L4) or a note. */
export function parseActivity(form: FormData): Parsed<ActivityBody> {
  const kind = text(form, 'kind');
  const summary = within(text(form, 'summary'), 2, 4000);
  if ((kind !== 'call' && kind !== 'note') || !summary) return fail('lead_activity');
  return { ok: true, value: { kind, summary } };
}

/** L7: what presales learnt; services are codes typed with commas, like `tiling, painting`. */
export function parseQualification(form: FormData): Parsed<QualificationBody> {
  const budgetBand = text(form, 'budgetBand');
  const timeline = text(form, 'timeline');
  const propertyType = text(form, 'propertyType');
  const services = listOf(text(form, 'services').toLowerCase());
  const brief = within(text(form, 'brief'), 10, 4000);
  if (
    !oneOf(BUDGETS, budgetBand) ||
    !oneOf(TIMELINES, timeline) ||
    !oneOf(PROPERTY_TYPES, propertyType) ||
    services.length === 0 ||
    services.length > 20 ||
    !services.every((code) => SERVICE_CODE.test(code)) ||
    !brief
  ) {
    return fail('lead_qualification');
  }
  return { ok: true, value: { budgetBand, timeline, propertyType, services, brief } };
}

/** When to come back to the lead (§11): a time typed in India, after now and within 90 days. */
export function parseFollowUp(form: FormData, now: Date): Parsed<FollowUpBody> {
  const at = istToIso(text(form, 'at'));
  const note = text(form, 'note');
  const ms = at ? Date.parse(at) : NaN;
  if (!at || ms <= now.getTime() || ms > now.getTime() + FOLLOW_UP_MAX_DAYS * DAY_MS) {
    return fail('lead_follow_up');
  }
  if (note.length > 500) return fail('lead_follow_up_note');
  return { ok: true, value: note ? { at, note } : { at } };
}

/**
 * A consultation or site visit through Scheduling (§11) for the customer's account. A site visit
 * names its calendar and the site's address; a consultation finds a free colleague itself.
 */
export function parseBooking(form: FormData, now: Date): Parsed<BookingBody> {
  const type = text(form, 'type');
  const userId = text(form, 'userId');
  const startsAt = istToIso(text(form, 'startsAt'));
  const resourceId = text(form, 'resourceId');
  const locationRef = text(form, 'locationRef');
  if (type !== 'consult' && type !== 'site_visit') return fail('lead_booking');
  if (!USER_ID.test(userId)) return fail('lead_booking_customer');
  if (!startsAt || Date.parse(startsAt) <= now.getTime()) return fail('lead_booking_time');
  if (resourceId && !RESOURCE_ID.test(resourceId)) return fail('lead_booking_site');
  if (locationRef && !ADDRESS_ID.test(locationRef)) return fail('lead_booking_site');
  if (type === 'site_visit' && (!resourceId || !locationRef)) return fail('lead_booking_site');
  return {
    ok: true,
    value: {
      type,
      userId,
      startsAt,
      ...(resourceId ? { resourceId } : {}),
      ...(locationRef ? { locationRef } : {}),
    },
  };
}

/** A presales agent: who, the name the inbox shows, active or not, and the cities covered. */
export function parseAgent(form: FormData): Parsed<AgentBody> {
  const userId = text(form, 'userId');
  const name = within(text(form, 'name'), 2, 120);
  const cities = listOf(text(form, 'cities'));
  if (
    !USER_ID.test(userId) ||
    !name ||
    cities.length > 20 ||
    !cities.every((city) => within(city, 2, 80))
  ) {
    return fail('agent_form');
  }
  return { ok: true, value: { userId, name, active: form.get('active') === 'on', cities } };
}

/** A call script or quick reply, for every service or one. */
export function parseSnippet(form: FormData): Parsed<SnippetBody> {
  const kind = text(form, 'kind');
  const title = within(text(form, 'title'), 2, 120);
  const body = within(text(form, 'body'), 2, 2000);
  const serviceCode = text(form, 'serviceCode');
  if (!oneOf(SNIPPET_KINDS, kind) || !title || !body) return fail('snippet_form');
  if (serviceCode && !SERVICE_CODE.test(serviceCode)) return fail('snippet_form');
  return {
    ok: true,
    value: {
      kind,
      title,
      body,
      serviceCode: serviceCode || null,
      active: form.get('active') === 'on',
    },
  };
}

/** An instant as a `datetime-local` value in India time, to fill a form with. */
export const istLocal = (at: Date | string) =>
  new Date(new Date(at).getTime() + 330 * 60_000).toISOString().slice(0, 16);

/** A notice for a move: reopening, closing, or moving on. */
export const moveNotice = (status: LeadStatus) =>
  status === 'new' ? 'lead_reopened' : isClosing(status) ? 'lead_closed' : 'lead_moved';
