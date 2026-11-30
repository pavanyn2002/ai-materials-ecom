// Vendor scorecards (docs/design/vendor-scorecards.md): a vendor's operational indicators, each
// counted from Projects' and Reviews' own records over a stated window, with its numerator, its
// denominator and every record it counted, so a figure can be explained and audited. There is no
// composite score, and nothing here is invented or defaulted: below the minimum sample a figure is
// "not enough data", never a number (V2). Pure, so tested without a database.
//
// Q8 (PRODUCT_PLAN.md §3.2): the scorecard is for Ops and the vendor itself. It feeds
// neither matching (projects/matching.ts) nor the public profile (network/profile.ts); neither
// module imports this one, and a test holds that (V7).
import { istDate } from '@platform/kernel';

/**
 * The calculation's rules. Bump it when an indicator's definition changes, so a snapshot says
 * which rules made it (V5).
 */
export const RULES_VERSION = 1;

export const INDICATORS = [
  'projects_completed',
  'milestones_on_time',
  'issues_raised',
  'issues_upheld',
  'snags_per_handover',
  'contracts_cancelled',
  'invitations_accepted',
  'quote_response_hours',
  'review_average',
] as const;
export type IndicatorCode = (typeof INDICATORS)[number];

/**
 * How an indicator turns its records into a figure:
 * - `count`: how many records; a fact, so shown whatever the sample;
 * - `share`: the per cent of the sample whose record meets the condition (value 1 or 0);
 * - `per_handover`: the parts (snags) per sample record (handover), two decimals;
 * - `median_hours`: the median of the sample's hours;
 * - `average`: the mean of the sample's values (ratings), one decimal.
 */
export const MEASURES = ['count', 'share', 'per_handover', 'median_hours', 'average'] as const;
export type Measure = (typeof MEASURES)[number];

export const RECORD_KINDS = ['project', 'milestone', 'invitation', 'snag', 'review'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

/** Each indicator's measure and the kinds of record it counts (an exclusion names one of them). */
export const INDICATOR: Readonly<
  Record<IndicatorCode, { measure: Measure; kinds: readonly RecordKind[] }>
> = {
  projects_completed: { measure: 'count', kinds: ['project'] },
  milestones_on_time: { measure: 'share', kinds: ['milestone'] },
  issues_raised: { measure: 'share', kinds: ['milestone'] },
  issues_upheld: { measure: 'share', kinds: ['milestone'] },
  snags_per_handover: { measure: 'per_handover', kinds: ['milestone', 'snag'] },
  contracts_cancelled: { measure: 'share', kinds: ['project'] },
  invitations_accepted: { measure: 'share', kinds: ['invitation'] },
  quote_response_hours: { measure: 'median_hours', kinds: ['invitation'] },
  review_average: { measure: 'average', kinds: ['review'] },
};

/** Why Ops leave a record out of an indicator (V4); the note says the rest. */
export const EXCLUSION_REASONS = [
  'customer_caused',
  'force_majeure',
  'platform_caused',
  'data_error',
  'other',
] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];

/** The shipped window and minimum sample (settings `network.scorecards.*`). */
export const WINDOW_DAYS = 365;
export const MIN_SAMPLE = 3;
/** The settings' bounds. */
export const WINDOW_DAYS_MIN = 30;
export const WINDOW_DAYS_MAX = 730;
export const MIN_SAMPLE_MAX = 50;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const IST_OFFSET_MS = 330 * 60_000;

// ---- The records Projects and Reviews hold, as the store reads them -------------------------

/** A milestone of one of the vendor's contracts, completed (its first completion) in the window. */
export interface MilestoneFact {
  id: string;
  projectId: string;
  kind: 'work' | 'handover';
  /** The plan's due date, an IST day `YYYY-MM-DD`. */
  dueOn: string;
  completedAt: Date;
  status: string;
  /** The customer raised an issue on it (its text stays once raised, milestones.md §3). */
  issueRaised: boolean;
  /** Ops split it: part refunded to the customer (dispute-settlement.md). */
  split: boolean;
}

/** A project the vendor held under contract that ended in the window. */
export interface ProjectEndFact {
  id: string;
  outcome: 'completed' | 'cancelled';
  /** The handover's release (completed), or the cancelling transition (cancelled). */
  at: Date;
  /** Who cancelled, from the transition's audit row: `user` (the customer) or `staff`. */
  cancelledBy: string | null;
}

