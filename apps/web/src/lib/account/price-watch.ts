// Price watch and the price-variation term on the buying side (docs/design/price-watch.md W1–W3,
// V1–V3; TP-07): the watch form's reader, an index point, an alert and a term's line in words.
// core-api works out every figure; these only read a form and say what it answered. Pure.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountPriceWatch } from '../../i18n/messages/lib-account-price-watch';
import { rupees } from './format';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type HistoryView = Ok<'/v1/commerce/price-history', 'get'>;
export type Point = HistoryView['points'][number];
export type WatchesView = Ok<'/v1/price-watches', 'get'>;
export type AlertView = WatchesView['alerts'][number];
export type TermsView = Ok<'/v1/projects/{projectId}/price-term', 'get'>;
export type TermView = TermsView['terms'][number];
export type TermLineView = TermView['lines'][number];

export const VARIANT_ID = /^var_[0-9A-HJKMNP-TV-Z]{26}$/;
export const WATCH_ID = /^pwt_[0-9A-HJKMNP-TV-Z]{26}$/;
export const ALERT_ID = /^pwa_[0-9A-HJKMNP-TV-Z]{26}$/;

const t = (locale: Locale) => translator(locale, libAccountPriceWatch);
const percent = (bps: number) =>
  (Math.abs(bps) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });

export const WATCH_NOTICES = ['started', 'stopped', 'exists', 'limit', 'read', 'failed'] as const;
export type WatchNotice = (typeof WATCH_NOTICES)[number];
export const watchNotice = (value: string | undefined): WatchNotice | null =>
  (WATCH_NOTICES as readonly string[]).includes(value ?? '') ? (value as WatchNotice) : null;
export function watchNoticeOf(code: string | undefined): WatchNotice {
  if (code === 'WATCH_EXISTS') return 'exists';
  if (code === 'WATCH_LIMIT') return 'limit';
  return 'failed';
}

type FormLike = { get(name: string): FormDataEntryValue | null };

/** The watch form: the variant, the city, the threshold in percent and an optional note. */
export function watchFrom(
  form: FormLike,
): { variantId: string; city: string; thresholdBps: number; label?: string } | null {
  const variantId = String(form.get('variantId') ?? '');
  const city = String(form.get('city') ?? '').trim();
  const pct = Number(String(form.get('threshold') ?? '').trim());
  const label = String(form.get('label') ?? '').trim();
  if (!VARIANT_ID.test(variantId) || city.length < 2 || city.length > 100) return null;
  if (!Number.isFinite(pct) || pct < 1 || pct > 50) return null;
  if (label.length > 120) return null;
  return {
    variantId,
    city,
    thresholdBps: Math.round(pct * 100),
    ...(label ? { label } : {}),
  };
}

/** One week of the index; a withheld week says so and shows no price (W1). */
export const pointText = (p: Point, locale: Locale): string =>
  p.shown && p.medianPaise
    ? t(locale)('point', { week: p.week, price: rupees(p.medianPaise), orders: p.orders })
    : t(locale)('withheld', { week: p.week });

/** An alert: the week, the direction and size of the move, from and to. */
export const alertText = (a: AlertView, locale: Locale): string =>
  t(locale)('alert', {
    week: a.week,
    direction: a.changeBps >= 0 ? 'up' : 'down',
    percent: percent(a.changeBps),
    from: rupees(a.fromPaise),
    to: rupees(a.toPaise),
  });

/** A term's line: what is fixed, the index now and its variation in words (V2). */
export function termLineText(
  line: TermLineView,
  bandBps: number,
  locale: Locale,
): { fixed: string; index: string; variation: string | null } {
  const say = t(locale);
  const fixed = say('termLine', {
    label: line.label,
    quantity: line.quantity,
    unit: line.unit,
    base: rupees(line.basePaise),
    band: percent(bandBps),
  });
  const index =
    line.indexPaise && line.indexWeek
      ? say('termIndex', { price: rupees(line.indexPaise), week: line.indexWeek })
      : say('termNoIndex');
  if (!line.variation) return { fixed, index, variation: null };
  const total = BigInt(line.variation.totalPaise);
  const variation =
    total === 0n
      ? say('termInside')
      : total > 0n
        ? say('termOwedVendor', { amount: rupees(String(total)) })
        : say('termOwedYou', { amount: rupees(String(-total)) });
  return { fixed, index, variation };
}

/** The term's total in words; null when nothing has moved beyond the band. */
export function termTotalText(term: TermView, locale: Locale): string | null {
  const total = BigInt(term.totalPaise);
  if (total === 0n) return null;
  return total > 0n
    ? t(locale)('termTotalVendor', { amount: rupees(String(total)) })
    : t(locale)('termTotalYou', { amount: rupees(String(-total)) });
}
