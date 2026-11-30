// A preview in words (docs/design/adaptability.md §10.2, A6; R3-37): which drafts need one before
// a second person activates them, what each effect counted, and each sample on one line. core-api
// works the preview out and refuses an activation without a fresh one; this only says it. Pure:
// unit-tested.
import { rupees } from './money';

/** A preview's id, as core-api makes it. */
export const PREVIEW_ID = /^cpv_[0-9A-HJKMNP-TV-Z]{26}$/;
/** A draft a preview may name: a setting's value (`cfv_…`) or a definition's revision (`cfi_…`). */
export const DRAFT_ID = /^(cfv|cfi)_[0-9A-HJKMNP-TV-Z]{26}$/;
/** Drafts one preview names at most (core-api's MAX_PREVIEW_DRAFTS). */
export const MAX_PREVIEW_DRAFTS = 20;

export type PreviewDraft =
  | { type: 'setting'; id: string; key: string; scope: string; validFrom: string | null }
  | { type: 'item'; id: string; kind: string; key: string; revision: number }
  | {
      type: 'pricing_rule';
      kind: 'commission' | 'platform_fee';
      scope: string;
      rateBps: number | null;
      amountPaise: string | null;
      /** Null: from when it is added. */
      effectiveFrom: string | null;
    };

export interface PreviewEffect {
  effect: string;
  draft: string | null;
  label: string;
  placed: boolean;
  counts: Record<string, number>;
  samples: Record<string, unknown>[];
  truncated: boolean;
  notes: string[];
  failed: string | null;
}

/**
 * A6 for a setting: a second person activates a money, tax or policy value only after a fresh
 * preview of it (core-api's `previewedChange`). `approval` is the registry's, as enforced.
 */
export function settingNeedsPreview(definition: {
  approval: 'one' | 'two';
  kind: string;
  policy: string | null;
  unit: string;
}): boolean {
  if (definition.approval !== 'two') return false;
  return (
    definition.kind === 'statutory' ||
    definition.policy !== null ||
    definition.unit === 'bps' ||
    definition.unit === 'paise'
  );
}

/**
 * A kind as `GET /admin/customise/kinds` lists it, read for `previewed`: optional here, so a kind
 * from a client generated before the field was added still fits (it then reads as not previewed).
 */
export type PreviewedKind = { kind: string; previewed?: boolean | undefined };

/** A6 for a definition: a two-person revision of a kind core-api says is previewed. */
export const itemNeedsPreview = (
  item: { twoPerson: boolean },
  kind: PreviewedKind | undefined,
): boolean => item.twoPerson && kind?.previewed === true;

/** Where a preview page sends the viewer back: the console, or the pricing page. */
export function previewReturn(value: unknown): string {
  return typeof value === 'string' &&
    /^\/(settings(\/[A-Za-z0-9_-][A-Za-z0-9._:-]*)*|admin\/pricing)$/.test(value)
    ? value
    : '/settings/approvals';
}

const COUNT_WORDS: Record<string, string> = {
  examined: 'looked at',
  changed: 'change',
  unchanged: 'stay as they are',
  unpriced: 'have no rule to price with',
  inFlight: 'in flight',
  wouldStop: 'would stop at a step',
  repinRefused: 'could not be moved onto it',
  total: 'recorded',
  autoApproved: 'let through on the coded approver',
  asked: 'asked',
  undetermined: 'cannot be told',
  caused: 'caused by automations',
  matched: 'matched',
  overBudget: 'over budget',
  samples: 'samples',
  withProblems: 'with problems',
  bumped: 'versions published',
  cases: 'cases',
  failing: 'failing',
  newlyFailing: 'failing because of the drafts',
  readingDrafts: 'reading the drafts',
  open: 'open',
};

/** An effect's counts in words: "2 change, 5 stay as they are"; zero counts left out. */
export function countsText(counts: Record<string, number>): string {
  const words = Object.entries(counts)
    .filter(([, n]) => n !== 0)
    .map(([key, n]) => {
      if (key.endsWith('Percent')) return `${key.slice(0, -'Percent'.length)} ${n}%`;
      return `${n} ${COUNT_WORDS[key] ?? key.replace(/_/g, ' ')}`;
    });
  return words.length > 0 ? words.join(', ') : 'Nothing to count.';
}

