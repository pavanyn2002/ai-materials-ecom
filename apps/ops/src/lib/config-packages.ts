// Configuration packages in the console (docs/design/adaptability.md §10.1, §10.2, §10.4; FG-11):
// an import's and its items' states in words, the steps a viewer may take on it (the importer never
// activates one holding a two-person item: core-api says SECOND_PERSON_REQUIRED, and the page says
// so first), the drafts a preview may name, a field difference's values in a line, the export's
// query from its form, and core-api's refusals as the console's own codes (its PACKAGE_INVALID is
// another module's word for a service package). Pure: tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { errorCode } from './messages';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;
type PostJson<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  post: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type ImportList = Json<'/admin/customise/packages'>;
export type ImportSummary = ImportList['imports'][number];
export type ConfigImport = Json<'/admin/customise/packages/{id}'>;
export type ImportEntry = ConfigImport['entries'][number];
export type DriftReport = PostJson<'/admin/customise/packages/compare'>;
type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export const PACKAGES = '/settings/packages';
export const IMPORT_ID = /^cpi_[0-9A-HJKMNP-TV-Z]{26}$/;
export const ENTRY_ID = /^[1-9]\d{0,3}$/;
/** core-api's MAX_PACKAGE_BYTES. */
export const MAX_PACKAGE_BYTES = 8 * 1024 * 1024;
/** Drafts one preview names at most (core-api's MAX_PREVIEW_DRAFTS). */
export const MAX_PREVIEW_DRAFTS = 20;
const KIND = /^[a-z][a-z0-9_]{1,39}$/;
const DRAFT_ID = /^(cfv|cfi)_[0-9A-HJKMNP-TV-Z]{26}$/;

export const importPage = (id: string) => `${PACKAGES}/${id}`;

export const IMPORT_STATE: Record<ImportSummary['status'], { text: string; tone: Tone }> = {
  open: { text: 'Open: deciding', tone: 'warning' },
  activated: { text: 'Activated', tone: 'success' },
  discarded: { text: 'Discarded', tone: 'neutral' },
};

export const CHANGE: Record<ImportEntry['change'], { text: string; tone: Tone }> = {
  new: { text: 'New here', tone: 'info' },
  changed: { text: 'Changes what is here', tone: 'warning' },
  conflict: { text: 'Conflicts with a change made here', tone: 'danger' },
  unchanged: { text: 'Same as here', tone: 'neutral' },
};

/**
 * An item as a reader sees it: its kind in words ("Setting", "Custom field") and its key without
 * the default scope's `@default` (a setting for one city or role keeps its `@…`).
 */
export function entryName(entry: Pick<ImportEntry, 'kind' | 'key'>): { kind: string; key: string } {
  const words = entry.kind.replaceAll('_', ' ');
  return {
    kind: words.charAt(0).toUpperCase() + words.slice(1),
    key: entry.key.replace(/@default$/, ''),
  };
}

/** Where a compared file came from and where it is going, in words (no build names). */
export function compareOrigin(report: Pick<DriftReport, 'package' | 'here'>): string {
  const { environment, release } = report.package;
  // A local build has no release worth naming.
  const version = release && release !== 'local' ? `, release ${release}` : '';
  return `From the ${environment} platform${version}, to this one (${report.here.environment})`;
}

/** An item's decision and what its draft became, in words. */
export function decisionText(entry: Pick<ImportEntry, 'decision' | 'draft'>): string {
  if (entry.decision === 'excluded') return 'Excluded';
  if (entry.decision !== 'accepted') return 'Not decided';
  const status = entry.draft?.status;
  return status && status !== 'draft'
    ? `Accepted, ${status.replaceAll('_', ' ')}`
    : 'Accepted as a draft';
}

/** The import's accepted items that a second person activates here. */
export const twoPersonItems = (imp: Pick<ConfigImport, 'entries'>) =>
  imp.entries.filter((e) => e.decision === 'accepted' && e.twoPerson === true);

/** The accepted items' drafts a preview may name (setting values and definition revisions). */
export function previewDrafts(imp: Pick<ConfigImport, 'entries'>): string[] {
  return imp.entries
    .filter((e) => e.decision === 'accepted' && e.draft && DRAFT_ID.test(e.draft.id))
    .map((e) => e.draft!.id);
}

