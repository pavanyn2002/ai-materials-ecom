// Configuration versions in words (docs/design/adaptability.md §10.3; R3-38): what made each
// version, what it changed, and what a rollback drafted and left. core-api records the versions
// and makes a rollback's drafts; this only says it. Pure: unit-tested.

/** A version's id, as core-api makes it. */
export const VERSION_ID = /^cvr_[0-9A-HJKMNP-TV-Z]{26}$/;

export type VersionSource = 'draft' | 'batch' | 'package';

export interface VersionSummary {
  id: string;
  number: number;
  label: string;
  source: VersionSource;
  packageId: string | null;
  settingCount: number;
  itemCount: number;
  createdBy: string;
  createdAt: string;
  /** The newest: what is in force. */
  current: boolean;
}

const SOURCES: Record<VersionSource, string> = {
  draft: 'One change',
  batch: 'Settings saved together',
  package: 'A configuration package',
};

/** What made a version, in words. */
export const versionSourceText = (source: string): string =>
  SOURCES[source as VersionSource] ?? source;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What a version changed: its setting values and definitions. */
export function changedText(v: Pick<VersionSummary, 'settingCount' | 'itemCount'>): string {
  const parts = [
    ...(v.settingCount > 0 ? [plural(v.settingCount, 'setting value', 'setting values')] : []),
    ...(v.itemCount > 0 ? [plural(v.itemCount, 'definition', 'definitions')] : []),
  ];
  return parts.length > 0 ? parts.join(' and ') : 'Nothing';
}

/** Why a rollback left something as it is (core-api's ROLLBACK_SKIPS). */
export const ROLLBACK_LEFT = [
  'unchanged',
  'statutory',
  'unknown',
  'added',
  'refused',
  'override',
  'scheduled',
  'drafted',
] as const;
export type RollbackLeftReason = (typeof ROLLBACK_LEFT)[number];

const LEFT_WORDS: Record<RollbackLeftReason, string> = {
  unchanged: 'what is already as it was in that version',
  statutory: 'statutory values, which change only by a new cited value or a rule pack',
  unknown: 'settings and kinds this release no longer has',
  added: 'definitions added since, which are retired on their own pages',
  refused: 'values the register would not take now (each draft’s checks)',
  override:
    'scopes that had no value of their own then: a rollback adds none; set one on the setting’s page',
  scheduled:
    'dated values with a later value scheduled: withdraw that one on the setting’s page first',
  drafted: 'what a draft restoring it already waits for, under Approvals',
};

const isReason = (r: string): r is RollbackLeftReason =>
  (ROLLBACK_LEFT as readonly string[]).includes(r);

/** The reasons a rollback left things, for the URL: the known ones, each once, in order. */
export const leftParam = (reasons: readonly string[]): string =>
  ROLLBACK_LEFT.filter((r) => reasons.includes(r)).join(',');

/**
 * What the page says after a rollback, from the URL it was sent to: how many drafts it made and
 * what it left, in words; null when the URL does not say.
 */
export function rollbackOutcome(
  drafted: unknown,
  left: unknown,
): { drafted: number; left: string[] } | null {
  if (typeof drafted !== 'string' || !/^\d{1,4}$/.test(drafted)) return null;
  const reasons = typeof left === 'string' ? left.split(',').filter(isReason) : [];
  return { drafted: Number(drafted), left: [...new Set(reasons)].map((r) => LEFT_WORDS[r]) };
}
