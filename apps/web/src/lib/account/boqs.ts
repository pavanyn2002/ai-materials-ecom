// A buyer's BOQs (docs/design/boq.md §2–§4, B6–B8): each state, source and row's match in words, a
// row's quantity as it goes in the cart with its working (B4), where it was read and what is left to
// review (TD-02), its corrections and its progress to an order, rows by room, and the forms read
// into core-api's bodies (made from rows, a template or a board, in batches; a row fixed or
// corrected). Pure, so unit-tested.
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libAccountBoqs } from '../../i18n/messages/lib-account-boqs';
import { BOQ_LIMITS, BOQ_ROWS_CEILING, MAX_BOQ_NAME, MAX_BOQ_ROWS } from './boq-file';
import { ownershipOf } from './boq-owners';
import { type Tone } from './format';
import { errorText } from './messages';
import type { BoqRowView, BoqSummaryView, BoqView } from './types';

export const BOQ_ID = /^boq_[0-9A-HJKMNP-TV-Z]{26}$/;
const VARIANT_ID = /^var_[0-9A-HJKMNP-TV-Z]{26}$/;
const BOARD_ID = /^brd_[0-9A-HJKMNP-TV-Z]{26}$/;
export const MEDIA_ID = /^med_[0-9A-HJKMNP-TV-Z]{26}$/;
/** A checkout line's most (commerce rules.ts MAX_LINE_QUANTITY). */
export const MAX_BOQ_QUANTITY = 100_000;

const t = (locale: Locale) => translator(locale, libAccountBoqs);

const BOQ_TONE: Record<BoqView['status'], Tone> = {
  review: 'waiting',
  carted: 'done',
  discarded: 'neutral',
};

/** A BOQ's state in words, and its tone. */
export const boqStatus = (
  status: BoqView['status'],
  locale: Locale,
): { label: string; tone: Tone } => ({
  label: t(locale)(`status.${status}`),
  tone: BOQ_TONE[status],
});

/** Where a BOQ came from, in words. */
export const boqSource = (source: BoqView['source'], locale: Locale): string =>
  t(locale)(`source.${source}`);

/** "12 rows · 9 matched". */
export const boqCounts = (
  counts: Pick<BoqSummaryView['counts'], 'rows' | 'matched'>,
  locale: Locale,
) => t(locale)('counts', { rows: counts.rows, matched: counts.matched });

/** The same counts from a BOQ's rows. */
export const rowCounts = (rows: readonly BoqRowView[]) => ({
  rows: rows.length,
  matched: rows.filter((r) => r.match.status === 'matched').length,
});

/** B2: an AI match is labelled until the buyer confirms it. */
export const needsConfirming = (row: BoqRowView) =>
  row.match.status === 'matched' && row.match.source === 'ai' && !row.match.confirmed;

const MATCH_TONE: Record<BoqRowView['match']['status'], Tone> = {
  matched: 'done',
  ambiguous: 'waiting',
  unmatched: 'problem',
  left_out: 'neutral',
};

export function matchLabel(row: BoqRowView, locale: Locale): { label: string; tone: Tone } {
  const say = t(locale);
  if (needsConfirming(row)) return { label: say('matchAi'), tone: 'waiting' };
  return { label: say(`match.${row.match.status}`), tone: MATCH_TONE[row.match.status] };
}

/** A count as BOQs write it: "no", "nos", "Nos.". */
const COUNT_UNIT = /^nos?\.?$/i;

/** A unit as given, a count agreeing with its number ("1 no.", "4 nos."). */
const unitText = (quantity: string, unit: string) =>
  COUNT_UNIT.test(unit.trim()) ? (Number(quantity) === 1 ? 'no.' : 'nos.') : unit;

/** The row's quantity as given, with its unit: "186 sq ft"; one waiting for review, as written. */
const givenText = (row: Pick<BoqRowView, 'quantity' | 'unit' | 'source'>) => {
  const quantity = row.quantity ?? row.source?.cells.quantity ?? '?';
  return `${quantity}${row.unit ? ` ${unitText(quantity, row.unit)}` : ''}`;
};

