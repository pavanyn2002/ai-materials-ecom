// A seller's insights (docs/design/seller-analytics.md, R1-31): the period it chooses (A6, Q8),
// shares from core-api's basis points, the funnel from shelf to order, a price's standing against
// the other sellers of the item in its city in words (Q4), GST state names (Q6), and the daily
// chart's bars. Every count and amount is core-api's; this only says them. Pure: unit-tested.
import { gstStateList } from '@platform/contracts/gst-states';
import { istDate } from './csv';
import { count, rupees } from './format';
import type { InsightSalesView, InsightsView } from './types';

/** A6: whole IST days, at most 92 of them, ending today at the latest. */
export const MAX_PERIOD_DAYS = 92;
/** Q8: the week ending today, with 28 and 90 days a link away. */
export const DEFAULT_PERIOD_DAYS = 7;
export const PRESET_DAYS = [7, 28, 90] as const;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** `day` moved by `n` days, both `YYYY-MM-DD`. */
export const addDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Today in India, `YYYY-MM-DD`: the last day a period may end on. */
export const istToday = (now: Date = new Date()): string => istDate(now.toISOString());

/** A real calendar day: 2026-02-30 and 2026-13-01 are not. */
const validDay = (value: string) =>
  DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && addDays(value, 0) === value;

/** Days from `from` to `to`, both counted. */
export const periodLength = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;

export interface Period {
  from: string;
  to: string;
  length: number;
  /** 7, 28 or 90 when the period is that many days ending today. */
  preset: number | null;
}

/** The period to read, or why not, with what was typed so the form can show it again. */
export type PeriodChoice = { period: Period } | { error: string; from: string; to: string };

type Param = string | string[] | undefined;
const first = (value: Param): string | undefined =>
  (Array.isArray(value) ? value[0] : value)?.trim() || undefined;

function checked(from: string, to: string, today: string): PeriodChoice {
  const refuse = (error: string) => ({ error, from, to });
  if (!validDay(from) || !validDay(to)) return refuse('Give each day as a date, like 2026-10-18.');
  if (from > to) return refuse('The first day is after the last day; swap them.');
  if (to > today) return refuse('The period cannot end after today.');
  const length = periodLength(from, to);
  if (length > MAX_PERIOD_DAYS) {
    return refuse(`Choose at most ${MAX_PERIOD_DAYS} days; these are ${count(length)}.`);
  }
  const preset =
    to === today && (PRESET_DAYS as readonly number[]).includes(length) ? length : null;
  return { period: { from, to, length, preset } };
}

/**
 * The period from the page's query (A6), checked before core-api is asked: `from` and `to` from
 * the form, else `days` ending today from a preset link, else the week ending today (Q8).
 */
export function periodOf(
  params: { from?: Param; to?: Param; days?: Param },
  today: string,
): PeriodChoice {
  const from = first(params.from);
  const to = first(params.to);
  if (from || to) {
    if (!from || !to) {
      return { error: 'Choose both the first and the last day.', from: from ?? '', to: to ?? '' };
    }
    return checked(from, to, today);
  }
  const days = first(params.days);
  const n = days === undefined ? DEFAULT_PERIOD_DAYS : /^\d{1,3}$/.test(days) ? Number(days) : 0;
  if (n < 1 || n > MAX_PERIOD_DAYS) {
    return { error: `Choose a period of 1 to ${MAX_PERIOD_DAYS} days.`, from: '', to: '' };
  }
  return checked(addDays(today, -(n - 1)), today, today);
}

/** The page's own address for a period: a preset as `?days=`, any other as `?from=&to=`. */
export const periodHref = (period: Period): string =>
  period.preset
    ? `/insights?days=${period.preset}`
    : `/insights?from=${period.from}&to=${period.to}`;

const dayFormat = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-IN', { ...options, timeZone: 'UTC' });
const SHORT = dayFormat({ day: 'numeric', month: 'short' });
const LONG = dayFormat({ day: 'numeric', month: 'short', year: 'numeric' });
const at = (day: string) => new Date(`${day}T00:00:00Z`);

/** "12 Oct", for a day `YYYY-MM-DD`. */
export const shortDay = (day: string): string => SHORT.format(at(day));

