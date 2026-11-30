// A buyer's RFQs for bulk quantities (docs/design/rfqs.md §1, §3, §4): each state in words, the
// bids that answer each line side by side (cheapest first), which bids can still be accepted (R4),
// and the request and order forms read into core-api's bodies. Pure, so unit-tested.
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libAccountRfqs } from '../../i18n/messages/lib-account-rfqs';
import { errorText } from './messages';
import { istToday, type Tone } from './format';
import { optionsByBid, problemText, stockText } from './rfq-compare';
import type { RfqCompareView, RfqView } from './types';

export const RFQ_ID = /^rfq_[0-9A-HJKMNP-TV-Z]{26}$/;
const BID_ID = /^rfb_[0-9A-HJKMNP-TV-Z]{26}$/;
const ADR_ID = /^adr_[0-9A-HJKMNP-TV-Z]{26}$/;
const CAT_ID = /^cat_[0-9A-HJKMNP-TV-Z]{26}$/;
/** The rows the request form shows at first, and the most it shows (the API takes up to 50, R1). */
export const RFQ_ROWS = 5;
export const MAX_RFQ_ROWS = 10;
/** R1: a checkout line's most. */
export const MAX_RFQ_QUANTITY = 100_000;

export type RfqBid = RfqView['bids'][number];
export type RfqLine = RfqView['lines'][number];

const t = (locale: Locale) => translator(locale, libAccountRfqs);

const RFQ_TONE: Record<RfqView['status'], Tone> = {
  open: 'waiting',
  ordering: 'waiting',
  ordered: 'done',
  cancelled: 'neutral',
  expired: 'neutral',
};

/** An RFQ's state in words, and its tone. */
export const rfqStatus = (
  status: RfqView['status'],
  locale: Locale,
): { label: string; tone: Tone } => ({
  label: t(locale)(`status.${status}`),
  tone: RFQ_TONE[status],
});

/** "3 items · 2 bids". */
export const rfqCounts = (rfq: Pick<RfqView, 'lines' | 'bids'>, locale: Locale) =>
  t(locale)('counts', { items: rfq.lines.length, bids: rfq.bids.length });

/** R4: a bid the buyer may still accept: submitted and within its validity. */
export const standing = (bid: Pick<RfqBid, 'status' | 'expired'>) =>
  bid.status === 'submitted' && !bid.expired;

/** The tag a bid carries when it cannot be chosen, or null when it can. */
export function bidTag(bid: Pick<RfqBid, 'status' | 'expired'>, locale: Locale): string | null {
  const say = t(locale);
  if (bid.status === 'withdrawn') return say('tagWithdrawn');
  if (bid.status === 'accepted') return say('tagChosen');
  if (bid.status === 'lost') return say('tagNotChosen');
  if (bid.status === 'expired' || bid.expired) return say('tagExpired');
  return null;
}

/** One line's answer from one bid, as the comparison shows it. */
export interface BidOption {
  bidId: string;
  sellerName: string;
  unitPricePaise: string;
  linePaise: string;
  deliveryBy: string;
  validUntil: string;
  tag: string | null;
  acceptable: boolean;
  /** TD-03, from the comparison: the goods with GST, the stock in words, where it ships from,
   * and why checkout would refuse it now; null when the comparison is not to hand. */
  goodsPaise: string | null;
  stock: string | null;
  originCity: string | null;
  problem: string | null;
}

/** The line in words: "2,000 boxes of 600×600 vitrified tile". */
export const lineText = (
  line: Pick<RfqLine, 'quantity' | 'unit' | 'description'>,
  locale: Locale,
) => {
  const quantity = line.quantity.toLocaleString('en-IN');
  return line.unit === null || line.unit === undefined
    ? t(locale)('lineUnits', { quantity, description: line.description })
    : t(locale)('line', { quantity, unit: line.unit, description: line.description });
};

/**
 * Each line with the bids that answer it, those that can be accepted first, then cheapest. With
 * the comparison (TD-03), each bid also has its goods with GST, stock and origin, and a bid
 * checkout would refuse now (out of stock, withdrawn offer) cannot be chosen.
 */
export function comparison(
  rfq: Pick<RfqView, 'lines' | 'bids'>,
  locale: Locale,
  compared: RfqCompareView | null = null,
) {
  const facts = optionsByBid(compared);
  return rfq.lines.map((line) => {
    const options: BidOption[] = [];
    for (const bid of rfq.bids) {
      const answer = bid.lines.find((l) => l.lineNo === line.lineNo);
      if (!answer) continue;
      const fact = facts.get(`${line.lineNo}|${bid.id}`);
      options.push({
        bidId: bid.id,
        sellerName: bid.sellerName,
        unitPricePaise: answer.unitPricePaise,
        linePaise: answer.linePaise,
        deliveryBy: answer.deliveryBy,
        validUntil: bid.validUntil,
        tag: bidTag(bid, locale),
        acceptable: standing(bid) && (fact === undefined || fact.choosable),
        goodsPaise: fact?.goodsPaise ?? null,
        stock: fact ? stockText(fact, locale) : null,
        originCity: fact?.originCity ?? null,
        problem: fact ? problemText(fact.problems, locale) : null,
      });
    }
    options.sort(
      (a, b) =>
        Number(b.acceptable) - Number(a.acceptable) ||
        Number(BigInt(a.unitPricePaise) - BigInt(b.unitPricePaise)),
    );
    return { line, options };
  });
}

