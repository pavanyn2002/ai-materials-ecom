// Restock suggestions and draft purchases in Seller Hub (docs/design/restock-suggestions.md §6;
// plan TD-22): each suggestion's figures said in words (every number core-api computed it
// from), the "Start a draft", "Save" and "Mark as placed" forms read into core-api's bodies, and
// the page's rows (each suggestion and draft line with its product and address). Pure:
// unit-tested. Nothing here, or behind it, orders anything.
import { count, plural } from './format';
import { MAX_STOCK, whole } from './offers';
import { OFFER_ID } from './paths';
import type { RestockDraftView, RestockSuggestionView, RestockView } from './types';

/** core-api's bounds (`restock-rules.ts`). */
export const SUPPLIER_NAME_MAX = 120;
export const REFERENCE_MAX = 60;
export const NOTE_MAX = 500;
export const LINES_MAX = 200;

export const DRAFT_ID = /^rsd_[0-9A-HJKMNP-TV-Z]{26}$/;

export type Verdict = RestockSuggestionView['verdict'];
export type Basis = RestockSuggestionView['basis'];
export type DraftStatus = RestockDraftView['status'];

/** Each state as the page says it. */
export const STATUS_WORDS: Record<DraftStatus, string> = {
  draft: 'Draft',
  placed: 'Placed',
  closed: 'Closed',
  discarded: 'Discarded',
};

/** Why nothing is suggested, in a few words. */
export const VERDICT_WORDS: Record<Verdict, string> = {
  order: 'Order now',
  enough: 'Enough for now',
  no_history: 'Too little history',
  no_sales: 'No net sales in the window',
  sparse: 'Too few days with a sale',
};

export type Read<T> = { body: T } | { error: string };

export interface Line {
  offerId: string;
  quantity: number;
}
export interface Words {
  supplierName?: string;
  reference?: string;
  note?: string;
}
export type StartBody = { lines: Line[] } & Words;
export type EditBody = StartBody & { version: number };

const optional = (raw: string | undefined, max: number): string | undefined | false => {
  const text = (raw ?? '').trim();
  if (!text) return undefined;
  return text.length <= max ? text : false;
};

/** The supplier's name, a reference and a note: each optional and short. */
function words(fields: Record<string, string>): Words | undefined {
  const supplierName = optional(fields['supplierName'], SUPPLIER_NAME_MAX);
  const reference = optional(fields['reference'], REFERENCE_MAX);
  const note = optional(fields['note'], NOTE_MAX);
  if (supplierName === false || reference === false || note === false) return undefined;
  return {
    ...(supplierName ? { supplierName } : {}),
    ...(reference ? { reference } : {}),
    ...(note ? { note } : {}),
  };
}

/** The name of a product's units field on either form. */
export const unitsField = (offerId: string) => `units:${offerId}`;

/**
 * "Start a draft": the ticked products, each with the units typed beside it (the suggestion
 * until the person changes it).
 */
export function startBody(
  picked: readonly string[],
  fields: Record<string, string>,
): Read<StartBody> {
  const ids = [...new Set(picked)];
  if (ids.length === 0) return { error: 'restock_pick' };
  if (ids.length > LINES_MAX) return { error: 'restock_many' };
  if (!ids.every((id) => OFFER_ID.test(id))) return { error: 'form' };
  const lines: Line[] = [];
  for (const offerId of ids) {
    const quantity = whole(fields[unitsField(offerId)] ?? '', MAX_STOCK);
    if (!quantity) return { error: 'restock_units' };
    lines.push({ offerId, quantity });
  }
  const said = words(fields);
  if (!said) return { error: 'restock_words' };
  return { body: { lines, ...said } };
}

/**
 * "Save": each of the draft's products with its units; one left blank or at 0 is taken off the
 * draft. A draft with nothing left is discarded instead.
 */
export function editBody(
  offerIds: readonly string[],
  fields: Record<string, string>,
): Read<EditBody> {
  const version = whole(fields['version'] ?? '', 1_000_000);
  if (!version || !offerIds.every((id) => OFFER_ID.test(id))) return { error: 'form' };
  const lines: Line[] = [];
  for (const offerId of offerIds) {
    const quantity = whole(fields[unitsField(offerId)] ?? '', MAX_STOCK);
    if (quantity === undefined) return { error: 'restock_units' };
    if (quantity) lines.push({ offerId, quantity });
  }
  if (lines.length === 0) return { error: 'restock_empty' };
  const said = words(fields);
  if (!said) return { error: 'restock_words' };
  return { body: { version, lines, ...said } };
}

/** "Mark as placed": the person's own order reference, if any. */
export function placeBody(fields: Record<string, string>): Read<{ reference?: string }> {
  const reference = optional(fields['reference'], REFERENCE_MAX);
  if (reference === false) return { error: 'restock_words' };
  return { body: reference ? { reference } : {} };
}

/**
 * core-api's refusals as this page says them: the stock code the offer forms share means
 * something else here.
 */
export const restockError = (code: string) =>
  code === 'STOCK_UNTRACKED' ? 'restock_untracked' : code;