/** "12 Oct – 18 Oct 2026"; across a year "28 Dec 2025 – 3 Jan 2026"; one day "18 Oct 2026". */
export function periodText(from: string, to: string): string {
  if (from === to) return LONG.format(at(to));
  const head = from.slice(0, 4) === to.slice(0, 4) ? shortDay(from) : LONG.format(at(from));
  return `${head} – ${LONG.format(at(to))}`;
}

/** Basis points as a percentage, exactly: 1250 → "12.5%", 33 → "0.33%"; none → null. */
export function percentText(bps: number | null | undefined): string | null {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return null;
  const abs = Math.abs(Math.round(bps));
  const fraction = String(abs % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return `${bps < 0 ? '−' : ''}${count(Math.trunc(abs / 100))}${fraction ? `.${fraction}` : ''}%`;
}

/** A part of a whole in basis points, as core-api counts them; null when there is no whole. */
export const shareBps = (part: number, whole: number): number | null =>
  whole > 0 ? Math.round((part * 10_000) / whole) : null;

// ── The funnel: from a category page to an order ──────────────────────────────────────────

type Totals = InsightsView['totals'];

export interface FunnelRow {
  key: 'listed' | 'searched' | 'viewed' | 'shown' | 'carted' | 'orders';
  label: string;
  note: string;
  count: number;
  /** This step against the one it follows, in words; null where that means nothing. */
  share: string | null;
  /** The bar's length, in percent of the largest step. */
  width: number;
}

const STEPS: readonly Omit<FunnelRow, 'count' | 'share' | 'width'>[] = [
  { key: 'listed', label: 'Listed', note: 'Times your products were on category pages' },
  { key: 'searched', label: 'In searches', note: 'Times they came up in search results' },
  {
    key: 'viewed',
    label: 'Product page views',
    note: 'Views of their pages, shared with other sellers of the same product',
  },
  { key: 'shown', label: 'Your offer shown', note: 'Views where your offer was shown first' },
  { key: 'carted', label: 'Added to cart', note: 'Adds to a cart naming your offer' },
  { key: 'orders', label: 'Ordered', note: 'Your orders paid in these days' },
];

/**
 * A share only when the step is part of the one before it (a count above its base is not); `bps`
 * when core-api gave it, even as null, else counted here.
 */
const shareOf = (part: number, whole: number, of: string, bps?: number | null) => {
  const given = bps === undefined ? shareBps(part, whole) : bps;
  const value = whole > 0 && part <= whole ? percentText(given) : null;
  return value ? `${value} of ${of}` : null;
};

/** The six steps with their counts, shares and bar lengths (Q3: conversion is core-api's). */
export function funnelRows(totals: Totals): FunnelRow[] {
  const counts: Record<FunnelRow['key'], number> = {
    listed: totals.listed,
    searched: totals.searched,
    viewed: totals.viewed,
    shown: totals.shown,
    carted: totals.carted,
    orders: totals.orders,
  };
  const shares: Record<FunnelRow['key'], string | null> = {
    listed: null,
    searched: null,
    viewed: null,
    shown: shareOf(totals.shown, totals.viewed, 'page views'),
    carted: shareOf(totals.carted, totals.shown, 'views with your offer'),
    orders: shareOf(totals.orders, totals.shown, 'views with your offer', totals.conversionBps),
  };
  const max = Math.max(0, ...Object.values(counts));
  return STEPS.map((step) => {
    const n = counts[step.key];
    const width = max === 0 || n <= 0 ? 0 : Math.max(1, Math.round((n / max) * 1000) / 10);
    return { ...step, count: n, share: shares[step.key], width };
  });
}

/** Whether shoppers met the seller at all in the period: else each section says so in words. */
export const anyActivity = (totals: Totals): boolean =>
  [totals.listed, totals.searched, totals.viewed, totals.shown, totals.carted, totals.orders].some(
    (n) => n > 0,
  );

// ── Prices against the other sellers of the item in the same city (Q4) ───────────────────

export type PriceView = InsightsView['prices'][number];

export interface Standing {
  text: string;
  /** safe: lowest or alone; you: above the lowest, the seller's to act on. */
  tone: 'safe' | 'you';
}

/** Where an offer's price stands, in words; another seller is never named. */
export function priceStanding(
  price: Pick<PriceView, 'city' | 'pricePaise' | 'lowestOtherPaise' | 'otherSellers' | 'gapBps'>,
): Standing {
  if (price.lowestOtherPaise === null || price.otherSellers === 0) {
    return { text: `Only seller in ${price.city}`, tone: 'safe' };
  }
  const gap = BigInt(price.pricePaise) - BigInt(price.lowestOtherPaise);
  if (gap < 0n) return { text: `Lowest in ${price.city}`, tone: 'safe' };
  if (gap === 0n) return { text: `Level with the lowest in ${price.city}`, tone: 'safe' };
  const pct = percentText(price.gapBps);
  return {
    text: pct ? `${rupees(gap)} (${pct}) above the lowest` : `${rupees(gap)} above the lowest`,
    tone: 'you',
  };
}

// ── Places (Q6): orders go to a delivery state and city ───────────────────────────────────

const STATES = gstStateList();

/** "Karnataka" for 29 (or KA), from the GST state list (§4.1); an unknown code is said as one. */
export const stateName = (code: string): string => STATES.name(code) ?? `State code ${code}`;

export const areaKey = (area: { stateCode: string; city: string }): string =>
  `${area.stateCode}|${area.city}`;

// ── Money: owners only (A2) ───────────────────────────────────────────────────────────────

type SalesTotals = InsightSalesView['totals'];

export interface MoneyLine {
  label: string;
  value: string;
}

/** Net sales and what led to it, exactly from core-api's paise: cancellations and refunds take off. */
export function salesFigures(totals: SalesTotals): { net: string; lines: MoneyLine[] } {
  const less = (paise: string) => rupees(-BigInt(paise));
  return {
    net: rupees(totals.netPaise),
    lines: [
      { label: 'goods with GST ordered', value: rupees(totals.grossPaise) },
      { label: 'cancelled', value: less(totals.cancelledPaise) },
      { label: 'refunded', value: less(totals.refundedPaise) },
    ],
  };
}

// ── The daily chart: one column per day, scaled to the row's busiest day ─────────────────

/** A day with something in it is never drawn thinner than this, in px. */
export const MIN_BAR_PX = 2;
/** The rounded end of a column, in px; the baseline end stays square. */
export const BAR_RADIUS_PX = 4;

export interface DayBar {
  day: string;
  value: number;
  /** The day's whole band (its hover target), in percent of the chart's width. */
  slotX: number;
  slotWidth: number;
  /** The column's left edge and width, in percent of the chart's width. */
  x: number;
  width: number;
  /** In px, up from the baseline. */
  height: number;
  radius: number;
}

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

/** How much of a day's band its column fills: air between columns, more of it on short periods. */
export const barFraction = (days: number): number => (days <= 14 ? 0.42 : days <= 45 ? 0.6 : 0.7);

/** Columns across the chart's width, each scaled to the largest value; nothing drawn for none. */
export function dayBars(
  points: readonly { day: string; value: number }[],
  height: number,
): { max: number; bars: DayBar[] } {
  const max = Math.max(0, ...points.map((p) => p.value));
  const band = points.length > 0 ? 100 / points.length : 0;
  const width = band * barFraction(points.length);
  const bars = points.map((p, i) => {
    const h =
      max <= 0 || p.value <= 0 ? 0 : Math.max(MIN_BAR_PX, round((p.value / max) * height, 1));
    return {
      day: p.day,
      value: p.value,
      slotX: round(i * band, 3),
      slotWidth: round(band, 3),
      x: round(i * band + (band - width) / 2, 3),
      width: round(width, 3),
      height: h,
      radius: Math.min(BAR_RADIUS_PX, h / 2),
    };
  });
  return { max, bars };
}

/** What a chart row shows, for screen readers: the total and the busiest day. */
export function chartSummary(
  points: readonly { day: string; value: number }[],
  what: string,
): string {
  if (points.length === 0) return `No days to show ${what} for.`;
  const span = `${shortDay(points[0]!.day)} to ${shortDay(points[points.length - 1]!.day)}`;
  const total = points.reduce((sum, p) => sum + p.value, 0);
  if (total === 0) return `No ${what} from ${span}.`;
  const busiest = points.reduce((top, p) => (p.value > top.value ? p : top));
  return `${count(total)} ${what} from ${span}; the most, ${count(busiest.value)}, on ${shortDay(busiest.day)}.`;
}
