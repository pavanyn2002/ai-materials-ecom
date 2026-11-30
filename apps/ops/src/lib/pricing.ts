// Pricing configuration as Ops read and type it (pricing.md §2, §5; templates.md §4): rates in
// basis points shown as percentages, amounts in paise shown as rupees, and form input checked
// before core-api sees it. Configuration is append-only and effective-dated (I4): a form adds a
// new version from a date, never edits one. Pure: unit-tested.
import { gstRate, paiseFromRupees, rupees } from './money';

/** core-api's scope pattern for rules and trade tiers. */
export const SCOPE = /^(default|(category|service|party):[A-Za-z0-9_.-]{1,64})$/;
export const HSN_SAC = /^\d{2,8}$/;
export const TIER = /^[a-z][a-z0-9_]{1,31}$/;
export const WORK_ITEM_ID = /^wki_[0-9A-HJKMNP-TV-Z]{26}$/;
export const RATE_CARD_ID = /^rcd_[0-9A-HJKMNP-TV-Z]{26}$/;
/** The setting holding the GST rates in force (R2-73); core-api checks a rate against it. */
export const GST_RATES_KEY = 'tax.gst.allowed_rates_bps';

/** A percentage from basis points: 1000 → "10%", 250 → "2.5%", 5 → "0.05%". */
export const percent = (bps: number): string => gstRate(bps);

/**
 * A percentage typed by a person ("10", "2.5", "0.05 %") as whole basis points; null when it is
 * not 0 to 100 with at most two decimals.
 */
export function bpsFromPercent(input: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(input.replace(/[%\s]/g, ''));
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bps <= 10_000 ? bps : null;
}

/** Rupees as paise, where zero is allowed (a payee's gross so far this year). */
export function paiseOrZero(input: string): string | null {
  const clean = input.trim();
  if (/^(?:₹|rs\.?)?\s*0+(?:\.0{1,2})?$/i.test(clean)) return '0';
  return paiseFromRupees(clean);
}

/** What a rule charges: its percentage, or its fixed fee in rupees. */
export const ruleCharge = (rule: { rateBps: number | null; amountPaise: string | null }) =>
  rule.amountPaise !== null ? `${rupees(rule.amountPaise)} fixed` : percent(rule.rateBps ?? 0);

const IST_OFFSET = '+05:30';
const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
/** core-api allows a minute of clock skew before calling a date past. */
const SKEW_MS = 60_000;

export type Effective = { ok: true; iso: string } | { ok: false };

/**
 * When a new version takes effect, from a `datetime-local` value read as India time; empty
 * means now. Refused when it is not a real date and time, or when it is in the past (past
 * prices never change, I4).
 */
export function effectiveFrom(input: string, now: Date): Effective {
  const value = input.trim();
  if (value === '') return { ok: true, iso: now.toISOString() };
  const match = LOCAL_DATE_TIME.exec(value);
  if (!match) return { ok: false };
  const [, year, month, day, hour, minute] = match.map(Number) as number[];
  const at = new Date(`${value}:00${IST_OFFSET}`);
  // A date that rolled over (31 February) is not the date typed.
  const ist = new Date(at.getTime() + 330 * 60_000);
  const real =
    ist.getUTCFullYear() === year &&
    ist.getUTCMonth() + 1 === month &&
    ist.getUTCDate() === day &&
    ist.getUTCHours() === hour &&
    ist.getUTCMinutes() === minute;
  if (!real || at.getTime() < now.getTime() - SKEW_MS) return { ok: false };
  return { ok: true, iso: at.toISOString() };
}

export type EffectiveState = 'scheduled' | 'in_force' | 'superseded';

/**
 * Where each version stands at `now`, per key (kind and scope, a code, a tier and scope): later
 * than now is scheduled; the latest at or before now is in force; older ones are superseded.
 */
export function effectiveStates<T extends { effectiveFrom: string }>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  now: Date,
): EffectiveState[] {
  const latestInForce = new Map<string, number>();
  for (const row of rows) {
    const at = Date.parse(row.effectiveFrom);
    if (at > now.getTime()) continue;
    const key = keyOf(row);
    if (at > (latestInForce.get(key) ?? -Infinity)) latestInForce.set(key, at);
  }
  return rows.map((row) => {
    const at = Date.parse(row.effectiveFrom);
    if (at > now.getTime()) return 'scheduled';
    return latestInForce.get(keyOf(row)) === at ? 'in_force' : 'superseded';
  });
}

export const STATE_LABEL: Record<EffectiveState, string> = {
  scheduled: 'Scheduled',
  in_force: 'In force',
  superseded: 'Superseded',
};

