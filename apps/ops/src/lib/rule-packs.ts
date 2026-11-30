// Rule packs in the Settings console (docs/design/configuration.md §3, §4.1, §10 S5, R2-76): each
// pack's state and rows in words, and what this viewer may do with a pack: Finance imports,
// decides each row and reviews; someone who neither imported nor reviewed it activates. core-api
// checks everything again. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { valueText, type SettingDefinition } from './settings';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

export type PackSummary = Json<'/admin/settings/packs'>['packs'][number];
export type Pack = Json<'/admin/settings/packs/{id}'>;
export type PackRow = Pack['rows'][number];
export type PackCase = Pack['cases'][number];

/** As core-api takes them (routes-packs.ts). */
export const PACK_ID = /^cfp_[0-9A-HJKMNP-TV-Z]{26}$/;
export const PACK_ROW_ID = /^cfv_[0-9A-HJKMNP-TV-Z]{26}$/;
/** core-api's limit on a pack file (pack-rules.ts MAX_PACK_BYTES). */
export const MAX_PACK_BYTES = 512 * 1024;

export const PACK_STATUS_LABELS: Record<PackSummary['status'], string> = {
  draft: 'Draft: deciding rows',
  reviewed: 'Reviewed: waiting for a second person',
  active: 'Active',
  rejected: 'Rejected',
};

export const CHANGE_LABELS: Record<PackRow['change'], string> = {
  new: 'New',
  changed: 'Changed',
  unchanged: 'Unchanged',
  present: 'Already on the register',
  conflict: 'Conflicts with a later value',
};

export const packName = (p: Pick<PackSummary, 'pack' | 'version'>) => `${p.pack} v${p.version}`;

type Viewer = { userId: string; permissions: readonly string[] };
const has = (viewer: Viewer, permission: string) => viewer.permissions.includes(permission);

export interface PackMoves {
  decide: boolean;
  review: boolean;
  reopen: boolean;
  reject: boolean;
  activate: boolean;
  /** Why this viewer cannot activate a reviewed pack, when they cannot. */
  activateBlocked: string | null;
}

/** §3, C5: the steps this viewer may take on a pack as it stands. */
export function packMoves(pack: Pack, viewer: Viewer): PackMoves {
  const finance = has(viewer, 'config:tax:manage');
  const draft = pack.status === 'draft';
  const reviewed = pack.status === 'reviewed';
  const own =
    viewer.userId === pack.importedBy ||
    viewer.userId === pack.reviewedBy ||
    pack.rows.some((r) => r.decidedBy === viewer.userId);
  const failing = pack.cases.filter((c) => !c.pass).length;
  const stale = pack.rows.filter((r) => r.planned?.kind === 'stale').length;
  const activateBlocked = !reviewed
    ? null
    : !finance || !has(viewer, 'config:activate')
      ? 'Activating a pack needs Finance’s permission and config:activate.'
      : own
        ? 'You imported, decided or reviewed this pack, so someone else activates it.'
        : failing > 0
          ? `${failing} golden ${failing === 1 ? 'case fails' : 'cases fail'}; the pack cannot be activated.`
          : pack.unchecked.length > 0
            ? `No golden case reads ${pack.unchecked.join(', ')}; the pack needs one for each setting it changes.`
            : stale > 0
              ? 'An invoice series row starts on a 1 April that has passed; reopen the pack and exclude it.'
              : null;
  return {
    decide: draft && finance,
    review: draft && finance && pack.counts.undecided === 0 && pack.counts.accepted > 0,
    reopen: reviewed && finance,
    reject: (draft || reviewed) && finance,
    activate: reviewed && activateBlocked === null,
    activateBlocked,
  };
}

/** A v2 row's family (adaptability.md §4.5) in words. */
export const FAMILY_LABELS: Record<string, string> = {
  gst_states: 'GST states',
  levy: 'Levies',
  levy_rate: 'Levy rate per HSN or SAC',
  gst_rate: 'GST rate per HSN or SAC',
  withholding_head: 'Withholding head',
  einvoice: 'E-invoicing',
};

/** A v2 row's family and row key, e.g. `GST rate per HSN or SAC, row 27-R01`; null for v1. */
export const familyText = (row: Pick<PackRow, 'family' | 'rowKey'>) =>
  row.family
    ? `${FAMILY_LABELS[row.family] ?? row.family}${row.rowKey ? `, row ${row.rowKey}` : ''}`
    : null;