const days = (n: number) => plural(n, 'day');
/** Units a day to one decimal: "2", "0.3". */
export const rate = (basis: Pick<Basis, 'netSold' | 'daysCounted'>) =>
  String(Math.round((basis.netSold * 10) / basis.daysCounted) / 10);

/**
 * RS1: a suggestion's figures in sentences, in the order the number was worked out: the sales,
 * what is in stock and coming, the assumptions, then the answer or why there is none.
 */
export function explain(
  s: Pick<RestockSuggestionView, 'verdict' | 'suggested' | 'basis'>,
  needs: Pick<RestockView, 'minHistoryDays' | 'minSaleDays'>,
): string[] {
  const b = s.basis;
  if (s.verdict === 'no_history') {
    return [
      `Stock tracked for ${days(b.historyDays)}. Suggestions start after ${days(needs.minHistoryDays)} of history.`,
    ];
  }
  const back = b.returned > 0 ? ` and ${count(b.returned)} came back` : '';
  const sales = [`Sold ${count(b.sold)}${back} in the last ${days(b.windowDays)}.`];
  if (b.oneOff) {
    sales.push(
      `${count(b.oneOff.units)} sold on ${b.oneOff.day} alone: left out as a one-off order.`,
    );
  }
  if (s.verdict === 'no_sales') return [...sales, 'Nothing sold to work a rate from.'];
  if (s.verdict === 'sparse') {
    return [
      ...sales,
      `Sold on ${days(b.saleDays)} only. Suggestions need sales on ${days(needs.minSaleDays)}.`,
    ];
  }
  const coming = [
    b.inTransit > 0 ? `${count(b.inTransit)} on the way from another address` : '',
    b.placed > 0 ? `${count(b.placed)} on orders you placed` : '',
  ].filter(Boolean);
  return [
    ...sales,
    `Counted ${count(b.netSold)} over ${days(b.daysCounted)}: about ${rate(b)} a day.${b.historyDays > b.windowDays ? ` The ${days(b.windowDays)} before: ${count(b.previousNetSold)}.` : ''}`,
    `${count(b.onHand)} on hand, ${count(b.held)} held for orders${coming.map((c) => `, ${c}`).join('')}: ${count(b.position)} to sell.`,
    `A delivery takes ${days(b.leadTimeDays)} (${count(b.reorderPoint - b.safetyStock)} sell meanwhile), ${count(b.safetyStock)} kept as safety (${days(b.safetyDays)} of sales): reorder at ${count(b.reorderPoint)} or fewer.`,
    s.verdict === 'order'
      ? `An order covers ${days(b.coverDays)} more: stock up to ${count(b.orderUpTo)}, so order ${count(b.orderUpTo)} − ${count(b.position)} = ${count(s.suggested)}.`
      : b.position > b.reorderPoint
        ? `${count(b.position)} is above ${count(b.reorderPoint)}: nothing to order yet.`
        : `Already at the ${count(b.orderUpTo)} an order would bring it to: nothing to order yet.`,
  ];
}

/** "8 days left", "none left", or nothing to say without a rate. */
export function stockLeft(basis: Pick<Basis, 'daysOfStock'>): string | null {
  if (basis.daysOfStock === null) return null;
  return basis.daysOfStock === 0 ? 'None left to sell' : `${days(basis.daysOfStock)} of stock left`;
}

/** The supplier's assumptions in force, in one line. */
export function assumptions(view: RestockView): string {
  return `Worked out from the last ${days(view.windowDays)} of sales, a delivery taking ${days(view.leadTimeDays)}, ${days(view.safetyDays)} of sales kept as safety and an order covering ${days(view.coverDays)}. A product needs ${days(view.minHistoryDays)} of history and sales on ${days(view.minSaleDays)}.`;
}

type Named = Pick<RestockSuggestionView, 'title' | 'sku' | 'locationCode'>;

/** A product and where it is kept, by name. */
export interface Product {
  product: string;
  sku: string | null;
  place: string | null;
}

/** A suggestion's or a draft line's product and address, as core-api named them. */
export function productOf(named: Named): Product {
  return {
    product: named.title || named.sku || 'A product no longer listed',
    sku: named.sku || null,
    place: named.locationCode,
  };
}

export interface SuggestionRow extends Product {
  suggestion: RestockSuggestionView;
}

/** The suggestions as the page shows them: those to order, then the rest with why not. */
export function suggestionRows(suggestions: readonly RestockSuggestionView[]): {
  toOrder: SuggestionRow[];
  rest: SuggestionRow[];
} {
  const rows = suggestions.map((suggestion) => ({ suggestion, ...productOf(suggestion) }));
  return {
    toOrder: rows.filter((r) => r.suggestion.verdict === 'order'),
    rest: rows.filter((r) => r.suggestion.verdict !== 'order'),
  };
}

/** A draft's units in all: "3 products, 120 units". */
export function draftTotal(draft: Pick<RestockDraftView, 'lines'>): string {
  const units = draft.lines.reduce((total, line) => total + line.quantity, 0);
  return `${plural(draft.lines.length, 'product')}, ${plural(units, 'unit')}`;
}