/** The row as given: "186 sq ft of 600 × 600 mm floor tile". */
export const rowText = (
  row: Pick<BoqRowView, 'item' | 'size' | 'quantity' | 'unit' | 'source'>,
  locale: Locale,
) => {
  if (row.quantity === null && !row.source?.cells.quantity) return row.item;
  const given = givenText(row);
  return row.size
    ? t(locale)('rowSized', { given, item: row.item, size: row.size })
    : t(locale)('row', { given, item: row.item });
};

const LITRES = new Set(['l', 'lt', 'ltr', 'ltrs', 'lit', 'litre', 'litres', 'liter', 'liters']);
const isLitres = (unit: string | null) =>
  LITRES.has((unit ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ''));

const percent = (bps: number) => String(Math.round(bps) / 100);

/** B4's working as core-api did it (TD-02): coverage, wastage and the exact count. */
function detailText(row: BoqRowView, locale: Locale): string | null {
  const d = row.conversionDetail;
  const n = row.cartQuantity;
  if (!d || n === null) return null;
  const say = t(locale);
  const given = givenText(row);
  // i18n-ignore: unit symbols, written the same in every language the site has
  const per = d.perUnit === 'sqm' ? 'm²' : d.perUnit === 'l' ? 'L' : 'sq ft';
  if (d.basis === 'area') {
    return say(d.container === 'roll' ? 'workRolls' : 'workBoxes', {
      given,
      wastage: percent(d.wastageBps),
      exact: d.exact,
      per: `${d.per} ${per}`,
      n,
    });
  }
  if (d.basis === 'litres') {
    return say('workPacks', { given, exact: d.exact, per: `${d.per} L`, n });
  }
  return null;
}

/** B4 in words: how the row's quantity became what goes in the cart; null with no match. */
export function conversionText(row: BoqRowView, locale: Locale): string | null {
  const say = t(locale);
  const n = row.cartQuantity;
  if (n === null || row.conversion === null) return null;
  const given = givenText(row);
  if (row.conversion === 'converted') {
    const worked = detailText(row, locale);
    if (worked) return worked;
    // A row converted before TD-02 kept no working: its wastage is not known, so none is said.
    return isLitres(row.unit) ? say('convPacks', { given, n }) : say('convWorked', { given, n });
  }
  if (row.conversion === 'as_given') return say('convAsGiven', { n });
  return say('convUnclear', { given, n });
}

/** B6: where the row was read: "Sheet “Ground floor”, line 4", "Line 4", "PDF page 2". */
export function sourceText(row: Pick<BoqRowView, 'source'>, locale: Locale): string | null {
  const s = row.source;
  if (!s) return null;
  const say = t(locale);
  if (s.page !== null) return say('fromPage', { page: s.page });
  if (s.line === null) return null;
  return s.sheet
    ? say('fromSheetLine', { sheet: s.sheet, line: s.line })
    : say('fromLine', { line: s.line });
}

/** B6: the cells as written, for the row to show beside what is in force. */
export const writtenText = (row: Pick<BoqRowView, 'source'>): string | null => {
  const cells = row.source?.cells;
  if (!cells) return null;
  const parts = [cells.item, cells.size, cells.quantity, cells.unit, cells.room].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
};

/** B7: what the row asks the buyer to look at, in words; blocking ones first. */
export const reviewTexts = (row: Pick<BoqRowView, 'review'>, locale: Locale): string[] =>
  row.review.map((flag) => t(locale)(`review.${flag}`));

/** B7: a row the cart holds back until the buyer reviews it. */
export const awaitsReview = (row: Pick<BoqRowView, 'review' | 'match'>) =>
  row.match.status !== 'left_out' &&
  row.review.some((f) => f === 'ambiguous_decimal' || f === 'heading' || f === 'pdf_draft');

/**
 * B7: one correction in words: "quantity: 1,200 → 1200"; a PDF draft saved unchanged (B9) is
 * "accepted as read".
 */
export function correctionText(c: BoqRowView['corrections'][number], locale: Locale): string {
  const say = t(locale);
  const fields = Object.keys(c.after) as (keyof typeof c.after)[];
  if (fields.length === 0) return say('acceptedAsRead');
  return fields
    .map((field) =>
      say('corrected', {
        field: say(`field.${field}`),
        before: c.before[field] ?? say('blank'),
        after: c.after[field] ?? say('blank'),
      }),
    )
    .join('; ');
}

