// RFQs as the seller answers them (docs/design/rfqs.md R2–R4, §4): each RFQ's state and the
// seller's bid in words, its own offers that may answer a line, the bid form read into core-api's
// body, and each line's problem in words, carried in the URL as codes. core-api decides; these
// only decide what to show and refuse a form before it is sent. Pure: unit-tested.
import { paiseFromRupees, plural, rupees, rupeesField } from './format';
import { errorCode } from './messages';
import { onSale, UNIT_WORDS } from './offers';
import { OFFER_ID } from './paths';
import type { BidBody, OfferView, RfqBidStatus, RfqLineView, SellerRfqView } from './types';

type Tone = 'you' | 'waiting' | 'safe' | 'problem' | 'done';

/** core-api's limits on a bid (commerce rfqs.ts, rfq-rules.ts). */
export const MAX_BID_DAYS = 60;
export const MAX_BID_NOTE = 1000;
const MAX_BID_PAISE = 10_000_000_000n;
const MAX_LINES = 50;
/** A bid stands this long unless the seller says otherwise. */
export const DEFAULT_BID_DAYS = 7;
const DAY_MS = 86_400_000;
const IST_MS = 330 * 60_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** An instant as a `datetime-local` value in IST: 2026-10-28T17:30. */
export const istLocal = (at: Date) => new Date(at.getTime() + IST_MS).toISOString().slice(0, 16);
/** Today in IST, `YYYY-MM-DD`. */
export const istToday = (now: Date) => istLocal(now).slice(0, 10);

/** The RFQ's own state, as the seller meets it. */
export function rfqStateText(rfq: Pick<SellerRfqView, 'status' | 'open'>): {
  label: string;
  tone: Tone;
} {
  if (rfq.open) return { label: 'Taking bids', tone: 'you' };
  switch (rfq.status) {
    case 'ordering':
      return { label: 'The buyer is ordering', tone: 'waiting' };
    case 'ordered':
      return { label: 'Ordered', tone: 'done' };
    case 'cancelled':
      return { label: 'Cancelled by the buyer', tone: 'done' };
    default:
      return { label: 'Bids closed', tone: 'done' };
  }
}

const BID_STATUS: Record<RfqBidStatus, { label: string; tone: Tone }> = {
  submitted: { label: 'Bid sent', tone: 'waiting' },
  withdrawn: { label: 'Withdrawn', tone: 'done' },
  accepted: { label: 'Accepted: the buyer ordered from you', tone: 'safe' },
  lost: { label: 'Not chosen', tone: 'done' },
  expired: { label: 'Lapsed', tone: 'done' },
};

/** The seller's bid on the RFQ in words, or that it has not bid. */
export function bidStateText(rfq: Pick<SellerRfqView, 'open' | 'bid'>): {
  label: string;
  tone: Tone;
} {
  if (!rfq.bid) return { label: 'Not bid yet', tone: rfq.open ? 'you' : 'done' };
  if (rfq.bid.status === 'submitted' && rfq.bid.expired) {
    return { label: 'Past its validity', tone: 'problem' };
  }
  return BID_STATUS[rfq.bid.status];
}

/** The nav's count: open RFQs the seller has not bid on. */
export const toBid = (list: readonly Pick<SellerRfqView, 'open' | 'bid'>[]) =>
  list.filter((r) => r.open && !r.bid).length;

/** A withdrawn bid may be sent again; any other ends with the bid (R4). */
export const canWithdrawBid = (rfq: Pick<SellerRfqView, 'open' | 'bid'>) =>
  rfq.open && rfq.bid?.status === 'submitted';

/** "Vitrified tiles 600×600", "… and 2 more items". */
export function linesSummary(lines: readonly Pick<RfqLineView, 'description'>[]): string {
  const first = lines[0]?.description ?? '—';
  return lines.length > 1 ? `${first} and ${plural(lines.length - 1, 'more item')}` : first;
}

/** "120 boxes" as the buyer asked, or "120 units" when it named no unit. */
export const quantityText = (line: Pick<RfqLineView, 'quantity' | 'unit'>) =>
  `${line.quantity} ${line.unit?.trim() || (line.quantity === 1 ? 'unit' : 'units')}`;

/**
 * The seller's offers on sale that may answer a line: the same product for a SKU line; for a
 * described line any of them, as core-api checks the category (Q3).
 */
export function offersForLine<T extends Pick<OfferView, 'variantId' | 'status' | 'blocked'>>(
  line: Pick<RfqLineView, 'variantId'>,
  offers: readonly T[],
): T[] {
  return offers.filter((o) => onSale(o) && (!line.variantId || o.variantId === line.variantId));
}

/** An offer as the select names it: product, where it ships from, its price. */
export const offerLabel = (
  o: Pick<OfferView, 'title' | 'sku' | 'locationCode' | 'city' | 'pricePaise' | 'unit'>,
) =>
  `${o.title || o.sku} · ${o.locationCode ?? o.city} · ${rupees(o.pricePaise)} per ${UNIT_WORDS[o.unit]}`;

/** What the form starts with: the current bid's terms, or empty lines valid for a week. */
export function bidDefaults(
  rfq: Pick<SellerRfqView, 'bid'>,
  now: Date,
): {
  validUntil: string;
  note: string;
  lines: Map<number, { offerId: string; price: string; deliveryBy: string }>;
} {
  const bid = rfq.bid;
  const until =
    bid && !bid.expired
      ? new Date(bid.validUntil)
      : new Date(now.getTime() + DEFAULT_BID_DAYS * DAY_MS);
  return {
    validUntil: istLocal(until),
    note: bid?.note ?? '',
    lines: new Map(
      (bid?.lines ?? []).map((l) => [
        l.lineNo,
        { offerId: l.offerId, price: rupeesField(l.unitPricePaise), deliveryBy: l.deliveryBy },
      ]),
    ),
  };
}