/** The order form shows while the RFQ is open and at least one bid can be accepted. */
export const canOrder = (rfq: Pick<RfqView, 'status' | 'bids'>) =>
  rfq.status === 'open' && rfq.bids.some(standing);

/** How many rows the request form shows: `?rows=`, between the default and the most. */
export function rowCount(value: string | undefined): number {
  const n = Number(value);
  return Number.isInteger(n) ? Math.min(Math.max(n, RFQ_ROWS), MAX_RFQ_ROWS) : RFQ_ROWS;
}

/** The newest first. */
export const newestFirst = <T extends { createdAt: string }>(rfqs: readonly T[]): T[] =>
  [...rfqs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** The day after today in IST, the earliest the API takes as wanted-by. */
export function earliestWantedBy(now = new Date()): string {
  const today = new Date(`${istToday(now)}T00:00:00Z`);
  return new Date(today.getTime() + 86_400_000).toISOString().slice(0, 10);
}

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

const Row = z.union([
  z.object({
    sku: z.string().min(1).max(64),
    quantity: z.number().int().min(1).max(MAX_RFQ_QUANTITY),
    unit: z.string().max(30).optional(),
  }),
  z.object({
    description: z.string().min(3).max(300),
    categoryId: z.string().regex(CAT_ID),
    quantity: z.number().int().min(1).max(MAX_RFQ_QUANTITY),
    unit: z.string().max(30).optional(),
  }),
]);
export type RfqRow = z.infer<typeof Row>;

export interface RfqRequest {
  addressId: string;
  wantedBy: string;
  note?: string;
  lines: RfqRow[];
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** One row: empty (skipped), a SKU, or a description with its category; each with a quantity. */
function row(form: FormData, i: number): Parsed<RfqRow> | null {
  const sku = text(form, `sku-${i}`);
  const description = text(form, `description-${i}`);
  const quantity = text(form, `quantity-${i}`);
  if (!sku && !description && !quantity) return null;
  const unit = text(form, `unit-${i}`);
  const parsed = Row.safeParse({
    ...(sku ? { sku } : { description, categoryId: text(form, `category-${i}`) }),
    quantity: /^\d{1,6}$/.test(quantity) ? Number(quantity) : NaN,
    ...(unit ? { unit } : {}),
  });
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, error: 'rfq_row' };
}

/** The request form as core-api's body, or the code naming what to fix. */
export function parseRfqRequest(form: FormData, now = new Date()): Parsed<RfqRequest> {
  const addressId = text(form, 'addressId');
  if (!ADR_ID.test(addressId)) return { ok: false, error: 'ADDRESS_NOT_FOUND' };
  const wantedBy = text(form, 'wantedBy');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(wantedBy) || wantedBy < earliestWantedBy(now)) {
    return { ok: false, error: 'rfq_wanted_by' };
  }
  const note = text(form, 'note');
  if (note.length > 1000) return { ok: false, error: 'rfq_note' };
  const lines: RfqRow[] = [];
  for (let i = 0; i < MAX_RFQ_ROWS; i++) {
    const parsed = row(form, i);
    if (!parsed) continue;
    if (!parsed.ok) return parsed;
    lines.push(parsed.value);
  }
  if (lines.length === 0) return { ok: false, error: 'rfq_lines' };
  return { ok: true, value: { addressId, wantedBy, ...(note ? { note } : {}), lines } };
}

/** TD-03: asking for bids on a BOQ's rows (§10.1): the site, the date and a note for sellers. */
export interface BidsAsk {
  addressId: string;
  wantedBy: string;
  note?: string;
}

/** The BOQ's ask-for-bids form as core-api's body, or the code naming what to fix. */
export function parseBidsAsk(form: FormData, now = new Date()): Parsed<BidsAsk> {
  const addressId = text(form, 'addressId');
  if (!ADR_ID.test(addressId)) return { ok: false, error: 'ADDRESS_NOT_FOUND' };
  const wantedBy = text(form, 'wantedBy');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(wantedBy) || wantedBy < earliestWantedBy(now)) {
    return { ok: false, error: 'rfq_wanted_by' };
  }
  const note = text(form, 'note');
  if (note.length > 1000) return { ok: false, error: 'rfq_note' };
  return { ok: true, value: { addressId, wantedBy, ...(note ? { note } : {}) } };
}

/** The bid chosen for each line (`line-<n>`); "none" or nothing leaves the line out. */
export function chosenBids(
  form: FormData,
  lineNos: readonly number[],
): { lineNo: number; bidId: string }[] {
  return lineNos.flatMap((lineNo) => {
    const bidId = String(form.get(`line-${lineNo}`) ?? '');
    return BID_ID.test(bidId) ? [{ lineNo, bidId }] : [];
  });
}

/** What ordering bids or posting a request can meet, in words for an RFQ; the rest as elsewhere. */
export const rfqErrorText = (code: string | undefined, locale: Locale) => {
  const key = `error.${code}`;
  if (!code || !hasKey(libAccountRfqs, key)) return errorText(code, locale);
  return t(locale)(key, { max: MAX_RFQ_QUANTITY.toLocaleString('en-IN') });
};
