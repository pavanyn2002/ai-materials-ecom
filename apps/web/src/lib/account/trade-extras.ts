// Trade buying extras in the customer area (docs/design/trade-extras.md): an order's client and
// project labels (E1), store pickup's choice and code in words (E4), the monthly statement's month
// (E2, Q2) and scheduled reorders' forms and schedules (E3). core-api stays the authority; these
// only read forms and URLs and say things in words. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountTradeExtras } from '../../i18n/messages/lib-account-trade-extras';
import { moment, type Tone } from './format';
import { errorCode } from './messages';
import type { ShopOrder } from './orders';

type Ok<P extends keyof CoreApiPaths, M extends 'get' | 'post'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type TradeStatement = Ok<'/v1/orgs/{orgId}/trade-statement', 'get'>;
export type StatementDocument = TradeStatement['documents'][number];
export type Reorder = Ok<'/v1/reorders/{id}', 'get'>;
export type PricedReorder = Ok<'/v1/reorders/{id}/priced', 'get'>;
export type CounterPickup = NonNullable<ShopOrder['counterPickup']>;

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const REORDER_ID = new RegExp(`^rod_${ULID}$`);
export const LOCATION_ID = new RegExp(`^slo_${ULID}$`);
const VARIANT_ID = new RegExp(`^var_${ULID}$`);

/** E1: each label is the buyer's own words, at most 60 characters. */
export const LABEL_MAX = 60;
/** core-api's cap on consignments per checkout, so on locations collected from. */
export const MAX_PICKUPS = 10;
/** E3 and §2: a reorder's items, its name, its schedule's bounds. */
export const MAX_REORDER_LINES = 50;
export const MAX_REORDER_NAME = 60;
export const MAX_EVERY_WEEKS = 12;
export const MAX_DAY_OF_MONTH = 28;

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const t = (locale: Locale) => translator(locale, libAccountTradeExtras);

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

export interface Labels {
  clientLabel: string | null;
  projectLabel: string | null;
}

/** E1: the client and project from the form; an empty one clears it, a long one is refused. */
export function labelsOf(form: FormData): Parsed<Labels> {
  const clientLabel = text(form.get('clientLabel'));
  const projectLabel = text(form.get('projectLabel'));
  if (clientLabel.length > LABEL_MAX || projectLabel.length > LABEL_MAX) {
    return { ok: false, error: 'label_long' };
  }
  return {
    ok: true,
    value: { clientLabel: clientLabel || null, projectLabel: projectLabel || null },
  };
}

/** A filter from the orders page's URL: the words to find, or undefined for none. */
export const labelFilter = (value: unknown): string | undefined => {
  const words = text(value);
  return words && words.length <= LABEL_MAX ? words : undefined;
};

/** "For Mehta residence · Kitchen", or null without labels. */
export function labelText(labels: Labels, locale: Locale): string | null {
  const parts = [labels.clientLabel, labels.projectLabel].filter(Boolean);
  return parts.length > 0 ? t(locale)('labels', { labels: parts.join(' · ') }) : null;
}

/**
 * E4: the sellers' locations the buyer collects from, from a URL (one value, several, or
 * comma-separated) or a form's `getAll`: well-formed ids, once each, at most a checkout's.
 */
export function pickupIds(value: unknown): string[] {
  const values = (Array.isArray(value) ? value : [value]).filter(
    (v): v is string => typeof v === 'string',
  );
  const ids = values.flatMap((v) => v.split(',')).filter((v) => LOCATION_ID.test(v));
  return [...new Set(ids)].slice(0, MAX_PICKUPS);
}

/**
 * E4: a pickup order's code at the counter, in words; never the code itself. A ready order
 * (`dispatched`) without a code had its first one not sent; the seller sends it again.
 */
export function counterPickupText(
  pickup: CounterPickup,
  status: ShopOrder['status'],
  locale: Locale,
): string {
  const say = t(locale);
  switch (pickup.state) {
    case 'not_issued':
      return status === 'dispatched' ? say('pickupNotSent') : say('pickupPreparing');
    case 'active':
      return say('pickupActive');
    case 'locked':
      return say('pickupLocked');
    case 'picked_up':
      return pickup.pickedUpAt
        ? say('collectedOn', { when: moment(pickup.pickedUpAt) })
        : say('collected');
  }
}