const text = (v: unknown) =>
  typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v);
const money = (v: unknown) => (typeof v === 'string' && /^-?\d+$/.test(v) ? rupees(v) : '—');

/** "₹590.00 → ₹826.00 (+₹236.00)" from a sample's figures both ways. */
export function changeText(figures: unknown): string {
  const f = (figures ?? {}) as {
    inForcePaise?: unknown;
    withDraftsPaise?: unknown;
    changePaise?: unknown;
  };
  if (typeof f.inForcePaise !== 'string' || typeof f.withDraftsPaise !== 'string') {
    return 'no rule to price with';
  }
  const change = typeof f.changePaise === 'string' ? f.changePaise : '0';
  const sign = change.startsWith('-') ? '−' : '+';
  const delta = change === '0' ? 'no change' : `${sign}${rupees(change.replace(/^-/, ''))}`;
  return `${money(f.inForcePaise)} → ${money(f.withDraftsPaise)} (${delta})`;
}

const where = (s: Record<string, unknown>) => (s.city ? ` (${text(s.city)})` : '');

/** One sample of an effect on one line, by what the effect is about. */
export function sampleText(effect: string, s: Record<string, unknown>): string {
  switch (effect) {
    case 'checkouts':
    case 'order_releases':
      return `${text(s.id)}${where(s)}: commission ${changeText(s)}`;
    case 'quotes':
      return `${text(s.id)}${where(s)}: commission ${changeText(s.commission)}; fee ${changeText(s.fee)}`;
    case 'funding':
      return `${text(s.id)}${where(s)}: fee ${changeText(s.fee)}`;
    case 'releases':
      return `${text(s.kind)} ${text(s.id)}${where(s)}: commission ${changeText(s.commission)}`;
    case 'contracts':
      return `${text(s.id)}${where(s)}: kept as drawn up, ${money(s.valuePaise)}`;
    case 'stage_work': {
      const waits = Array.isArray(s.waitsFor) ? s.waitsFor.map(text).join('; ') : '';
      const why = s.repinRefused
        ? `could not be moved onto it: waits for ${waits}`
        : s.stopsAt
          ? `would stop at ${text(s.stopsAt)}: waits for ${waits}`
          : 'goes on as before';
      return `${text(s.kind)} ${text(s.id)}${where(s)}, ${text(s.state)}: ${why}`;
    }
    case 'approval_replay':
      return `${text(s.approvalId)}${where(s)}, ${money(s.amountPaise)}: ${s.changed ? 'changes' : 'the same'}`;
    case 'dry_run':
      return `${text(s.eventType ?? 'schedule')} ${text(s.recordId)}: ${text(s.status)}`;
    case 'document_render': {
      const problems = Array.isArray(s.problems) ? s.problems.map(text) : [];
      return `Sample ${Number(s.sample) + 1}: ${problems.length === 0 ? 'passes' : problems.join('; ')}`;
    }
    case 'pack_coverage':
      return `${text(s.app)} › ${text(s.namespace)}: ${text(s.missing)} of ${text(s.total)} keys in English`;
    case 'open_enquiries':
      return `${text(s.id)}${where(s)}: ${text(s.status)}`;
    case 'policy_versions':
      return `${text(s.policy)}: ${text(s.from)} → ${text(s.to)} from ${text(s.at)}`;
    case 'golden_cases':
      return `${text(s.pack)} v${text(s.version)} ${text(s.name)}: ${s.pass ? 'passes' : 'fails'}`;
    default:
      return text(s.id) || JSON.stringify(s);
  }
}

/** A proposed rule in words: "Commission 7% on default, from …". */
export function ruleText(draft: Extract<PreviewDraft, { type: 'pricing_rule' }>): string {
  const what = draft.kind === 'commission' ? 'Commission' : 'Platform fee';
  const charge =
    draft.rateBps !== null ? `${draft.rateBps / 100}%` : rupees(draft.amountPaise ?? '0');
  return `${what} ${charge} on ${draft.scope}`;
}