type Parsed<T> = { ok: true; body: T } | { ok: false };

export interface RuleBody {
  kind: 'commission' | 'platform_fee';
  scope: string;
  rateBps?: number;
  amountPaise?: string;
  effectiveFrom: string;
}

/**
 * A new commission or platform-fee version. Commission is a percentage; a platform fee is a
 * percentage or a fixed amount, never both.
 */
export function parseRule(
  fields: { kind: string; scope: string; percent: string; amount: string; effectiveFrom: string },
  now: Date,
): Parsed<RuleBody> {
  const kind = fields.kind;
  const scope = fields.scope.trim();
  const hasPercent = fields.percent.trim() !== '';
  const hasAmount = fields.amount.trim() !== '';
  const when = effectiveFrom(fields.effectiveFrom, now);
  if ((kind !== 'commission' && kind !== 'platform_fee') || !SCOPE.test(scope) || !when.ok) {
    return { ok: false };
  }
  if (hasPercent === hasAmount || (kind === 'commission' && hasAmount)) return { ok: false };
  if (hasPercent) {
    const rateBps = bpsFromPercent(fields.percent);
    return rateBps === null
      ? { ok: false }
      : { ok: true, body: { kind, scope, rateBps, effectiveFrom: when.iso } };
  }
  const amountPaise = paiseFromRupees(fields.amount);
  return amountPaise === null
    ? { ok: false }
    : { ok: true, body: { kind, scope, amountPaise, effectiveFrom: when.iso } };
}

/**
 * A new GST rate for an HSN or SAC code: whole basis points, 0 to 100%. Which rates are in force
 * from its date is a setting core-api checks (GST_RATE_NOT_ALLOWED).
 */
export function parseTaxRate(
  fields: { code: string; rateBps: string; effectiveFrom: string },
  now: Date,
): Parsed<{ code: string; rateBps: number; effectiveFrom: string }> {
  const code = fields.code.trim();
  const rateBps = Number(fields.rateBps);
  const when = effectiveFrom(fields.effectiveFrom, now);
  const rate = /^\d{1,5}$/.test(fields.rateBps.trim()) && rateBps <= 10_000;
  if (!HSN_SAC.test(code) || !rate || !when.ok) {
    return { ok: false };
  }
  return { ok: true, body: { code, rateBps, effectiveFrom: when.iso } };
}

/** A new trade-tier discount. */
export function parseTradeTier(
  fields: { tier: string; scope: string; percent: string; effectiveFrom: string },
  now: Date,
): Parsed<{ tier: string; scope: string; discountBps: number; effectiveFrom: string }> {
  const tier = fields.tier.trim().toLowerCase();
  const scope = fields.scope.trim();
  const discountBps = bpsFromPercent(fields.percent);
  const when = effectiveFrom(fields.effectiveFrom, now);
  if (!TIER.test(tier) || !SCOPE.test(scope) || discountBps === null || !when.ok) {
    return { ok: false };
  }
  return { ok: true, body: { tier, scope, discountBps, effectiveFrom: when.iso } };
}

/**
 * A tier by volume (trade-extras.md E5): the 90-day paid goods spend, typed in rupees, that moves
 * a business up to the tier; sent as paise above zero.
 */
export function parseVolumeRule(
  fields: { tier: string; minSpend: string; effectiveFrom: string },
  now: Date,
): Parsed<{ tier: string; minSpendPaise: string; effectiveFrom: string }> {
  const tier = fields.tier.trim().toLowerCase();
  const minSpendPaise = paiseFromRupees(fields.minSpend);
  const when = effectiveFrom(fields.effectiveFrom, now);
  if (!TIER.test(tier) || minSpendPaise === null || !when.ok) return { ok: false };
  return { ok: true, body: { tier, minSpendPaise, effectiveFrom: when.iso } };
}

export interface PreviewBody {
  scopes: string[];
  sacCode: string;
  lineAmountsPaise: string[];
  gstClassification: 'registered' | 'unregistered';
  interstate: boolean;
  payee: { hasPan: boolean; individualOrHuf: boolean; grossThisYearPaise: string };
}

const MAX_SCOPES = 5;
const MAX_LINES = 200;
const list = (text: string, separator: RegExp) =>
  text
    .split(separator)
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * The preview form ("what would this cost"): scopes most specific first, line amounts in rupees
 * one per line or comma-separated, and the payee's facts.
 */
