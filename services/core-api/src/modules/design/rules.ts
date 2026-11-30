// Design and architecture, the pure rules (docs/design/design-architecture.md; TX-01): the states
// of an engagement, a version and a fee milestone, who counts as a designer, and the checks on a
// brief, a fee schedule and a quantity schedule. Nothing here reads the database or the settings,
// so it is tested without either.
import { stateMachine } from '@platform/kernel';

// ---------------------------------------------------------------------------------------------
// States (§3)
// ---------------------------------------------------------------------------------------------

export const ENGAGEMENT_STATUSES = [
  'requested',
  'proposed',
  'active',
  'completed',
  'declined',
  'cancelled',
] as const;
export type EngagementStatus = (typeof ENGAGEMENT_STATUSES)[number];

/** §3: a proposal sent again while `proposed` is a revision, not a move (`canPropose`). */
export const ENGAGEMENT = stateMachine<EngagementStatus>('design_engagement', {
  requested: ['proposed', 'declined', 'cancelled'],
  proposed: ['active', 'declined', 'cancelled'],
  active: ['completed', 'cancelled'],
  completed: [],
  declined: [],
  cancelled: [],
});

/** The engagements that count against a customer's limit (DA3). */
export const OPEN_ENGAGEMENTS: readonly EngagementStatus[] = ['requested', 'proposed', 'active'];

export const canPropose = (status: EngagementStatus): boolean =>
  status === 'requested' || status === 'proposed';

export const VERSION_STATUSES = [
  'draft',
  'submitted',
  'changes_requested',
  'approved',
  'superseded',
] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];

export const VERSION = stateMachine<VersionStatus>('design_version', {
  draft: ['submitted'],
  submitted: ['approved', 'changes_requested'],
  changes_requested: [],
  approved: ['superseded'],
  superseded: [],
});

/**
 * TP-03 (design-fees-escrow.md §3) adds the money states of an escrow engagement: `funding` (a
 * checkout is out), `funded` (Payments holds it), `refunding` and `refunded` (the designer gave it
 * back). `due → paid` stays the record of a fee settled off the platform (record-only engagements).
 */
export const FEE_STATUSES = [
  'planned',
  'due',
  'funding',
  'funded',
  'paid',
  'waived',
  'refunding',
  'refunded',
] as const;
export type FeeStatus = (typeof FEE_STATUSES)[number];

export const FEE = stateMachine<FeeStatus>('design_fee', {
  planned: ['due', 'waived'],
  due: ['paid', 'waived', 'funding', 'funded'],
  funding: ['due', 'funded'],
  funded: ['paid', 'refunding'],
  paid: [],
  waived: [],
  refunding: ['refunded'],
  refunded: [],
});

export const DELIVERABLE_KINDS = ['concept', 'drawing'] as const;
export type DeliverableKind = (typeof DELIVERABLE_KINDS)[number];

export const PROFILE_STATUSES = ['draft', 'listed', 'unlisted'] as const;
export type ProfileStatus = (typeof PROFILE_STATUSES)[number];

export const PORTFOLIO_STATUSES = ['published', 'hidden'] as const;
export type PortfolioStatus = (typeof PORTFOLIO_STATUSES)[number];

export const QUANTITY_STATUSES = ['draft', 'published'] as const;
export type QuantityStatus = (typeof QUANTITY_STATUSES)[number];

// ---------------------------------------------------------------------------------------------
// Bounds (also the database's CHECKs; the settings hold the ones a business may change)
// ---------------------------------------------------------------------------------------------

export const TITLE_MAX = 120;
export const HEADLINE_MAX = 120;
export const ABOUT_MAX = 2_000;
export const SUMMARY_MAX = 1_000;
export const NOTE_MAX = 1_000;
export const FEE_NOTE_MAX = 200;
export const CITY_MAX = 60;
export const SHEET_REF_MAX = 20;
export const LIST_ITEM_MAX = 40;
export const PROFILE_LIST_MAX = 10;
export const PORTFOLIO_PHOTOS_MAX = 6;
export const BRIEF_BYTES_MAX = 20_000;
export const QUANTITY_ROWS_MAX = 200;
export const QUANTITY_SET_NOTE_MAX = 500;
export const HANDOFF_SETS_MAX = 10;
/** A fee milestone's most, in paise: far above any design fee, below the safe-integer limit. */
export const FEE_PAISE_MAX = 1_000_000_000_000n;
export const SHIPPED_TRADES = ['architecture', 'interior_design'] as const;
export const SHIPPED_WORK_KINDS = ['architecture', 'interior', 'landscape'] as const;

