// Labour hiring's rules (docs/design/labour-hiring.md): the words each record uses, a worker's
// identity document (its last four characters only, L2), dates and windows, how a day rate is
// chosen, and how the roster's workers are ranked against a need. Pure, so tested without a
// database. Nothing here is a statutory number: those are settings (L4), read by `terms.ts`.
import { AppError, stateMachine } from '@platform/kernel';

export const WORKER_LEVELS = ['unskilled', 'semi_skilled', 'skilled', 'highly_skilled'] as const;
export type WorkerLevel = (typeof WORKER_LEVELS)[number];
const LEVEL_RANK: Readonly<Record<WorkerLevel, number>> = {
  unskilled: 0,
  semi_skilled: 1,
  skilled: 2,
  highly_skilled: 3,
};
export const levelRank = (level: WorkerLevel): number => LEVEL_RANK[level];

export const PROFILE_KINDS = ['worker', 'contractor'] as const;
export type ProfileKind = (typeof PROFILE_KINDS)[number];
export const PROFILE_STATUSES = ['active', 'archived'] as const;
export type ProfileStatus = (typeof PROFILE_STATUSES)[number];

/** The documents a business may note as seen; a kind and four characters, never the number (L2). */
export const DOCUMENT_TYPES = [
  'aadhaar',
  'pan',
  'voter_id',
  'driving_licence',
  'passport',
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const NEED_STATUSES = ['open', 'filled', 'cancelled'] as const;
export type NeedStatus = (typeof NEED_STATUSES)[number];
/** A need fills with its last place and opens again when a hire ends; cancelled is final. */
export const NEED = stateMachine<NeedStatus>('labour_need', {
  open: ['filled', 'cancelled'],
  filled: ['open', 'cancelled'],
  cancelled: [],
});

export const HIRE_STATUSES = ['active', 'ended'] as const;
export type HireStatus = (typeof HIRE_STATUSES)[number];
export const RATE_SOURCES = ['agreed', 'need', 'profile'] as const;
export type RateSource = (typeof RATE_SOURCES)[number];

export const RUN_STATUSES = ['draft', 'approved', 'paid', 'void'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
/** A draft is approved or voided; an approved run is paid when its last line is. Never edited. */
export const WAGE_RUN = stateMachine<RunStatus>('labour_wage_run', {
  draft: ['approved', 'void'],
  approved: ['paid'],
  paid: [],
  void: [],
});
export const LINE_STATUSES = [
  'pending',
  'awaiting_payment',
  'handed_off',
  'paid',
  'failed',
] as const;
export type LineStatus = (typeof LINE_STATUSES)[number];
export const PAYOUT_MODES = ['record', 'platform'] as const;
export type PayoutMode = (typeof PAYOUT_MODES)[number];
export const ENFORCEMENTS = ['off', 'warn', 'refuse'] as const;
export type Enforcement = (typeof ENFORCEMENTS)[number];

/** The shape checks of the words a business types. */
export const CITY_SLUG = /^[a-z]+(-[a-z]+)*$/;
const SKILL = /^[a-z0-9][a-z0-9 &/+.-]{0,39}$/;
const LAST4 = /^[A-Z0-9]{4}$/;
export const SITE_LABEL_MAX = 160;
export const NOTE_MAX = 500;
export const CAPACITY_MAX = 10_000;
export const AWAY_WINDOWS_MAX = 24;

const invalid = (code: string, message: string) => new AppError(code, 422, message);

// ---------------------------------------------------------------------------------------------
// Identity documents (L2): never kept whole

/**
 * The last four letters or digits of an identity document, upper-cased. Only four are taken: a
 * whole number is refused before it is read, so it never reaches a record, a log, an audit row or
 * an error message.
 */
export function documentLast4(given: string): string {
  const last4 = given.toUpperCase().replace(/[\s-]/g, '');
  if (!LAST4.test(last4)) {
    throw invalid('ID_INVALID', 'Give only the last four letters or digits of the document.');
  }
  return last4;
}

/**
 * Whether free text carries what looks like an identity or account number: nine or more digits in
 * a row, a spaced twelve-digit number, or a PAN's shape. L2 holds for every word a business types,
 * not only the document field; the value is never echoed in a refusal.
 */
export function looksLikeIdNumber(text: string): boolean {
  const compact = text.replace(/[\s-]/g, '');
  return (
    /\d{9,}/.test(compact) ||
    /\d{4}[ -]\d{4}[ -]\d{4}/.test(text) ||
    /[A-Za-z]{5}\d{4}[A-Za-z]/.test(compact)
  );
}

// ---------------------------------------------------------------------------------------------
// India dates and windows (`YYYY-MM-DD`)

const DAY_MS = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const utc = (date: string) => Date.parse(`${date}T00:00:00Z`);

export function isIsoDate(value: string): boolean {
  return (
    ISO_DATE.test(value) &&
    !Number.isNaN(utc(value)) &&
    new Date(utc(value)).toISOString().slice(0, 10) === value
  );
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export const daysFromTo = (from: string, to: string): number =>
  Math.round((utc(to) - utc(from)) / DAY_MS);

/** Days in the window, both ends counted. */
export const spanDays = (from: string, to: string): number => daysFromTo(from, to) + 1;

export const addDays = (date: string, days: number): string =>
  new Date(utc(date) + days * DAY_MS).toISOString().slice(0, 10);

/** The India date of an instant (UTC+5:30). */
export const indiaDate = (at: Date): string =>
  new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);

export interface DateWindow {
  from: string;
  to: string;
}
export const overlaps = (a: DateWindow, b: DateWindow): boolean => a.from <= b.to && b.from <= a.to;
export const covers = (window: DateWindow, date: string): boolean =>
  window.from <= date && date <= window.to;

/** Every date of the window, in order (the window is checked to be short first). */
export function datesOf(window: DateWindow): string[] {
  return Array.from({ length: spanDays(window.from, window.to) }, (_, i) =>
    addDays(window.from, i),
  );
}

/** Why a window is not one: real dates, from not after to; empty when it is. */
export function windowProblem(window: DateWindow): string | null {
  if (!isIsoDate(window.from) || !isIsoDate(window.to)) return 'dates are YYYY-MM-DD';
  if (window.from > window.to) return 'the first day is after the last';
  return null;
}

// ---------------------------------------------------------------------------------------------
// A profile's words

export interface ProfileLimits {
  skillsMax: number;
  tradesMax: number;
  rateCitiesMax: number;
  maxDayPaise: number;
}

/** Lower-cased, tidy, no repeats; refused when empty, too long or too many. */
export function normaliseSkills(skills: readonly string[], max: number): string[] {
  const tidy = skills.map((s) => s.trim().toLowerCase().replace(/\s+/g, ' '));
  const bad = tidy.find((s) => !SKILL.test(s));
  if (bad !== undefined) throw invalid('SKILL_INVALID', 'A skill is 1 to 40 letters or digits.');
  if (tidy.some(looksLikeIdNumber)) {
    throw invalid('SKILL_INVALID', 'A skill is never an identity or account number.');
  }
  const unique = [...new Set(tidy)];
  if (unique.length > max) throw invalid('SKILL_INVALID', `At most ${max} skills.`);
  return unique;
}

/** Trades as Network names them (the codes are checked there); at least one, at most `max`. */
export function normaliseTrades(trades: readonly string[], max: number): string[] {
  const unique = [...new Set(trades)];
  if (unique.length === 0 || unique.length > max) {
    throw invalid('TRADE_INVALID', `Give 1 to ${max} trades.`);
  }
  return unique;
}

/** City slugs, no repeats, at most `max`. */
export function normaliseCities(cities: readonly string[], max: number): string[] {
  const unique = [...new Set(cities)];
  if (unique.length > max || unique.some((c) => !CITY_SLUG.test(c))) {
    throw invalid('CITY_INVALID', `Give up to ${max} cities as the registry names them.`);
  }
  return unique;
}

export type Rates = Readonly<Record<string, number>>;

/** A day rate by city: whole paise, above zero and within the business's bound (a slip, L6). */
export function normaliseRates(
  rates: readonly { city: string; dayRatePaise: number }[],
  limits: Pick<ProfileLimits, 'rateCitiesMax' | 'maxDayPaise'>,
): Rates {
  if (rates.length > limits.rateCitiesMax) {
    throw invalid('RATE_INVALID', `Rates for at most ${limits.rateCitiesMax} cities.`);
  }
  const out: Record<string, number> = {};
  for (const { city, dayRatePaise } of rates) {
    if (!CITY_SLUG.test(city) || city in out) {
      throw invalid('RATE_INVALID', 'Each city once, as the registry names it.');
    }
    if (!Number.isInteger(dayRatePaise) || dayRatePaise < 1 || dayRatePaise > limits.maxDayPaise) {
      throw invalid('RATE_INVALID', 'A day rate is above zero and within the limit.');
    }
    out[city] = dayRatePaise;
  }
  return out;
}

/** The windows a worker cannot work: real, at most `AWAY_WINDOWS_MAX`, in date order. */
export function normaliseAway(windows: readonly DateWindow[]): DateWindow[] {
  if (windows.length > AWAY_WINDOWS_MAX) {
    throw invalid('AWAY_INVALID', `At most ${AWAY_WINDOWS_MAX} windows.`);
  }
  for (const window of windows) {
    const problem = windowProblem(window);
    if (problem) throw invalid('AWAY_INVALID', `A window away: ${problem}.`);
  }
  return windows
    .map(({ from, to }) => ({ from, to }))
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

// ---------------------------------------------------------------------------------------------
// A need's words

export interface NeedLimits {
  maxHeadcount: number;
  maxDays: number;
  advanceDays: number;
}

export interface NeedInput {
  headcount: number;
  siteLabel: string;
  from: string;
  to: string;
  note?: string | null | undefined;
}

/** Why a need cannot be posted today; null when it can. */
export function needProblem(input: NeedInput, limits: NeedLimits, today: string): string | null {
  const window = windowProblem(input);
  if (window) return window;
  if (!Number.isInteger(input.headcount) || input.headcount < 1) return 'at least one worker';
  if (input.headcount > limits.maxHeadcount) return `at most ${limits.maxHeadcount} workers`;
  if (input.from < today) return 'the first day is already past';
  if (input.from > addDays(today, limits.advanceDays)) {
    return `no more than ${limits.advanceDays} days ahead`;
  }
  if (spanDays(input.from, input.to) > limits.maxDays) return `at most ${limits.maxDays} days`;
  const site = input.siteLabel.trim();
  if (site.length < 2 || site.length > SITE_LABEL_MAX) {
    return `the site in 2 to ${SITE_LABEL_MAX} characters`;
  }
  if (input.note && input.note.length > NOTE_MAX) return `a note of at most ${NOTE_MAX} characters`;
  if (looksLikeIdNumber(site) || (input.note && looksLikeIdNumber(input.note))) {
    return 'no identity or account numbers in the site or the note';
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Rates and candidates

export interface RateChoice {
  paise: bigint;
  source: RateSource;
}

/**
 * The day rate a hire is made at: what the contractor agreed with the worker, else what the need
 * offered, else the worker's own rate for the city; none when none is known (the hire then needs
 * a rate said outright).
 */
export function chooseRate(input: {
  agreedPaise?: bigint | null | undefined;
  offeredPaise?: bigint | null | undefined;
  profileRates: Rates;
  city: string;
}): RateChoice | null {
  if (input.agreedPaise) return { paise: input.agreedPaise, source: 'agreed' };
  if (input.offeredPaise) return { paise: input.offeredPaise, source: 'need' };
  const own = input.profileRates[input.city];
  return own ? { paise: BigInt(own), source: 'profile' } : null;
}

export interface CandidateProfile {
  id: string;
  level: WorkerLevel;
  trades: readonly string[];
  skills: readonly string[];
  cities: readonly string[];
  rates: Rates;
  away: readonly DateWindow[];
  /** The crew member's own trade in Network's roster. */
  crewTrade: string;
  crewActive: boolean;
}

export interface NeedFacts {
  trade: string;
  minLevel: WorkerLevel | null;
  city: string;
  window: DateWindow;
  offeredPaise: bigint | null;
}

export const LEFT_OUT_REASONS = ['archived', 'trade', 'level', 'away', 'booked'] as const;
export type LeftOutReason = (typeof LEFT_OUT_REASONS)[number];

export interface Candidate {
  profileId: string;
  rate: RateChoice | null;
  citiesMatch: boolean;
}

/** Why a profile cannot take the need; null when it can. */
export function leftOutReason(
  profile: CandidateProfile,
  need: NeedFacts,
  booked: readonly DateWindow[],
): LeftOutReason | null {
  if (!profile.crewActive) return 'archived';
  if (!profile.trades.includes(need.trade) && profile.crewTrade !== need.trade) return 'trade';
  if (need.minLevel && levelRank(profile.level) < levelRank(need.minLevel)) return 'level';
  if (profile.away.some((w) => overlaps(w, need.window))) return 'away';
  if (booked.some((w) => overlaps(w, need.window))) return 'booked';
  return null;
}

/**
 * The profiles that fit the need, best first: those with a known rate before those without, the
 * lower rate first, then the higher level, then by id (so the order is always the same); and, for
 * the rest, why each is left out.
 */
export function rankCandidates(
  need: NeedFacts,
  profiles: readonly CandidateProfile[],
  bookedBy: ReadonlyMap<string, readonly DateWindow[]>,
): { candidates: Candidate[]; leftOut: { profileId: string; reason: LeftOutReason }[] } {
  const fits: { level: WorkerLevel; candidate: Candidate }[] = [];
  const leftOut: { profileId: string; reason: LeftOutReason }[] = [];
  for (const profile of profiles) {
    const reason = leftOutReason(profile, need, bookedBy.get(profile.id) ?? []);
    if (reason) {
      leftOut.push({ profileId: profile.id, reason });
      continue;
    }
    fits.push({
      level: profile.level,
      candidate: {
        profileId: profile.id,
        citiesMatch: profile.cities.includes(need.city),
        rate: chooseRate({
          offeredPaise: need.offeredPaise,
          profileRates: profile.rates,
          city: need.city,
        }),
      },
    });
  }
  fits.sort((a, b) => {
    const [x, y] = [a.candidate, b.candidate];
    if ((x.rate === null) !== (y.rate === null)) return x.rate === null ? 1 : -1;
    if (x.rate && y.rate && x.rate.paise !== y.rate.paise) {
      return x.rate.paise < y.rate.paise ? -1 : 1;
    }
    if (a.level !== b.level) return levelRank(b.level) - levelRank(a.level);
    return x.profileId < y.profileId ? -1 : 1;
  });
  return { candidates: fits.map((f) => f.candidate), leftOut };
}
