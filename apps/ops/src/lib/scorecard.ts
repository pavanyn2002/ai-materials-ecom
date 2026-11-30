// A vendor's operational scorecard as Ops read it (docs/design/vendor-scorecards.md): each
// indicator in words with how it is counted, its figure or "not enough data", the sample behind
// it, and the records it counted, each one Ops may leave out with a reason. No composite score,
// and nothing here feeds matching or the vendor's public page (Q8). Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type ScorecardView =
  CoreApiPaths['/admin/network/parties/{orgId}/scorecard']['get']['responses'][200]['content']['application/json'];
type HistoryView =
  CoreApiPaths['/admin/network/parties/{orgId}/scorecard/history']['get']['responses'][200]['content']['application/json'];
export type OpsScorecard = ScorecardView['scorecard'];
export type OpsIndicator = OpsScorecard['indicators'][number];
export type OpsRecord = OpsIndicator['records'][number];
export type OpsExclusion = ScorecardView['exclusions'][number];
export type OpsHistoryPeriod = HistoryView['periods'][number];
export type IndicatorCode = OpsIndicator['code'];
export type ExclusionReason = OpsExclusion['reason'];

/** Each indicator's name and how it is counted, for the card's rows and their help. */
export const INDICATOR_TEXT: Record<IndicatorCode, { label: string; counted: string }> = {
  projects_completed: {
    label: 'Projects completed',
    counted: 'Projects under contract with the vendor whose handover was released in the window.',
  },
  milestones_on_time: {
    label: 'Milestones on time',
    counted:
      'Of the milestones the vendor completed in the window, the share completed on or before the plan’s due date (India days).',
  },
  issues_raised: {
    label: 'Issues raised',
    counted:
      'Of the milestones the vendor completed in the window, the share on which the customer raised an issue.',
  },
  issues_upheld: {
    label: 'Issues upheld for the customer',
    counted:
      'Of those issues Ops have decided, the share refunded or split for the customer; open issues wait.',
  },
  snags_per_handover: {
    label: 'Snags per handover',
    counted:
      'Snags (not withdrawn) on the projects whose handover the vendor completed in the window, per handover.',
  },
  contracts_cancelled: {
    label: 'Contracts cancelled',
    counted:
      'Of the vendor’s contracts that ended in the window, the share cancelled. The record does not say whose fault: exclude those the vendor did not cause.',
  },
  invitations_accepted: {
    label: 'Invitations accepted',
    counted:
      'Of the invitations to quote made in the window that the vendor answered, the share it accepted or quoted on. Open ones wait.',
  },
  quote_response_hours: {
    label: 'Time to first quote',
    counted:
      'The median hours from an invitation made in the window to the vendor’s first quote on it.',
  },
  review_average: {
    label: 'Review average',
    counted:
      'The average stars of the customers’ published reviews of the vendor’s projects and quick jobs, published in the window.',
  },
};

export const EXCLUSION_REASON: Record<ExclusionReason, string> = {
  customer_caused: 'Caused by the customer',
  force_majeure: 'Beyond anyone’s control',
  platform_caused: 'Caused by the platform',
  data_error: 'The record is wrong',
  other: 'Other (see the note)',
};

export const isExclusionReason = (value: string): value is ExclusionReason =>
  Object.hasOwn(EXCLUSION_REASON, value);

export const isIndicator = (value: string): value is IndicatorCode =>
  Object.hasOwn(INDICATOR_TEXT, value);

const RECORD_KINDS = ['project', 'milestone', 'invitation', 'snag', 'review'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];
export const isRecordKind = (value: string): value is RecordKind =>
  (RECORD_KINDS as readonly string[]).includes(value);

/** What happened to a record, in words. */
const OUTCOME: Record<string, string> = {
  on_time: 'On time',
  late: 'Late',
  raised: 'Issue raised',
  not_raised: 'No issue',
  upheld: 'Upheld for the customer',
  not_upheld: 'Not upheld',
  handover: 'Handover',
  snag: 'Snag',
  completed: 'Completed',
  cancelled_by_customer: 'Cancelled by the customer',
  cancelled_by_staff: 'Cancelled by Ops',
  accepted: 'Accepted',
  declined: 'Declined',
  quoted: 'Quoted',
};

export function outcomeText(record: Pick<OpsRecord, 'kind' | 'outcome' | 'value'>): string {
  if (record.kind === 'review') return `${record.outcome} ★`;
  if (record.outcome === 'quoted') return `Quoted after ${record.value} h`;
  return OUTCOME[record.outcome] ?? record.outcome;
}

/** The figure in words, or "Not enough data" below the minimum sample (V2). */
export function figureText(indicator: Pick<OpsIndicator, 'measure' | 'status' | 'value'>): string {
  if (indicator.status === 'not_enough_data' || indicator.value === null) return 'Not enough data';
  const v = indicator.value;
  switch (indicator.measure) {
    case 'count':
      return String(v);
    case 'share':
      return `${v}%`;
    case 'per_handover':
      return v.toFixed(2);
    case 'median_hours':
      return `${v} h`;
    case 'average':
      return `${v.toFixed(1)} ★`;
  }
}

/** The sample behind a figure: "3 of 4", "12 stars over 3 reviews", "4 snags over 2 handovers". */
export function sampleText(
  indicator: Pick<OpsIndicator, 'measure' | 'numerator' | 'denominator'>,
): string {
  const n = indicator.denominator ?? 0;
  switch (indicator.measure) {
    case 'count':
      return `${indicator.numerator ?? 0} counted`;
    case 'share':
      return `${indicator.numerator ?? 0} of ${n}`;
    case 'per_handover':
      return `${indicator.numerator ?? 0} snags over ${n} handover${n === 1 ? '' : 's'}`;
    case 'median_hours':
      return `${n} quote${n === 1 ? '' : 's'}`;
    case 'average':
      return `${indicator.numerator ?? 0} stars over ${n} review${n === 1 ? '' : 's'}`;
  }
}

/** Where Ops open a record's project; null when the record has none (a quick job's review). */
export const recordHref = (record: Pick<OpsRecord, 'projectId'>): string | null =>
  record.projectId ? `/projects/${record.projectId}` : null;

/** Records counted and records left out, for the card's lines. */
export function recordsOf(indicator: Pick<OpsIndicator, 'records'>) {
  return {
    counted: indicator.records.filter((r) => r.exclusion === null),
    excluded: indicator.records.filter((r) => r.exclusion !== null),
  };
}

/** An exclusion's or revocation's note: 10 to 500 characters once trimmed, else null. */
export function exclusionNoteOf(raw: string): string | null {
  const note = raw.trim();
  return note.length >= 10 && note.length <= 500 ? note : null;
}

/** An IST month, `YYYY-MM`, or null. */
export const PERIOD = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
export const periodOf = (raw: string | undefined): string | null =>
  raw && PERIOD.test(raw) ? raw : null;

/** A period in words: "October 2026". */
export function periodText(period: string): string {
  const [year, month] = period.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Exclusions in force first, newest first within each. */
export const exclusionsInOrder = (list: readonly OpsExclusion[]): OpsExclusion[] =>
  [...list].sort((a, b) => {
    if ((a.revokedAt === null) !== (b.revokedAt === null)) return a.revokedAt === null ? -1 : 1;
    return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
  });

/** Maps the API's refusals for the card's forms to the messages' codes. */
export function scorecardError(code: string): string {
  if (code === 'FORBIDDEN') return 'network_forbidden';
  return code;
}
