// Service-line licences, the pure rules (docs/design/service-licences.md SL3-SL5; TC-06): when a
// licence counts, which kinds a service requires that a vendor lacks, and what a vendor may send.
// The kinds and the requirements are settings (licence-settings.ts); nothing here reads them.

/** A kind's code, as the settings and the table keep it. */
export const LICENCE_CODE_PATTERN = '^[a-z][a-z0-9_]{1,39}$';
export const MAX_LICENCE_KINDS = 30;
/** Kinds one service may require. */
export const MAX_REQUIRED_LICENCES = 10;
/** A licence number as registrars print them: letters, digits, `/`, `.`, `-` and spaces. */
export const LICENCE_NUMBER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9/. -]{0,59}$/;
/** Ops' note on a review, at most. */
export const MAX_LICENCE_NOTE = 500;

export const LICENCE_STATUSES = ['submitted', 'verified', 'rejected'] as const;

/** One kind in `network.licences.kinds`. */
export interface LicenceKind {
  code: string;
  label: string;
  /** It must carry the last day it is in force, and stops counting after it. */
  needsExpiry: boolean;
  /** Granted by each state (RERA, PSARA): one counts only in its own state. */
  perState: boolean;
}

/** What the rules read of a licence a business holds. */
export interface HeldLicence {
  kind: string;
  stateCode: string | null;
  /** `YYYY-MM-DD`, the last day in force (IST), or null. */
  validUntil: string | null;
  status: (typeof LICENCE_STATUSES)[number];
}

/** The rules in force for one service. */
export interface LicenceTerms {
  kinds: readonly LicenceKind[];
  required: readonly string[];
  enforced: boolean;
}

const IST_OFFSET_MS = 330 * 60_000;
/** The IST calendar day of `at`, `YYYY-MM-DD`: a licence is in force through its last day. */
export const licenceDay = (at: Date): string =>
  new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/**
 * SL3: a licence counts on `today` (IST) when Ops verified it and it has not run out; a kind that
 * needs an expiry counts only with one. A last day given for any kind is honoured.
 */
export function licenceInForce(licence: HeldLicence, kind: LicenceKind, today: string): boolean {
  if (licence.status !== 'verified') return false;
  if (kind.needsExpiry && !licence.validUntil) return false;
  return !licence.validUntil || licence.validUntil >= today;
}

/**
 * SL4: the kinds `terms` require that `held` does not cover on `today`, in the order required. A
 * per-state kind is covered only by a licence of the site's state (`site`, a two-digit GST code);
 * an unknown site state (null) is covered by none, so work there waits for Ops. `site: 'any'`
 * (a vendor's own view, with no site) takes a licence of any state. A code that is not among the
 * kinds is ignored: the kinds are the register of what exists.
 */
export function missingKinds(
  terms: Pick<LicenceTerms, 'kinds' | 'required'>,
  held: readonly HeldLicence[],
  site: string | null | 'any',
  today: string,
): string[] {
  const kinds = new Map(terms.kinds.map((k) => [k.code, k]));
  return [...new Set(terms.required)].filter((code) => {
    const kind = kinds.get(code);
    if (!kind) return false;
    const covers = (l: HeldLicence) =>
      l.kind === code &&
      (!kind.perState || site === 'any' || (site !== null && l.stateCode === site)) &&
      licenceInForce(l, kind, today);
    return !held.some(covers);
  });
}

/** SL5: what refuses work: the kinds missing while enforcement is on, else none. */
export const refusedKinds = (
  terms: LicenceTerms,
  held: readonly HeldLicence[],
  site: string | null,
  today: string,
): string[] => (terms.enforced ? missingKinds(terms, held, site, today) : []);

/** A licence as a business sends it (SL6). */
export interface LicenceInput {
  kind: string;
  number: string;
  stateCode?: string | null | undefined;
  validUntil?: string | null | undefined;
  mediaId?: string | null | undefined;
}

/** `2027-02-30` fits the pattern but is no day: the date must read back as itself. */
const isCalendarDay = (day: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const at = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === day;
};

/**
 * SL6: why a licence cannot be sent as it is, each `[code, message]`; empty when it can. The kind
 * is one of the kinds; a per-state kind names its state (one the GST list knows, `knownState`) and
 * no other kind does; a kind that needs an expiry has one, and no last day is already past.
 */
export function licenceProblems(
  kinds: readonly LicenceKind[],
  input: LicenceInput,
  today: string,
  knownState: (code: string) => boolean,
): [string, string][] {
  const kind = kinds.find((k) => k.code === input.kind);
  if (!kind) return [['LICENCE_KIND_UNKNOWN', 'Choose one of the licences offered.']];
  const problems: [string, string][] = [];
  if (!LICENCE_NUMBER_PATTERN.test(input.number.trim())) {
    problems.push(['LICENCE_NUMBER_INVALID', 'Give the number as it is printed on the licence.']);
  }
  const state = input.stateCode ?? null;
  if (kind.perState && (state === null || !knownState(state))) {
    problems.push(['LICENCE_STATE_REQUIRED', 'Choose the state that granted this licence.']);
  }
  if (!kind.perState && state !== null) {
    problems.push(['LICENCE_STATE_INVALID', 'This licence is not granted per state.']);
  }
  const until = input.validUntil ?? null;
  if (until !== null && !isCalendarDay(until)) {
    problems.push(['LICENCE_EXPIRY_INVALID', 'Give the last day it is valid as a date.']);
  } else if (until === null && kind.needsExpiry) {
    problems.push(['LICENCE_EXPIRY_REQUIRED', 'Give the last day this licence is valid.']);
  } else if (until !== null && until < today) {
    problems.push(['LICENCE_EXPIRED', 'This licence has run out; send the renewed one.']);
  }
  return problems;
}
