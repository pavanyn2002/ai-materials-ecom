// Contract labour (docs/design/contract-labour.md CL1 to CL5; FG-08): the most workers a
// contractor has hired on any one day of a window, whether that needs a licence under the
// Occupational Safety, Health and Working Conditions Code 2020 (a setting, 50 as shipped), and
// whether a licence the contractor recorded covers the hire: of the site's state, in force over
// its days, for at least that many workers. A licence's details as a business types them are
// checked here too. An engineering reading, not legal advice. Pure: days are India dates.
import type { DateWindow } from './rules';

/** A licence number as labour departments print them: letters, digits, `/`, `.`, `-`, spaces. */
export const LICENCE_NUMBER = /^[A-Za-z0-9][A-Za-z0-9/. -]{0,59}$/;
/** A state as the GST code names it (`29` Karnataka), as Cities' registry keeps it. */
const STATE_CODE = /^\d{2}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_HEADCOUNT_LIMIT = 100_000;
/** Live licences one business keeps on record, at most. */
export const MAX_LICENCES = 50;

export const LICENCE_STATUSES = ['active', 'withdrawn'] as const;
export type LicenceStatus = (typeof LICENCE_STATUSES)[number];

/** CL3: what a hire's check found wrong; the first that applies, in this order. */
export const LICENCE_PROBLEMS = ['none', 'state', 'dates', 'headcount'] as const;
export type LicenceProblem = (typeof LICENCE_PROBLEMS)[number];

/** A licence as the rules read it. */
export interface Licence {
  id: string;
  stateCode: string;
  validFrom: string;
  validUntil: string;
  headcountLimit: number;
  status: LicenceStatus;
}

/**
 * CL1: the most of these windows that cover any one day of `within`. Each window is one worker's
 * hire; a hire's own day count is its window clipped to `within`.
 */
export function peakHeadcount(windows: readonly DateWindow[], within: DateWindow): number {
  const clipped = windows
    .filter((w) => w.from <= within.to && w.to >= within.from)
    .map((w) => ({
      from: w.from > within.from ? w.from : within.from,
      to: w.to < within.to ? w.to : within.to,
    }));
  // The peak is reached on some window's first day.
  let peak = 0;
  for (const { from } of clipped) {
    const covering = clipped.filter((w) => w.from <= from && w.to >= from).length;
    if (covering > peak) peak = covering;
  }
  return peak;
}

/** CL2: a licence is needed once the workers on one day reach the threshold, while the check is on. */
export const licenceNeeded = (
  peak: number,
  rule: { checkOn: boolean; threshold: number },
): boolean => rule.checkOn && peak >= rule.threshold;

export type LicenceCheck =
  { ok: true; licenceId: string | null } | { ok: false; problem: LicenceProblem };

/**
 * CL3: whether a licence covers a hire that needs one: active, of the site's state, in force from
 * the window's first day to its last, and for at least the peak. The first that covers wins; with
 * none, the problem of the licence that came nearest (state, then dates, then headcount).
 */
export function licenceCovers(
  licences: readonly Licence[],
  hire: { stateCode: string | null; window: DateWindow; peak: number },
): LicenceCheck {
  const live = licences.filter((l) => l.status === 'active');
  if (live.length === 0) return { ok: false, problem: 'none' };
  const inState = live.filter((l) => hire.stateCode !== null && l.stateCode === hire.stateCode);
  if (inState.length === 0) return { ok: false, problem: 'state' };
  const inForce = inState.filter(
    (l) => l.validFrom <= hire.window.from && l.validUntil >= hire.window.to,
  );
  if (inForce.length === 0) return { ok: false, problem: 'dates' };
  const enough = inForce.find((l) => l.headcountLimit >= hire.peak);
  return enough ? { ok: true, licenceId: enough.id } : { ok: false, problem: 'headcount' };
}

/** What a business types for a licence. */
export interface LicenceInput {
  number: string;
  stateCode: string;
  validFrom: string;
  validUntil: string;
  headcountLimit: number;
}

export const LICENCE_INPUT_PROBLEMS = ['number', 'state', 'dates', 'headcount'] as const;
export type LicenceInputProblem = (typeof LICENCE_INPUT_PROBLEMS)[number];

/**
 * CL4: the first thing wrong with a licence as typed, or null. `knownState` says whether a GST
 * code is a state or union territory in the list in force (`tax.gst.states`).
 */
export function licenceInputProblem(
  input: LicenceInput,
  knownState: (code: string) => boolean,
): LicenceInputProblem | null {
  if (!LICENCE_NUMBER.test(input.number.trim())) return 'number';
  if (!STATE_CODE.test(input.stateCode) || !knownState(input.stateCode)) return 'state';
  if (!DAY.test(input.validFrom) || !DAY.test(input.validUntil)) return 'dates';
  if (input.validFrom > input.validUntil) return 'dates';
  if (
    !Number.isInteger(input.headcountLimit) ||
    input.headcountLimit < 1 ||
    input.headcountLimit > MAX_HEADCOUNT_LIMIT
  ) {
    return 'headcount';
  }
  return null;
}