/** B8: the row's progress in words; null when neither in the cart nor ordered. */
export const progressLabel = (
  row: Pick<BoqRowView, 'progress'>,
  locale: Locale,
): { label: string; tone: Tone } | null =>
  row.progress
    ? {
        label: t(locale)(`progress.${row.progress}`),
        tone: row.progress === 'ordered' ? 'done' : 'waiting',
      }
    : null;

/** B6: an upload still coming in batches: the rows kept and the rows it said it has. */
export const importing = (boq: Pick<BoqView, 'expectedRows' | 'rows'>) =>
  boq.expectedRows !== null && boq.rows.length < boq.expectedRows
    ? { kept: boq.rows.length, expected: boq.expectedRows }
    : null;

/** Rows by room in the order rooms first appear; rows without one last. */
export function byRoom(
  rows: readonly BoqRowView[],
  locale: Locale,
): { room: string; rows: BoqRowView[] }[] {
  const rooms = new Map<string, BoqRowView[]>();
  const other: BoqRowView[] = [];
  for (const row of rows) {
    if (!row.room) other.push(row);
    else rooms.set(row.room, [...(rooms.get(row.room) ?? []), row]);
  }
  const grouped = [...rooms].map(([room, list]) => ({ room, rows: list }));
  return other.length > 0 ? [...grouped, { room: t(locale)('noRoom'), rows: other }] : grouped;
}

/**
 * The assist and the cart are offered while the BOQ is not deleted; the assist for rows naming
 * something (not a heading) that the buyer has seen (not a PDF draft yet to save, B9).
 */
export const canAssist = (boq: Pick<BoqView, 'status' | 'rows'>) =>
  boq.status !== 'discarded' &&
  boq.rows.some(
    (r) =>
      (r.match.status === 'unmatched' || r.match.status === 'ambiguous') &&
      !r.review.includes('heading') &&
      !r.review.includes('pdf_draft'),
  );

/** B8: something left to cart: a matched row not yet bought. */
/** TD-03: rows matched and not yet in a cart, a live request for bids or an order. */
export const canAskForBids = (boq: Pick<BoqView, 'status' | 'rows'>) =>
  boq.status !== 'discarded' &&
  boq.rows.some((r) => r.match.status === 'matched' && r.progress === null);

export const canCart = (boq: Pick<BoqView, 'status' | 'rows'>) =>
  boq.status !== 'discarded' &&
  boq.rows.some((r) => r.match.status === 'matched' && r.progress !== 'ordered');

/** The newest first; deleted ones are not listed. */
export const listed = (boqs: readonly BoqSummaryView[]) =>
  boqs
    .filter((b) => b.status !== 'discarded')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

// ── Forms ───────────────────────────────────────────────────────────────────────────────────────

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const L = BOQ_LIMITS;

/** B6: where the row was read, as the uploader sends it (routes-boqs.ts `SourceInput`). */
const SourceBody = z.strictObject({
  sheet: z.string().trim().max(100).nullable(),
  line: z.number().int().min(1).max(1_000_000),
  page: z.null(),
  cells: z.strictObject({
    item: z.string().max(L.item).optional(),
    size: z.string().max(L.size).optional(),
    quantity: z.string().max(L.quantity).optional(),
    unit: z.string().max(L.unit).optional(),
    room: z.string().max(L.room).optional(),
  }),
  quantityIsNumber: z.literal(true).optional(),
});

/** The rows the uploader sends, checked again (routes-boqs.ts `RowInput`, B1, B6). */
const RowBody = z.strictObject({
  item: z.string().trim().min(1).max(L.item),
  size: z.string().trim().max(L.size).optional(),
  /** Absent only for a row read from a file, for review (B7). */
  quantity: z
    .string()
    .trim()
    .regex(/^\d{1,9}(\.\d{1,4})?$/)
    .optional(),
  unit: z.string().trim().max(L.unit).optional(),
  room: z.string().trim().max(L.room).optional(),
  source: SourceBody.optional(),
});
const Rows = z
  .array(RowBody)
  .min(1)
  .max(BOQ_ROWS_CEILING)
  .refine((rows) => rows.every((r) => r.quantity !== undefined || r.source !== undefined));
