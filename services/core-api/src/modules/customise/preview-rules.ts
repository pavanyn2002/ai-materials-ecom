// Previews (docs/design/adaptability.md §10.2, A6; R3-37): what a preview names and keeps, and the
// rule an activation meets: a money, tax, policy or approval change that a second person activates
// needs a preview of that exact revision, no older than 24 hours. A draft is never edited, so its
// id is its revision; a proposed pricing rule is named by its values. Pure.
import { AppError } from '@platform/kernel';
import type { ItemKind } from './kinds';

/** A6: how old a preview may be when the change it shows is activated. */
export const PREVIEW_MAX_AGE_MS = 24 * 60 * 60_000;
/** Samples an effect keeps at most (changed ones first). */
export const PREVIEW_SAMPLES = 20;
/** Drafts one preview names at most. */
export const MAX_PREVIEW_DRAFTS = 20;

/** The changes A6 names (adaptability.md §1). */
export const PREVIEWED_CHANGES = ['money', 'tax', 'policy', 'approval'] as const;
export type PreviewedChange = (typeof PREVIEWED_CHANGES)[number];

/** Pricing rules a preview re-prices with (`pricing_rules`, `POST /admin/pricing/rules`). */
export const PREVIEW_RULE_KINDS = ['commission', 'platform_fee'] as const;
export type PreviewRuleKind = (typeof PREVIEW_RULE_KINDS)[number];

/** A commission or platform-fee rule as it would be added; not a row until it is. */
export interface ProposedRule {
  kind: PreviewRuleKind;
  scope: string;
  rateBps: number | null;
  /** Whole paise, as on the wire. */
  amountPaise: string | null;
  /**
   * When it takes effect (ISO instant); null: from when it is added, as a setting's draft with no
   * start takes effect when activated, so a preview may be read for its 24 hours first.
   */
  effectiveFrom: string | null;
}

/** One draft a preview names, as it was when previewed. */
export type PreviewDraft =
  | { type: 'setting'; id: string; key: string; scope: string; validFrom: string | null }
  | { type: 'item'; id: string; kind: string; key: string; revision: number }
  | ({ type: 'pricing_rule' } & ProposedRule);

/** A setting value's draft as A6 finds it (`cfv_…`). */
export const settingDraftKey = (id: string): string => `setting:${id}`;
/** A definition revision's draft as A6 finds it (`cfi_…`). */
export const itemDraftKey = (id: string): string => `item:${id}`;

/**
 * A proposed rule by its values, so a preview names that exact rule and no other; a rule from when
 * it is added has `-` for its start.
 */
export const ruleDraftKey = (rule: ProposedRule): string =>
  [
    'pricing_rule',
    rule.kind,
    rule.scope,
    rule.rateBps ?? '-',
    rule.amountPaise ?? '-',
    rule.effectiveFrom === null ? '-' : new Date(rule.effectiveFrom).toISOString(),
  ].join('|');

export const draftKeyOf = (draft: PreviewDraft): string =>
  draft.type === 'setting'
    ? settingDraftKey(draft.id)
    : draft.type === 'item'
      ? itemDraftKey(draft.id)
      : ruleDraftKey(draft);

/** A sample's own fields: ids, places and amounts (never a person's name or contact, A7). */
export type PreviewSample = Record<string, unknown>;

/** One thing the drafts would change, counted, with samples. */
export interface PreviewEffect {
  /** `checkouts`, `quotes`, `releases`, `funding`, `contracts`, `policy_versions`, … */
  effect: string;
  /** The draft it is about (its key); null for the drafts together (open documents re-priced). */
  draft: string | null;
  /** What it shows, in words. */
  label: string;
  /** Samples are records placed in cities: each carries `city`, and scoped staff see theirs (C7). */
  placed: boolean;
  counts: Record<string, number>;
  /** At most PREVIEW_SAMPLES, those that change first. */
  samples: PreviewSample[];
  /** More were there than were looked at. */
  truncated: boolean;
  /** What it cannot tell, in words. */
  notes: string[];
  /** It could not be worked out (a code); the other effects stand. */
  failed?: string | undefined;
}

/** A6: whether a kind's two-person revisions are activated only after a fresh preview. */
export const kindPreviewed = (kind: Pick<ItemKind, 'statutory' | 'previewed'>): boolean =>
  kind.statutory === true || kind.previewed !== undefined;

/** A6: whether this revision's activation needs a fresh preview. */
export const itemNeedsPreview = (
  kind: Pick<ItemKind, 'statutory' | 'previewed'>,
  row: { twoPerson: boolean },
): boolean => row.twoPerson && kindPreviewed(kind);

/**
 * A6 at activation: the newest preview naming the draft, made at most 24 hours ago; its id.
 * Refused without one (`PREVIEW_REQUIRED`) or with an older one (`PREVIEW_STALE`).
 */
export function assertPreviewFresh(
  newest: { id: string; requestedAt: Date } | null,
  now: Date,
  key: string,
): string {
  if (!newest) {
    throw new AppError(
      'PREVIEW_REQUIRED',
      409,
      'Preview this change first: a money, tax, policy or approval change is activated only after a preview of this exact draft.',
      { draft: key },
    );
  }
  if (now.getTime() - newest.requestedAt.getTime() > PREVIEW_MAX_AGE_MS) {
    throw new AppError(
      'PREVIEW_STALE',
      409,
      'The preview of this change is more than 24 hours old; preview it again before activating it.',
      { draft: key, previewId: newest.id, previewedAt: newest.requestedAt.toISOString() },
    );
  }
  return newest.id;
}

/** Changed ones first, then the rest, at most PREVIEW_SAMPLES. */
export function pickSamples<T>(rows: readonly T[], changed: (row: T) => boolean): T[] {
  return [...rows.filter(changed), ...rows.filter((r) => !changed(r))].slice(0, PREVIEW_SAMPLES);
}

/** Whether a reader may see a record in a place (cities.md C7; `placeAllowedOf`). */
export type SampleAllowed = (place: { city: string; pincode: string | null }) => boolean;

/**
 * The effects as one reader sees them: counts are over every city, as the 30-day replay's are; a
 * placed sample only when the reader works in its place. A sample with no city is every city's,
 * as an Ops task or an approval with none is (`taskInScope`, `approvalInCities`).
 */
export function effectsFor(
  effects: readonly PreviewEffect[],
  allowed: SampleAllowed | undefined,
): PreviewEffect[] {
  if (!allowed) return [...effects];
  return effects.map((e) => {
    // An automation's dry run reads every city's records and its runs carry no city: a reader
    // scoped to cities gets none of it, as the dry-run route refuses them (R3-11 PVW-1).
    if (e.effect === 'dry_run' && !e.failed) {
      return failedEffect(e.effect, e.draft, e.label, 'AUTOMATIONS_SCOPED');
    }
    if (!e.placed) return e;
    return {
      ...e,
      samples: e.samples.filter(
        (s) =>
          typeof s.city !== 'string' ||
          allowed({ city: s.city, pincode: typeof s.pincode === 'string' ? s.pincode : null }),
      ),
    };
  });
}

/** An effect that could not be worked out: the code alone (never a value), the others stand. */
export const failedEffect = (
  effect: string,
  draft: string | null,
  label: string,
  code: string,
): PreviewEffect => ({
  effect,
  draft,
  label,
  placed: false,
  counts: {},
  samples: [],
  truncated: false,
  notes: [],
  failed: code,
});