/** An invitation to quote made in the window (projects.md D3). */
export interface InvitationFact {
  projectId: string;
  invitedAt: Date;
  acceptedAt: Date | null;
  /** The shortlist row's status: `declined` is the vendor's own decline. */
  status: string;
  /** The vendor's first quote version on the project, if any. */
  firstQuoteAt: Date | null;
}

/** A snag on one of the vendor's milestones, not withdrawn (qc-snags-handover.md S1). */
export interface SnagFact {
  id: string;
  projectId: string;
  raisedAt: Date;
}

/** A published review of the vendor's project or quick job, published in the window (R3). */
export interface ReviewFact {
  id: string;
  subjectKind: string;
  subjectId: string;
  rating: number;
  publishedAt: Date;
}

export interface ScorecardFacts {
  milestones: readonly MilestoneFact[];
  endedProjects: readonly ProjectEndFact[];
  invitations: readonly InvitationFact[];
  snags: readonly SnagFact[];
  reviews: readonly ReviewFact[];
}

// ---- The calculation --------------------------------------------------------------------------

export interface Window {
  /** Inclusive. */
  from: Date;
  /** Exclusive. */
  until: Date;
  days: number;
}

/** An exclusion in force: one record left out of one indicator (V4). */
export interface ActiveExclusion {
  id: string;
  indicator: IndicatorCode;
  recordKind: RecordKind;
  recordId: string;
  reason: ExclusionReason;
  createdAt: Date;
}

/** What the calculation shows of an exclusion; Ops' note and who made it stay with Ops. */
export interface ExclusionMark {
  id: string;
  reason: ExclusionReason;
  at: string;
}

/** One record an indicator counted, or would have but for an exclusion. */
export interface CountedRecord {
  kind: RecordKind;
  id: string;
  projectId: string | null;
  /** When it happened (completed, ended, invited, raised, published), ISO. */
  at: string;
  /** What happened, a code: `on_time`, `late`, `raised`, `upheld`, `accepted`, a rating, … */
  outcome: string;
  /** Its part in the figure: 1 or 0 in a share, hours, a rating; 1 for a snag. */
  value: number;
  /** A snag's handover milestone, which it is counted against; else null. */
  of: string | null;
  exclusion: ExclusionMark | null;
}

export interface Indicator {
  code: IndicatorCode;
  measure: Measure;
  /** `not_enough_data` when the sample is below the minimum: `value` is then null (V2). */
  status: 'ok' | 'not_enough_data';
  value: number | null;
  /** What was counted over the sample: hits, snags or the ratings' sum; null for a median. */
  numerator: number | null;
  /** The sample: records counted, exclusions left out; null for a count. */
  denominator: number | null;
  records: CountedRecord[];
}

export interface Calculation {
  rulesVersion: number;
  window: { from: string; until: string; days: number };
  minSample: number;
  indicators: Indicator[];
}

const round = (value: number, places: number) => {
  const f = 10 ** places;
  return Math.round(value * f) / f;
};

/** The median of a non-empty list. */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The indicator's records, before exclusions; sorted by time, then id. */
type Draft = Omit<CountedRecord, 'exclusion'>;

const at = (d: Date) => d.toISOString();

/** On time: the first completion's IST day is on or before the due date (kpis.md's rule). */
export const onTime = (m: Pick<MilestoneFact, 'completedAt' | 'dueOn'>) =>
  istDate(m.completedAt) <= m.dueOn;

/** An issue Ops have decided: the money left the dispute one way or the other. */
const UPHELD_STATUSES = new Set(['refunding', 'refunded', 'settling']);
const DECIDED_STATUSES = new Set([...UPHELD_STATUSES, 'approved', 'released']);
/** Upheld for the customer, in full (refund) or in part (split). */
export const upheld = (m: Pick<MilestoneFact, 'status' | 'split'>) =>
  m.split || UPHELD_STATUSES.has(m.status);
export const decided = (m: Pick<MilestoneFact, 'status' | 'split'>) =>
  m.split || DECIDED_STATUSES.has(m.status);