/** The bounds of the validity field, in IST. */
export const validityBounds = (now: Date) => ({
  min: istLocal(now),
  max: istLocal(new Date(now.getTime() + MAX_BID_DAYS * DAY_MS)),
});

/** R3: why a bid line cannot stand, in words. */
export const PROBLEM_TEXT: Record<string, string> = {
  line_unknown: 'This item is not in the RFQ any more; refresh the page.',
  offer_unavailable:
    'That offer is not on sale now: withdrawn, taken down, or its product is off sale.',
  offer_mismatch:
    'That offer does not answer this item: choose the same product, or one in its category.',
  category_not_approved:
    'You are not approved to sell in this item’s category yet; ask for it on Categories.',
  not_serviceable:
    'That offer’s pickup address cannot deliver to this site, or is closed. Choose another.',
  price_invalid: 'Enter the price per unit in rupees before GST, at most two decimals.',
  delivery_invalid: 'Choose the day you will deliver by, from today on.',
};

export interface LineProblem {
  lineNo: number;
  problem: string;
}

/** Problems for the URL: `1:price_invalid,3:offer_mismatch`. */
export const problemsQuery = (problems: readonly LineProblem[]) =>
  problems.map((p) => `${p.lineNo}:${p.problem}`).join(',');

/** The URL's problems by line, in words; codes we did not write are dropped. */
export function problemsFrom(raw: string | undefined): Map<number, string> {
  const out = new Map<number, string>();
  for (const part of (raw ?? '').split(',')) {
    const match = /^(\d{1,2}):([a-z_]{1,40})$/.exec(part);
    if (match && Object.hasOwn(PROBLEM_TEXT, match[2]!)) {
      out.set(Number(match[1]), PROBLEM_TEXT[match[2]!]!);
    }
  }
  return out;
}

/** Where a refused bid goes back with: an error code, and each line's problem when there are any. */
export interface BidRefusal {
  error: string;
  problems?: string;
}

const refusedLines = (problems: readonly LineProblem[]): BidRefusal => ({
  error: 'bid_lines',
  problems: problemsQuery(problems),
});

/**
 * The form read into core-api's body, or why not. A line is bid on when an offer is chosen for
 * it (`offer-<lineNo>`), with its price (`price-<lineNo>`, rupees before GST) and day
 * (`delivery-<lineNo>`); the validity is IST (`validUntil`).
 */
export function bidBody(fields: Record<string, string>, now: Date): { body: BidBody } | BidRefusal {
  const today = istToday(now);
  const lines: BidBody['lines'] = [];
  const problems: LineProblem[] = [];
  for (const [name, value] of Object.entries(fields)) {
    const match = /^offer-(\d{1,2})$/.exec(name);
    const offerId = value.trim();
    if (!match || !offerId) continue;
    const lineNo = Number(match[1]);
    if (lineNo < 1 || lineNo > MAX_LINES) continue;
    const fail = (problem: string) => problems.push({ lineNo, problem });
    const price = paiseFromRupees(fields[`price-${lineNo}`] ?? '');
    const deliveryBy = (fields[`delivery-${lineNo}`] ?? '').trim();
    if (!OFFER_ID.test(offerId)) fail('offer_unavailable');
    else if (!price || BigInt(price) > MAX_BID_PAISE) fail('price_invalid');
    else if (!DATE.test(deliveryBy) || deliveryBy < today) fail('delivery_invalid');
    else lines.push({ lineNo, offerId, unitPricePaise: price, deliveryBy });
  }
  if (problems.length > 0) return refusedLines(problems.sort((a, b) => a.lineNo - b.lineNo));
  if (lines.length === 0) return { error: 'bid_empty' };
  const typed = (fields['validUntil'] ?? '').trim();
  const until = LOCAL.test(typed) ? new Date(`${typed}:00+05:30`) : null;
  const latest = now.getTime() + MAX_BID_DAYS * DAY_MS;
  if (!until || Number.isNaN(until.getTime()) || until <= now || until.getTime() > latest) {
    return { error: 'bid_validity' };
  }
  // A textarea sends its line breaks as two characters; core-api counts one.
  const note = (fields['note'] ?? '').replace(/\r\n/g, '\n').trim();
  if (note.length > MAX_BID_NOTE) return { error: 'bid_note' };
  return {
    body: {
      validUntil: until.toISOString(),
      ...(note ? { note } : {}),
      lines: lines.sort((a, b) => a.lineNo - b.lineNo),
    },
  };
}

/** core-api's refusal in Seller Hub's codes, with each line's problem when it gave them. */
export function bidRefusal(error: unknown): BidRefusal {
  const code = errorCode(error);
  if (code === 'NOT_FOUND') return { error: 'rfq_gone' };
  if (code !== 'BID_INVALID') return { error: code };
  const given = (error as { error?: { details?: { problems?: unknown } } }).error?.details
    ?.problems;
  const problems = (Array.isArray(given) ? given : []).filter(
    (p): p is LineProblem =>
      typeof p === 'object' &&
      p !== null &&
      Number.isInteger((p as LineProblem).lineNo) &&
      Object.hasOwn(PROBLEM_TEXT, String((p as LineProblem).problem)),
  );
  return problems.length > 0 ? refusedLines(problems) : { error: 'BID_INVALID' };
}