export type BoqRowInput = z.infer<typeof RowBody>;

/** B11: the business (and its site) a BOQ is made for; none for the customer's own. */
type Owned = { orgId?: string; contextId?: string };

export type NewBoq = Owned &
  (
    | { name: string; rows: BoqRowInput[]; expectedRows?: number; sourceMediaId?: string }
    | { name: string; templateKey: string }
    | { name: string; boardId: string }
  );

/** B6: the upload's declared rows, when it comes in batches. */
const ExpectedRows = z.coerce.number().int().min(1).max(BOQ_ROWS_CEILING);

/** "Make the BOQ": its name and one of the rows (JSON), a template's key or a board. */
export function parseNewBoq(form: FormData): Parsed<NewBoq> {
  const name = text(form, 'name');
  if (!name || name.length > MAX_BOQ_NAME) return { ok: false, error: 'boq_name' };
  const ownership = ownershipOf(form);
  if (!ownership.ok) return { ok: false, error: 'form' };
  const owned = ownership.value;
  const templateKey = text(form, 'templateKey');
  if (templateKey) {
    return /^[a-z0-9][a-z0-9_.-]{0,99}$/.test(templateKey)
      ? { ok: true, value: { name, templateKey, ...owned } }
      : { ok: false, error: 'form' };
  }
  const boardId = text(form, 'boardId');
  if (boardId) {
    return BOARD_ID.test(boardId)
      ? { ok: true, value: { name, boardId, ...owned } }
      : { ok: false, error: 'form' };
  }
  let json: unknown;
  try {
    json = JSON.parse(text(form, 'rows'));
  } catch {
    return { ok: false, error: 'boq_rows' };
  }
  const rows = Rows.safeParse(json);
  if (!rows.success) return { ok: false, error: 'boq_rows' };
  const expected = text(form, 'expectedRows');
  const expectedRows = expected ? ExpectedRows.safeParse(expected) : null;
  if (expectedRows && !expectedRows.success) return { ok: false, error: 'boq_rows' };
  const media = text(form, 'sourceMediaId');
  if (media && !MEDIA_ID.test(media)) return { ok: false, error: 'form' };
  return {
    ok: true,
    value: {
      name,
      rows: rows.data,
      ...(expectedRows ? { expectedRows: expectedRows.data } : {}),
      ...(media ? { sourceMediaId: media } : {}),
      ...owned,
    },
  };
}

/** §4, B6: a later batch, as the uploader hands it to the server action. */
const Batch = z.strictObject({
  boqId: z.string().regex(BOQ_ID),
  fromRowNo: z.number().int().min(1).max(BOQ_ROWS_CEILING),
  rows: Rows,
});
export type BoqBatch = z.infer<typeof Batch>;

export const parseBatch = (input: unknown): Parsed<BoqBatch> => {
  const batch = Batch.safeParse(input);
  return batch.success ? { ok: true, value: batch.data } : { ok: false, error: 'boq_rows' };
};

export interface RowFix {
  rowNo: number;
  body: { variantId?: string; leftOut?: true; quantity?: number };
}

const rowNoOf = (form: FormData) => {
  const rowNo = Number(text(form, 'rowNo'));
  return Number.isInteger(rowNo) && rowNo >= 1 && rowNo <= BOQ_ROWS_CEILING ? rowNo : null;
};

/**
 * A row's form: a candidate (`choice`), or "leave" for leaving it out, and the quantity to buy;
 * "Confirm this match" sends the AI's variant as `confirm` (B2: the same variant, now the buyer's).
 */
export function parseRowFix(form: FormData): Parsed<RowFix> {
  const rowNo = rowNoOf(form);
  if (rowNo === null) return { ok: false, error: 'form' };
  const choice = text(form, 'confirm') || text(form, 'choice');
  if (choice === 'leave') return { ok: true, value: { rowNo, body: { leftOut: true } } };
  const given = text(form, 'quantity');
  const quantity = /^\d{1,6}$/.test(given) ? Number(given) : NaN;
  if (given && !(quantity >= 1 && quantity <= MAX_BOQ_QUANTITY)) {
    return { ok: false, error: 'boq_quantity' };
  }
  const withQuantity = given ? { quantity } : {};
  if (VARIANT_ID.test(choice)) {
    return { ok: true, value: { rowNo, body: { variantId: choice, ...withQuantity } } };
  }
  return given
    ? { ok: true, value: { rowNo, body: withQuantity } }
    : { ok: false, error: 'boq_choice' };
}