/** A row core-api writes into Pricing's rate tables rather than the settings register. */
export const isTableRow = (row: Pick<PackRow, 'key'>) => row.key.startsWith('table:');

const scopeParts = (scope: string) =>
  new Map(
    scope.split('|').map((part) => {
      const at = part.indexOf(':');
      return [part.slice(0, at), part.slice(at + 1)] as const;
    }),
  );

/** A rate row's subject: `GST rate for 9403`, `CESS rate for 2402 (KGS)`. */
export function tableRowLabel(row: Pick<PackRow, 'key' | 'scope'>): string {
  const parts = scopeParts(row.scope);
  const code = parts.get('code') ?? '';
  if (row.key === 'table:tax_rates') return `GST rate for ${code}`;
  const uqc = parts.get('uqc');
  return `${parts.get('levy') ?? 'Levy'} rate for ${code}${uqc ? ` (${uqc})` : ''}`;
}

/** A rate row's value: `18%`, or `0% + ₹42.00 per unit`. */
export function tableValueText(value: unknown): string {
  const rate = value as { rateBps?: number; specificPaise?: number | null } | null;
  const percent = `${(rate?.rateBps ?? 0) / 100}%`;
  const specific = rate?.specificPaise;
  return typeof specific === 'number'
    ? `${percent} + ₹${(specific / 100).toFixed(2)} per unit`
    : percent;
}

export const SIGN_OFF_LABELS: Record<string, string> = {
  PENDING_SPECIALIST: 'Awaiting the CA’s sign-off',
  SIGNED_OFF: 'Signed off',
};

/** A v2 pack's sign-off in one line. */
export function signOffText(signOff: {
  status: string;
  reviewer: string | null;
  date: string | null;
  reference: string | null;
}): string {
  if (signOff.status !== 'SIGNED_OFF') return SIGN_OFF_LABELS[signOff.status] ?? signOff.status;
  return `Signed off by ${signOff.reviewer} on ${signOff.date} (${signOff.reference})`;
}

/** A row's value in words by its key's type; JSON when the registry no longer has the key. */
export const rowValueText = (definition: SettingDefinition | undefined, value: unknown) =>
  definition ? valueText(definition.type, value) : JSON.stringify(value);

/** What happened to a row at activation, in words. */
export function outcomeText(row: PackRow, moment: (iso: string) => string): string | null {
  if (!row.outcome) return null;
  if (row.outcome.kind === 'skipped') return `Not added: ${row.outcome.reason}.`;
  return row.outcome.clamped
    ? `Added from ${moment(row.outcome.validFrom)}, five minutes after activation: its date had passed.`
    : `Added from ${moment(row.outcome.validFrom)}.`;
}

/** Accepted rows that would start at activation, their date having passed (C4). */
export const lateRows = (pack: Pick<Pack, 'rows'>) =>
  pack.rows.filter((r) => r.planned?.kind === 'late');

/**
 * What activating now would do with an accepted row, in words; a late start names the gap in
 * which documents keep the value in force.
 */
export function plannedText(
  row: PackRow,
  moment: (iso: string) => string,
  valueText: (value: unknown) => string,
): string | null {
  const planned = row.planned;
  if (!planned) return null;
  switch (planned.kind) {
    case 'on_date':
      return `On activation: applies from ${moment(planned.validFrom)}.`;
    case 'late':
      return `On activation: its date has passed, so it applies from activation (about ${moment(planned.validFrom)}). Documents dated from ${moment(row.validFrom)} until then keep ${row.current ? valueText(row.current.value) : 'the value then in force'}.`;
    case 'skipped':
      return `On activation: not added, ${planned.reason}.`;
    case 'stale':
      return 'On activation: refused. An invoice series starts only on its 1 April, which has passed.';
  }
}

/** A golden case's result in one line. */
export const caseText = (c: PackCase) =>
  c.pass ? `${c.name}: passes.` : `${c.name}: ${c.problems.join('; ') || 'fails'}.`;

/** The problems core-api found in an uploaded file (422 PACK_INVALID), at most `limit`. */
export function importProblems(error: unknown, limit = 10): string[] {
  const details = (error as { error?: { details?: { problems?: unknown } } } | undefined)?.error
    ?.details;
  const problems = Array.isArray(details?.problems) ? details.problems : [];
  return problems.filter((p): p is string => typeof p === 'string').slice(0, limit);
}