/** E4: a new code while it waits at the counter, after the first, at most five per order. */
export const canAskPickupCode = (order: Pick<ShopOrder, 'status' | 'counterPickup'>) =>
  order.status === 'dispatched' &&
  order.counterPickup !== null &&
  order.counterPickup.state !== 'picked_up' &&
  order.counterPickup.state !== 'not_issued' &&
  order.counterPickup.issuesLeft > 0;

export type PickupCodeState =
  | { status: 'idle' }
  | { status: 'issued'; code: string; issuesLeft: number }
  | { status: 'error'; message: string };

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const IST_MS = 330 * 60_000;

/** Q2: the month `YYYY-MM` in IST now. */
export const istMonth = (now = new Date()) =>
  new Date(now.getTime() + IST_MS).toISOString().slice(0, 7);

/** The statement's month from the URL, or this IST month; never one after it. */
export function statementMonth(value: unknown, now = new Date()): string {
  const current = istMonth(now);
  return typeof value === 'string' && MONTH.test(value) && value <= current ? value : current;
}

/** The months a statement can be asked for here: this one and the `count - 1` before, newest first. */
export function recentMonths(now = new Date(), count = 12): string[] {
  const [year, month] = istMonth(now).split('-').map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.UTC(year, month - 1 - i, 1)).toISOString().slice(0, 7),
  );
}

/** The month select's options: the recent months, and the one asked for when it is older (L4). */
export function statementMonths(month: string, now = new Date()): string[] {
  const recent = recentMonths(now);
  return recent.includes(month) ? recent : [...recent, month];
}

const ORG_ID = new RegExp(`^org_${ULID}$`);
const MEDIA_ID = new RegExp(`^med_${ULID}$`);
export const STATEMENT_PATH = '/account/trade/statement';

/** The statement page for a month and (well-formed) business, as its address and sign-in `next`. */
export const statementPath = (month: string, org?: string | null) =>
  `${STATEMENT_PATH}?${new URLSearchParams({ month, ...(org && ORG_ID.test(org) ? { org } : {}) }).toString()}`;

/** A statement PDF's media id from a URL, or null. */
export const statementMediaId = (value: unknown): string | null =>
  typeof value === 'string' && MEDIA_ID.test(value) ? value : null;

/**
 * The roles that hold `org:money:read` (identity's roles.ts): the statement is money, so only they
 * read and download it (trade-extras.md E2).
 */
const MONEY_ROLES: ReadonlySet<string> = new Set(['owner']);

export interface TradeMembership {
  orgId: string;
  name: string;
}

export type StatementChoice =
  /** They belong to no trade business. */
  | { kind: 'none' }
  /** They own none, or asked for one they do not own: owners only. */
  | { kind: 'owners_only' }
  /** They own some, but none was asked for and the session's is not one of them. */
  | { kind: 'choose'; owned: TradeMembership[] }
  /** `active`: it is the session's already, so nothing needs switching. */
  | { kind: 'chosen'; owned: TradeMembership[]; orgId: string; active: boolean };

/**
 * E2: whose statement to show. The business asked for, which must be one the customer owns (never
 * another in its place); else the session's when they own it; else they choose. Only an explicit
 * choice may make another business the session's.
 */
export function statementChoice(
  organisations: readonly { id: string; kind: string; role: string; displayName: string }[],
  activeOrgId: string | null,
  wanted?: string | null,
): StatementChoice {
  const trade = organisations.filter((o) => o.kind === 'trade_buyer');
  if (trade.length === 0) return { kind: 'none' };
  const owned = trade
    .filter((o) => MONEY_ROLES.has(o.role))
    .map((o) => ({ orgId: o.id, name: o.displayName }));
  const chosen = owned.find((o) => o.orgId === (wanted || activeOrgId));
  if (chosen) {
    return { kind: 'chosen', owned, orgId: chosen.orgId, active: chosen.orgId === activeOrgId };
  }
  return wanted || owned.length === 0 ? { kind: 'owners_only' } : { kind: 'choose', owned };
}

export type StatementPdf =
  { kind: 'ready'; url: string } | { kind: 'pending' } | { kind: 'failed'; error: string };