export function parsePreview(fields: {
  scopes: string;
  sacCode: string;
  lines: string;
  classification: string;
  interstate: boolean;
  hasPan: boolean;
  individualOrHuf: boolean;
  grossThisYear: string;
}): Parsed<PreviewBody> {
  const scopes = list(fields.scopes, /[,\s]+/);
  // Rupee amounts may carry Indian grouping commas, so lines split on newlines and semicolons.
  const lines = list(fields.lines, /[\n;]+/).map(paiseFromRupees);
  const gross = paiseOrZero(fields.grossThisYear || '0');
  const classification = fields.classification;
  const valid =
    scopes.length >= 1 &&
    scopes.length <= MAX_SCOPES &&
    scopes.every((s) => SCOPE.test(s)) &&
    HSN_SAC.test(fields.sacCode.trim()) &&
    lines.length >= 1 &&
    lines.length <= MAX_LINES &&
    lines.every((l) => l !== null) &&
    gross !== null &&
    (classification === 'registered' || classification === 'unregistered');
  if (!valid) return { ok: false };
  return {
    ok: true,
    body: {
      scopes,
      sacCode: fields.sacCode.trim(),
      lineAmountsPaise: lines as string[],
      gstClassification: classification,
      interstate: fields.interstate,
      payee: {
        hasPan: fields.hasPan,
        individualOrHuf: fields.individualOrHuf,
        grossThisYearPaise: gross,
      },
    },
  };
}

/** The preview's quote and release lines Ops read, in order, labelled. */
const QUOTE_LINES: [string, string][] = [
  ['taxablePaise', 'Taxable value (or service value)'],
  ['gstPaise', 'GST on the service'],
  ['cgstPaise', 'of which CGST'],
  ['sgstPaise', 'of which SGST'],
  ['igstPaise', 'of which IGST'],
  ['totalPaise', 'Customer pays for the service'],
  ['feePaise', 'Platform fee'],
  ['feeGstPaise', 'GST on the platform fee'],
];
const RELEASE_LINES: [string, string][] = [
  ['supplyPaise', 'Supply released to the payee'],
  ['gst95Paise', 'GST under s.9(5), paid by the platform'],
  ['commissionPaise', 'Commission'],
  ['commissionGstPaise', 'GST on commission'],
  ['tdsPaise', 'TDS'],
  ['tcsCgstPaise', 'TCS (CGST)'],
  ['tcsSgstPaise', 'TCS (SGST)'],
  ['tcsIgstPaise', 'TCS (IGST)'],
  ['platformFeePaise', 'Platform fee'],
  ['platformFeeGstPaise', 'GST on the platform fee'],
  ['releasablePaise', 'Released from the hold'],
  ['payeeNetPaise', 'Payee receives'],
];

const PAISE = /^\d{1,15}$/;

function lines(record: Record<string, unknown>, labels: [string, string][]) {
  return labels.flatMap(([key, label]) => {
    const value = record[key];
    return typeof value === 'string' && PAISE.test(value) ? [{ label, value: rupees(value) }] : [];
  });
}

/** The preview response as labelled rupee lines; unknown or malformed fields are left out. */
export function previewLines(result: {
  quote: Record<string, unknown>;
  release: Record<string, unknown>;
}) {
  const nested = (value: unknown) =>
    value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  // The quote carries its fee as `fee`, the release its breakdown as `breakdown`.
  const release = result.release;
  const breakdown = nested(release.breakdown);
  return {
    quote: lines({ ...result.quote, ...nested(result.quote.fee) }, QUOTE_LINES),
    release: lines({ ...breakdown, ...release }, RELEASE_LINES),
    tdsExempt: breakdown.tdsExemptReason === 'below_5_lakh_individual',
  };
}

/** A rate on a card: rupees typed, as paise up to core-api's 12 digits. */
export function parseRate(
  fields: { workItemId: string; rate: string; effectiveFrom: string },
  now: Date,
): Parsed<{ workItemId: string; ratePaise: string; effectiveFrom: string }> {
  const workItemId = fields.workItemId.trim();
  const ratePaise = paiseFromRupees(fields.rate);
  const when = effectiveFrom(fields.effectiveFrom, now);
  if (!WORK_ITEM_ID.test(workItemId) || !ratePaise || ratePaise.length > 12 || !when.ok) {
    return { ok: false };
  }
  return { ok: true, body: { workItemId, ratePaise, effectiveFrom: when.iso } };
}

/** The resolver's work items: one or more ids, comma- or space-separated, up to 100. */
export function parseWorkItemIds(input: string): string[] | null {
  const ids = [...new Set(list(input, /[,\s]+/))];
  if (ids.length === 0 || ids.length > 100 || !ids.every((id) => WORK_ITEM_ID.test(id))) {
    return null;
  }
  return ids;
}