export interface RowCorrection {
  rowNo: number;
  body: {
    item: string;
    size: string | null;
    quantity: string;
    unit: string | null;
    room: string | null;
  };
}

/**
 * B7: a row's values as the buyer corrects them: every field sent (core-api keeps only the ones
 * that changed), an empty optional field cleared; the item and a plain quantity required.
 */
export function parseCorrection(form: FormData): Parsed<RowCorrection> {
  const rowNo = rowNoOf(form);
  if (rowNo === null) return { ok: false, error: 'form' };
  const item = text(form, 'item');
  const quantity = text(form, 'quantity');
  const optional = (name: 'size' | 'unit' | 'room') => text(form, name) || null;
  const tooLong = (['size', 'unit', 'room'] as const).some((n) => text(form, n).length > L[n]);
  if (!item || item.length > L.item || tooLong) return { ok: false, error: 'boq_correction' };
  if (!/^\d{1,9}(\.\d{1,4})?$/.test(quantity) || !/[1-9]/.test(quantity)) {
    return { ok: false, error: 'boq_correction' };
  }
  return {
    ok: true,
    value: {
      rowNo,
      body: {
        item,
        size: optional('size'),
        quantity,
        unit: optional('unit'),
        room: optional('room'),
      },
    },
  };
}

// ── The cart's answer and the AI's ──────────────────────────────────────────────────────────────

const SKIP_CODE = /^[A-Za-z_]{2,60}$/;

/** The rows the cart refused, for the URL: `3.CART_FULL,5.variant_unavailable`. */
export const skippedParam = (skipped: readonly { rowNo: number; code: string }[]) =>
  skipped
    .filter((s) => SKIP_CODE.test(s.code))
    .map((s) => `${s.rowNo}.${s.code}`)
    .join(',');

/** The skipped rows from the URL: well-formed ones only, at most a BOQ's rows. */
export function readSkipped(value: string | undefined): { rowNo: number; code: string }[] {
  return (value ?? '')
    .split(',')
    .slice(0, BOQ_ROWS_CEILING)
    .flatMap((part) => {
      const [no, code = ''] = part.split('.');
      const rowNo = Number(no);
      return Number.isInteger(rowNo) &&
        rowNo >= 1 &&
        rowNo <= BOQ_ROWS_CEILING &&
        SKIP_CODE.test(code)
        ? [{ rowNo, code }]
        : [];
    });
}

/** B5: the rows waiting for room in the cart, for the URL: `7,8,9`. */
export const remainingParam = (rowNos: readonly number[]) => rowNos.join(',');

/** The remaining rows from the URL: well-formed ones only. */
export const readRemaining = (value: string | undefined): number[] =>
  (value ?? '')
    .split(',')
    .slice(0, BOQ_ROWS_CEILING)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= BOQ_ROWS_CEILING);

/** Why the cart refused a row, in words. */
export const skipText = (code: string, locale: Locale) => {
  const key = `skip.${code}`;
  if (!hasKey(libAccountBoqs, key)) return t(locale)('skipOther');
  return t(locale)(key, { max: MAX_BOQ_QUANTITY.toLocaleString('en-IN') });
};

/** §5.5: an assist that answered no draft, as the error code the review shows. */
export const assistError = (reason: string) =>
  reason === 'disabled' || reason === 'quota' || reason === 'failed'
    ? `assist_${reason}`
    : 'assist_refused';

/** A BOQ error code in words; other codes as the customer area says them. */
export const boqErrorText = (
  code: string | undefined,
  locale: Locale,
  maxRows: number = MAX_BOQ_ROWS,
) => {
  const key = `error.${code}`;
  if (!code || !hasKey(libAccountBoqs, key)) return errorText(code, locale);
  return t(locale)(key, {
    max:
      code === 'boq_name'
        ? MAX_BOQ_NAME
        : code === 'boq_rows'
          ? maxRows
          : MAX_BOQ_QUANTITY.toLocaleString('en-IN'),
  });
};