/**
 * E2: the statement PDF as Media answers for it: its link once rendered; still rendering only while
 * the file is there without one; anything else (refused, gone, failed to render) an error code.
 */
export function statementPdf(read: {
  data?: { status: string; url: string | null } | undefined;
  error?: unknown;
}): StatementPdf {
  const file = read.data;
  if (!file) return { kind: 'failed', error: errorCode(read.error) };
  if (file.status === 'failed') return { kind: 'failed', error: 'statement_pdf_failed' };
  return file.url ? { kind: 'ready', url: file.url } : { kind: 'pending' };
}

/** "October 2026". */
export const monthText = (month: string) =>
  new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

/** CGST, SGST and IGST together. */
export const gstOf = (t: Pick<TradeStatement['totals'], 'cgstPaise' | 'sgstPaise' | 'igstPaise'>) =>
  BigInt(t.cgstPaise) + BigInt(t.sgstPaise) + BigInt(t.igstPaise);

/** E2: a document's amounts as the statement counts them: a credit note's subtract, a debit
 * note's (FG-05) add. */
export function signedAmounts(doc: StatementDocument) {
  const sign = doc.kind === 'credit_note' ? -1n : 1n;
  return {
    taxablePaise: sign * BigInt(doc.taxablePaise),
    gstPaise: sign * gstOf(doc),
    totalPaise: sign * BigInt(doc.totalPaise),
  };
}

const REORDER_TONE: Record<Reorder['status'], Tone> = {
  active: 'safe',
  paused: 'waiting',
  ended: 'neutral',
};

/** A reorder's state in words, and its tone. */
export const reorderStatus = (
  status: Reorder['status'],
  locale: Locale,
): { label: string; tone: Tone } => ({
  label: t(locale)(`reorder.${status}`),
  tone: REORDER_TONE[status],
});

/** "5th": English writes the day as an ordinal; Hindi and Kannada say "5" before their word. */
const ordinal = (n: number, locale: Locale) => {
  if (locale !== 'en') return String(n);
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
};

/** "Every week", "Every 3 weeks" or "Monthly, on the 5th". */
export function scheduleText(schedule: Reorder['schedule'], locale: Locale): string {
  if (schedule.cadence === 'monthly') {
    return t(locale)('monthly', { day: ordinal(schedule.dayOfMonth ?? 1, locale) });
  }
  return t(locale)('weekly', { weeks: schedule.everyWeeks ?? 1 });
}

export type ScheduleBody =
  { cadence: 'weeks'; everyWeeks: number } | { cadence: 'monthly'; dayOfMonth: number };

const whole = (value: unknown, min: number, max: number) => {
  const n = Number(text(value));
  return Number.isInteger(n) && n >= min && n <= max && text(value) !== '' ? n : null;
};

/** E3: a reorder's name and schedule from its form. */
export function reorderForm(form: FormData): Parsed<{ name: string; schedule: ScheduleBody }> {
  const name = text(form.get('name'));
  if (name.length < 1 || name.length > MAX_REORDER_NAME)
    return { ok: false, error: 'reorder_name' };
  if (form.get('cadence') === 'monthly') {
    const dayOfMonth = whole(form.get('dayOfMonth'), 1, MAX_DAY_OF_MONTH);
    if (dayOfMonth === null) return { ok: false, error: 'reorder_schedule' };
    return { ok: true, value: { name, schedule: { cadence: 'monthly', dayOfMonth } } };
  }
  const everyWeeks = whole(form.get('everyWeeks'), 1, MAX_EVERY_WEEKS);
  if (everyWeeks === null) return { ok: false, error: 'reorder_schedule' };
  return { ok: true, value: { name, schedule: { cadence: 'weeks', everyWeeks } } };
}

/** The items the cart refused, for the URL: their variant ids only. */
export const skippedVariantsParam = (skipped: readonly { variantId: string }[]) =>
  skipped
    .map((s) => s.variantId)
    .filter((id) => VARIANT_ID.test(id))
    .join(',');

/** The skipped items from the URL: well-formed ids only, at most a reorder's lines. */
export const readSkippedVariants = (value: unknown): string[] =>
  text(value)
    .split(',')
    .filter((id) => VARIANT_ID.test(id))
    .slice(0, MAX_REORDER_LINES);