/** Accepted: the vendor said it will quote, or quoted. Answered: that, or its own decline. */
const acceptedInvitation = (i: InvitationFact) => i.acceptedAt !== null || i.firstQuoteAt !== null;

function draftsOf(code: IndicatorCode, facts: ScorecardFacts): Draft[] {
  const milestone = (m: MilestoneFact, outcome: string, value: number): Draft => ({
    kind: 'milestone',
    id: m.id,
    projectId: m.projectId,
    at: at(m.completedAt),
    outcome,
    value,
    of: null,
  });
  const invitation = (i: InvitationFact, outcome: string, value: number): Draft => ({
    kind: 'invitation',
    // A vendor has one shortlist row per project: the project names the invitation.
    id: i.projectId,
    projectId: i.projectId,
    at: at(i.invitedAt),
    outcome,
    value,
    of: null,
  });
  const project = (p: ProjectEndFact, outcome: string, value: number): Draft => ({
    kind: 'project',
    id: p.id,
    projectId: p.id,
    at: at(p.at),
    outcome,
    value,
    of: null,
  });
  switch (code) {
    case 'projects_completed':
      return facts.endedProjects
        .filter((p) => p.outcome === 'completed')
        .map((p) => project(p, 'completed', 1));
    case 'milestones_on_time':
      return facts.milestones.map((m) =>
        onTime(m) ? milestone(m, 'on_time', 1) : milestone(m, 'late', 0),
      );
    case 'issues_raised':
      return facts.milestones.map((m) =>
        m.issueRaised ? milestone(m, 'raised', 1) : milestone(m, 'not_raised', 0),
      );
    case 'issues_upheld':
      return facts.milestones
        .filter((m) => m.issueRaised && decided(m))
        .map((m) => (upheld(m) ? milestone(m, 'upheld', 1) : milestone(m, 'not_upheld', 0)));
    case 'snags_per_handover': {
      const handovers = facts.milestones.filter((m) => m.kind === 'handover');
      const byProject = new Map(handovers.map((m) => [m.projectId, m.id]));
      const snags = facts.snags.flatMap((s): Draft[] => {
        const of = byProject.get(s.projectId);
        if (of === undefined) return [];
        const { id, projectId } = s;
        return [{ kind: 'snag', id, projectId, at: at(s.raisedAt), outcome: 'snag', value: 1, of }];
      });
      return [...handovers.map((m) => milestone(m, 'handover', 0)), ...snags];
    }
    case 'contracts_cancelled':
      return facts.endedProjects.map((p) => {
        if (p.outcome === 'completed') return project(p, 'completed', 0);
        const by = p.cancelledBy === 'staff' ? 'cancelled_by_staff' : 'cancelled_by_customer';
        return project(p, by, 1);
      });
    case 'invitations_accepted':
      return facts.invitations.flatMap((i) => {
        if (acceptedInvitation(i)) return [invitation(i, 'accepted', 1)];
        // Still open, or removed by Ops before the vendor answered: not the vendor's answer.
        return i.status === 'declined' ? [invitation(i, 'declined', 0)] : [];
      });
    case 'quote_response_hours':
      return facts.invitations.flatMap((i) => {
        if (i.firstQuoteAt === null) return [];
        // A quote sent before a renewed invitation answered it at once.
        const ms = Math.max(0, i.firstQuoteAt.getTime() - i.invitedAt.getTime());
        return [invitation(i, 'quoted', round(ms / HOUR_MS, 1))];
      });
    case 'review_average':
      return facts.reviews.map((r) => ({
        kind: 'review' as const,
        id: r.id,
        projectId: r.subjectKind === 'project' ? r.subjectId : null,
        at: at(r.publishedAt),
        outcome: String(r.rating),
        value: r.rating,
        of: null,
      }));
  }
}

const byTimeThenId = (a: Draft, b: Draft) =>
  a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** One indicator over its records, exclusions applied (V3, V4). */