// ---------------------------------------------------------------------------------------------
// Who is a designer (DA2)
// ---------------------------------------------------------------------------------------------

/** What Network says of a business, as the rules need it. */
export interface DesignerFacts {
  orgId: string;
  name: string;
  kind: string;
  status: string;
  trades: readonly string[];
}

/** DA2: a vendor (verified when the business requires it) with one of the design trades. */
export function designerProblem(
  facts: DesignerFacts | undefined,
  terms: { trades: readonly string[]; requireVerified: boolean },
): string | undefined {
  if (!facts || facts.kind !== 'vendor') return 'This business is not a vendor on the platform.';
  if (terms.requireVerified && facts.status !== 'verified') {
    return 'This business is not verified yet.';
  }
  if (!facts.trades.some((trade) => terms.trades.includes(trade))) {
    return 'This business does not hold a design trade.';
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Words and lists
// ---------------------------------------------------------------------------------------------

/**
 * Characters no text of ours holds: controls, C1 controls, zero-width and bidirectional marks. A
 * line may hold none; a paragraph may hold the line breaks and tabs among the controls.
 */
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;
const HIDDEN_BUT_BREAKS =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;

const boundsProblem = (text: string, label: string, max: number, hidden: RegExp) => {
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > max) {
    return `${label} must be 1 to ${max} characters.`;
  }
  return hidden.test(trimmed) ? `${label} has characters that are not text.` : undefined;
};

/** One line of a person's words: trimmed, 1 to `max` characters, no hidden characters. */
export const lineProblem = (text: string, label: string, max: number): string | undefined =>
  boundsProblem(text, label, max, HIDDEN);

/** A paragraph or more (a scope, constraints): as a line, but line breaks and tabs are fine. */
export const textProblem = (text: string, label: string, max: number): string | undefined =>
  boundsProblem(text, label, max, HIDDEN_BUT_BREAKS);

/** A list of short words: at most `max`, each 1 to `LIST_ITEM_MAX`, none twice (case aside). */
export function wordsProblem(
  items: readonly string[],
  label: string,
  max: number,
): string | undefined {
  if (items.length > max) return `${label} takes at most ${max}.`;
  for (const item of items) {
    const wrong = lineProblem(item, label, LIST_ITEM_MAX);
    if (wrong) return wrong;
  }
  const keys = items.map((item) => item.trim().toLowerCase());
  return new Set(keys).size === keys.length ? undefined : `${label} lists one twice.`;
}

export const trimmed = (text: string): string => text.trim();

// ---------------------------------------------------------------------------------------------
// A brief (DA4)
// ---------------------------------------------------------------------------------------------

export interface BriefRoom {
  name: string;
  count: number;
}

/** What a customer tells a designer. The scope is their own words: personal data (DA9). */
export interface Brief {
  scope: string;
  plotAreaSqft?: number | undefined;
  builtUpAreaSqft?: number | undefined;
  floors?: number | undefined;
  rooms: BriefRoom[];
  styles: string[];
  /** The customer's budget as a band, in the customer's words (`₹40 to 60 lakh`), never a price. */
  budgetBand?: string | undefined;
  mustHaves?: string | undefined;
  constraints?: string | undefined;
}

export const SCOPE_MAX = 3_000;
export const BRIEF_TEXT_MAX = 1_000;
export const BRIEF_ROOMS_MAX = 30;
export const BRIEF_STYLES_MAX = 5;
export const AREA_SQFT_MAX = 10_000_000;
export const FLOORS_MAX = 200;
export const ROOM_COUNT_MAX = 50;

const whole = (value: number | undefined, label: string, min: number, max: number) =>
  value === undefined || (Number.isInteger(value) && value >= min && value <= max)
    ? undefined
    : `${label} must be a whole number from ${min} to ${max}.`;

/** The first thing wrong with a brief that a schema alone cannot say; undefined when it is fine. */
export function briefProblem(brief: Brief): string | undefined {
  const problems = [
    textProblem(brief.scope, 'The scope', SCOPE_MAX),
    whole(brief.plotAreaSqft, 'The plot area', 1, AREA_SQFT_MAX),
    whole(brief.builtUpAreaSqft, 'The built-up area', 1, AREA_SQFT_MAX),
    whole(brief.floors, 'The floors', 0, FLOORS_MAX),
    brief.rooms.length > BRIEF_ROOMS_MAX
      ? `A brief lists at most ${BRIEF_ROOMS_MAX} rooms.`
      : undefined,
    ...brief.rooms.flatMap((room) => [
      lineProblem(room.name, 'A room name', LIST_ITEM_MAX),
      whole(room.count, 'A room count', 1, ROOM_COUNT_MAX),
    ]),
    wordsProblem(brief.styles, 'Styles', BRIEF_STYLES_MAX),
    Buffer.byteLength(JSON.stringify(brief)) > BRIEF_BYTES_MAX
      ? 'The brief is too long.'
      : undefined,
    brief.budgetBand === undefined
      ? undefined
      : lineProblem(brief.budgetBand, 'The budget band', LIST_ITEM_MAX),
    brief.mustHaves === undefined
      ? undefined
      : textProblem(brief.mustHaves, 'The must-haves', BRIEF_TEXT_MAX),
    brief.constraints === undefined
      ? undefined
      : textProblem(brief.constraints, 'The constraints', BRIEF_TEXT_MAX),
  ];
  return problems.find((problem) => problem !== undefined);
}

/** What replaces a brief's words when their writer is erased (data-rights.md). */
export const ERASED_BRIEF = { erased: true } as const;

// ---------------------------------------------------------------------------------------------
// Fees (DA7)
// ---------------------------------------------------------------------------------------------

export interface FeeInput {
  title: string;
  /** Whole paise as a decimal string. */
  amountPaise: string;
  deliverableId?: string | undefined;
}

const PAISE = /^[1-9]\d{0,14}$/;

/** The first thing wrong with a fee schedule: its size, titles, amounts and deliverables. */
export function feesProblem(
  fees: readonly FeeInput[],
  max: number,
  deliverableIds: ReadonlySet<string>,
): string | undefined {
  if (fees.length > max) return `A fee schedule has at most ${max} milestones.`;
  for (const fee of fees) {
    const wrong = lineProblem(fee.title, 'A fee title', TITLE_MAX);
    if (wrong) return wrong;
    if (!PAISE.test(fee.amountPaise) || BigInt(fee.amountPaise) > FEE_PAISE_MAX) {
      return 'A fee amount must be a positive whole number of paise within the limit.';
    }
    if (fee.deliverableId !== undefined && !deliverableIds.has(fee.deliverableId)) {
      return 'A fee names a deliverable that is not part of this engagement.';
    }
  }
  return undefined;
}

/** DA7: the agreed fee is the milestones' sum, in paise. */
export const totalOf = (fees: readonly Pick<FeeInput, 'amountPaise'>[]): bigint =>
  fees.reduce((sum, fee) => sum + BigInt(fee.amountPaise), 0n);

/** DA7: a fee tied to a deliverable may be due only once that deliverable has an approved version. */
export function feeGateProblem(
  fee: { deliverableId: string | null },
  deliverable: { approvedVersionId: string | null } | undefined,
): string | undefined {
  if (fee.deliverableId === null) return undefined;
  return deliverable?.approvedVersionId
    ? undefined
    : 'This fee is tied to a deliverable the customer has not approved yet.';
}

/** The engagement may be completed when every fee has reached its end (paid, waived or refunded). */
export const feesSettled = (fees: readonly { status: FeeStatus }[]): boolean =>
  fees.every(
    (fee) => fee.status === 'paid' || fee.status === 'waived' || fee.status === 'refunded',
  );

// ---------------------------------------------------------------------------------------------
// Versions (DA5, DA6)
// ---------------------------------------------------------------------------------------------

/** A new version may start only when the latest was answered (or approved) and there is room. */
export function versionStartProblem(
  latest: VersionStatus | undefined,
  count: number,
  max: number,
): string | undefined {
  if (count >= max) return `A deliverable has at most ${max} versions.`;
  if (latest === undefined || latest === 'changes_requested' || latest === 'approved') {
    return undefined;
  }
  return 'Finish the latest version first: it is still a draft or waits for the customer.';
}

export interface VersionFile {
  mediaId: string;
  title: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  /** TP-03 (FE7): a working file, the customer's once the deliverable's fees are funded. */
  working?: boolean | undefined;
}

export function filesProblem(
  files: readonly { mediaId: string; title: string }[],
  max: number,
): string | undefined {
  if (files.length > max) return `A version has at most ${max} files.`;
  for (const file of files) {
    const wrong = lineProblem(file.title, 'A file title', TITLE_MAX);
    if (wrong) return wrong;
  }
  const ids = new Set(files.map((file) => file.mediaId));
  return ids.size === files.length ? undefined : 'Attach each file once.';
}

// ---------------------------------------------------------------------------------------------
// Quantities and the BOQ drafted from them (DA8)
// ---------------------------------------------------------------------------------------------

export interface QuantityRow {
  /** The drawing's sheet or detail the quantity is taken from. */
  ref?: string | undefined;
  item: string;
  size?: string | undefined;
  /** A positive plain decimal as a string, up to three decimal places. */
  quantity: string;
  unit: string;
  room?: string | undefined;
}

const QUANTITY = /^(0|[1-9]\d{0,8})(\.\d{1,3})?$/;
export const ITEM_MAX = 300;
export const UNIT_MAX = 20;
export const SIZE_MAX = 60;

/** Plain, positive and unambiguous: `1,200` and `1.200` are refused, never read (boq.md B7). */
export function quantityProblem(quantity: string): string | undefined {
  if (!QUANTITY.test(quantity) || Number(quantity) <= 0) {
    return 'A quantity is a plain positive number such as 120 or 12.5 (no commas).';
  }
  return undefined;
}

export function quantityRowsProblem(rows: readonly QuantityRow[]): string | undefined {
  if (rows.length === 0 || rows.length > QUANTITY_ROWS_MAX) {
    return `A quantity schedule has 1 to ${QUANTITY_ROWS_MAX} rows.`;
  }
  for (const row of rows) {
    const problems = [
      lineProblem(row.item, 'An item', ITEM_MAX),
      quantityProblem(row.quantity),
      lineProblem(row.unit, 'A unit', UNIT_MAX),
      row.size === undefined ? undefined : lineProblem(row.size, 'A size', SIZE_MAX),
      row.room === undefined ? undefined : lineProblem(row.room, 'A room', LIST_ITEM_MAX),
      row.ref === undefined ? undefined : lineProblem(row.ref, 'A reference', SHEET_REF_MAX),
    ];
    const wrong = problems.find((problem) => problem !== undefined);
    if (wrong) return wrong;
  }
  return undefined;
}

/** A BOQ row as the buyer's BOQ takes it (boq.md B1). */
export interface BoqDraftRow {
  item: string;
  size?: string | undefined;
  quantity: string;
  unit: string;
  room?: string | undefined;
}

/**
 * DA8: the rows of the schedules, in the order given, each as a BOQ row. The sheet reference goes
 * into the item's words (`Teak door (A-101)`), so the buyer sees where it came from and the
 * BOQ's own rules keep matching on the words.
 */
export function boqRowsOf(sets: readonly { rows: readonly QuantityRow[] }[]): BoqDraftRow[] {
  return sets.flatMap((set) =>
    set.rows.map((row) => ({
      item: row.ref ? `${row.item.trim()} (${row.ref.trim()})` : row.item.trim(),
      ...(row.size ? { size: row.size.trim() } : {}),
      quantity: row.quantity,
      unit: row.unit.trim(),
      ...(row.room ? { room: row.room.trim() } : {}),
    })),
  );
}