export interface ImportMoves {
  /** Accept or exclude items. */
  decide: boolean;
  activate: boolean;
  /** Why activating is not this viewer's, in words; null when it is or the import is closed. */
  activateBlocked: string | null;
  discard: boolean;
  /** Preview the accepted drafts (at most MAX_PREVIEW_DRAFTS at once). */
  preview: boolean;
}

/** The steps a viewer may take on an import; core-api checks each again. */
export function importMoves(
  imp: Pick<ConfigImport, 'status' | 'importedBy' | 'entries'>,
  viewer: { userId: string; permissions: readonly string[] },
): ImportMoves {
  const manage = viewer.permissions.includes('customise:manage');
  const open = imp.status === 'open';
  const accepted = imp.entries.some((e) => e.decision === 'accepted');
  const drafts = previewDrafts(imp).length;
  const needsSecond = twoPersonItems(imp).length > 0;
  const own = imp.importedBy === viewer.userId;
  let activateBlocked: string | null = null;
  if (open && manage && !accepted) activateBlocked = 'Accept at least one item to activate.';
  else if (open && manage && needsSecond && own)
    activateBlocked =
      'This import holds changes a second person activates: another admin, not you who imported it.';
  else if (open && manage && needsSecond && !viewer.permissions.includes('config:activate'))
    activateBlocked = 'Its two-person changes need an admin who may activate configuration.';
  return {
    decide: open && manage,
    activate: open && manage && activateBlocked === null,
    activateBlocked: open ? activateBlocked : null,
    discard: open && manage,
    preview:
      open &&
      viewer.permissions.includes('customise:read') &&
      drafts > 0 &&
      drafts <= MAX_PREVIEW_DRAFTS,
  };
}

/** A value of a field difference in a line, at most 160 characters. */
export function valueText(value: unknown): string {
  if (value === undefined) return '(none)';
  const text = typeof value === 'string' ? `“${value}”` : JSON.stringify(value);
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
}

/** The export's query from its form: the kinds ticked (each a kind's name) and the environment. */
export function exportQuery(form: {
  getAll: (name: string) => unknown[];
  get: (name: string) => unknown;
}): { kinds: string; includeEnvironment: 'true' | 'false' } | null {
  const kinds = [
    ...new Set(
      form.getAll('kind').filter((k): k is string => typeof k === 'string' && KIND.test(k)),
    ),
  ];
  if (kinds.length === 0 || kinds.length > 50) return null;
  return {
    kinds: kinds.join(','),
    includeEnvironment: form.get('includeEnvironment') === 'yes' ? 'true' : 'false',
  };
}

/** The download's file name: the package's own when it is plain, else a dated one. */
export function fileNameOf(name: string, now: Date): string {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.json$/.test(name)
    ? name
    : `config-package-${now.toISOString().slice(0, 10)}.json`;
}

/** The drift report's counts by change, for its summary line. */
export function driftCounts(report: Pick<DriftReport, 'entries'>) {
  const counts: Record<ImportEntry['change'], number> = {
    new: 0,
    changed: 0,
    conflict: 0,
    unchanged: 0,
  };
  for (const entry of report.entries) counts[entry.change] += 1;
  return counts;
}

const CODES: Record<string, string> = {
  PACKAGE_INVALID: 'cpk_invalid',
  PACKAGE_REFUSED: 'cpk_refused',
  PACKAGE_ALREADY_OPEN: 'cpk_open',
  PACKAGE_CLOSED: 'cpk_closed',
  PACKAGE_CONFLICT: 'cpk_conflict',
  PACKAGE_ENTRY_REFUSED: 'cpk_entry_refused',
  PACKAGE_ENTRY_UNCHANGED: 'cpk_unchanged',
  PACKAGE_NOTHING_ACCEPTED: 'cpk_nothing',
  PACKAGE_REQUIREMENT_MISSING: 'cpk_requirement',
  SECOND_PERSON_REQUIRED: 'cpk_second_person',
  FORBIDDEN: 'cpk_forbidden',
};

/** core-api's refusal as the console's code (the rest as they are: ITEM_STALE, PREVIEW_*). */
export function packageError(error: unknown): string {
  const code = errorCode(error);
  return CODES[code] ?? code;
}

/** A 422's problems as core-api listed them, at most ten. */
export function packageProblems(error: unknown, limit = 10): string[] {
  const details = (error as { error?: { details?: { problems?: unknown } } } | undefined)?.error
    ?.details;
  const problems = Array.isArray(details?.problems) ? details.problems : [];
  return problems.filter((p): p is string => typeof p === 'string').slice(0, limit);
}