export function indicatorOf(
  code: IndicatorCode,
  facts: ScorecardFacts,
  exclusions: readonly ActiveExclusion[],
  minSample: number,
): Indicator {
  const { measure } = INDICATOR[code];
  const marks = new Map(
    exclusions
      .filter((x) => x.indicator === code)
      .map((x): [string, ExclusionMark] => [
        `${x.recordKind}:${x.recordId}`,
        { id: x.id, reason: x.reason, at: at(x.createdAt) },
      ]),
  );
  const records: CountedRecord[] = draftsOf(code, facts)
    .sort(byTimeThenId)
    .map((d) => ({ ...d, exclusion: marks.get(`${d.kind}:${d.id}`) ?? null }));
  // A snag counts only against a handover still counted.
  const excludedHandovers = new Set(
    records.filter((r) => r.kind === 'milestone' && r.exclusion).map((r) => r.id),
  );
  const counted = records.filter(
    (r) => r.exclusion === null && !(r.of !== null && excludedHandovers.has(r.of)),
  );
  const sample = counted.filter((r) => r.of === null);
  const n = sample.length;
  const sum = (list: readonly CountedRecord[]) => list.reduce((a, r) => a + r.value, 0);
  const base = { code, measure, records };
  if (measure === 'count') {
    return { ...base, status: 'ok', value: n, numerator: n, denominator: null };
  }
  const enough = n >= minSample && n > 0;
  const result = (value: number | null, numerator: number | null): Indicator => ({
    ...base,
    status: enough ? 'ok' : 'not_enough_data',
    value: enough ? value : null,
    numerator,
    denominator: n,
  });
  switch (measure) {
    case 'share': {
      const hits = sum(sample);
      return result(n ? round((hits * 100) / n, 1) : null, hits);
    }
    case 'per_handover': {
      const parts = counted.filter((r) => r.of !== null).length;
      return result(n ? round(parts / n, 2) : null, parts);
    }
    case 'median_hours':
      return result(n ? round(median(sample.map((r) => r.value)), 1) : null, null);
    case 'average': {
      const total = sum(sample);
      return result(n ? round(total / n, 1) : null, total);
    }
  }
}

/** Every indicator, in order, over the window (V1–V4). */
export function calculate(
  facts: ScorecardFacts,
  window: Window,
  exclusions: readonly ActiveExclusion[],
  minSample: number,
): Calculation {
  return {
    rulesVersion: RULES_VERSION,
    window: { from: at(window.from), until: at(window.until), days: window.days },
    minSample,
    indicators: INDICATORS.map((code) => indicatorOf(code, facts, exclusions, minSample)),
  };
}

/** Whether the indicator counted (or counts but for an exclusion) this record (V4). */
export const counts = (
  calculation: Calculation,
  indicator: IndicatorCode,
  kind: RecordKind,
  id: string,
): boolean =>
  calculation.indicators.some(
    (i) => i.code === indicator && i.records.some((r) => r.kind === kind && r.id === id),
  );

// ---- Windows and periods (V5) -----------------------------------------------------------------

/** The live window: the last `days` days up to now. */
export const liveWindow = (now: Date, days: number): Window => ({
  from: new Date(now.getTime() - days * DAY_MS),
  until: now,
  days,
});

/** A snapshot's period: an IST calendar month, `YYYY-MM`. */
export const PERIOD = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

/** The IST month an instant falls in. */
export const periodOf = (instant: Date): string =>
  new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(0, 7);

/** The instant an IST month starts. */
export function periodStart(period: string): Date {
  const [year, month] = period.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month - 1, 1) - IST_OFFSET_MS);
}

/** The instant the IST month after `period` starts: the end of the period, exclusive. */
export function periodEnd(period: string): Date {
  const [year, month] = period.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month, 1) - IST_OFFSET_MS);
}

/** The IST month before the one `instant` falls in: the latest closed period. */
export const lastClosedPeriod = (instant: Date): string =>
  periodOf(new Date(periodStart(periodOf(instant)).getTime() - 1));

/** A period's snapshot window: the `days` days up to the end of the period. */
export function periodWindow(period: string, days: number): Window {
  const until = periodEnd(period);
  return { from: new Date(until.getTime() - days * DAY_MS), until, days };
}

/** A period is closed once the IST month after it has started. */
export const isClosed = (period: string, now: Date): boolean =>
  periodEnd(period).getTime() <= now.getTime();

/** The figures of a calculation without its records: what a history row shows. */
export const figuresOf = (calculation: Calculation) =>
  calculation.indicators.map(({ code, measure, status, value, numerator, denominator }) => ({
    code,
    measure,
    status,
    value,
    numerator,
    denominator,
  }));
