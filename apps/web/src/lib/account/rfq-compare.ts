// TD-03 on the web (docs/design/rfqs.md §10): an RFQ's bids compared line by line and BOQ row by
// row, and a chosen combination's landed cost. The choice travels in the page's address as `pick`
// ("1.rfb_…,2.rfb_…"), so the landed cost is a plain page; ordering it sends back the bids'
// versions and the amount shown, so a bid or price changed since is looked at again (409). Pure,
// so unit-tested.
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountRfqs } from '../../i18n/messages/lib-account-rfqs';
import type { RfqCompareView, RfqQuoteView } from './types';

const BID_ID = /^rfb_[0-9A-HJKMNP-TV-Z]{26}$/;
/** R1: an RFQ has at most 50 lines. */
const MAX_PICKS = 50;

export type CompareOption = RfqCompareView['lines'][number]['options'][number];
export type CompareRow = RfqCompareView['rows'][number];
export type QuoteLine = RfqQuoteView['lines'][number];

export interface BidPick {
  lineNo: number;
  bidId: string;
}

const t = (locale: Locale) => translator(locale, libAccountRfqs);

/** The choice in the page's address: "1.rfb_…,2.rfb_…", one bid per line. */
export const pickParam = (picks: readonly BidPick[]): string =>
  picks.map((p) => `${p.lineNo}.${p.bidId}`).join(',');

/** The choice read back; anything malformed, repeated or too long reads as no choice. */
export function readPick(value: string | undefined): BidPick[] {
  if (!value) return [];
  const parts = value.split(',');
  if (parts.length > MAX_PICKS) return [];
  const picks: BidPick[] = [];
  for (const part of parts) {
    const [no, bidId] = part.split('.');
    const lineNo = Number(no);
    if (!Number.isInteger(lineNo) || lineNo < 1 || !BID_ID.test(bidId ?? '')) return [];
    if (picks.some((p) => p.lineNo === lineNo)) return [];
    picks.push({ lineNo, bidId: bidId! });
  }
  return picks;
}

/** One bid's comparison for one line, by `lineNo|bidId`. */
export function optionsByBid(compared: RfqCompareView | null): Map<string, CompareOption> {
  const out = new Map<string, CompareOption>();
  for (const line of compared?.lines ?? []) {
    for (const option of line.options) out.set(`${line.lineNo}|${option.bidId}`, option);
  }
  return out;
}

/** The offer's stock in words: as counted, never a reservation (TD-08's freshness beside). */
export function stockText(
  option: Pick<CompareOption, 'availability' | 'stockFreshness'>,
  locale: Locale,
): string {
  const say = t(locale);
  const stock = say(`stock.${option.availability}`);
  return option.stockFreshness && option.availability !== 'untracked'
    ? say('stockWithFreshness', { stock, freshness: say(`freshness.${option.stockFreshness}`) })
    : stock;
}

/** Why a BOQ row is not asked for, in words; null when it is on a line. */
export const rowReasonText = (row: Pick<CompareRow, 'reason'>, locale: Locale): string | null =>
  row.reason === null ? null : t(locale)(`rowReason.${row.reason}`);

/** Why checkout would refuse a bid now, in words (the first problem). */
export const problemText = (
  problems: readonly CompareOption['problems'][number][],
  locale: Locale,
): string | null => {
  const [first] = problems;
  return first === undefined ? null : t(locale)(`problem.${first}`);
};

/** The quote's lines with each row's item and room, from the comparison's rows. */
export function rowsOf(
  line: Pick<QuoteLine, 'rows'>,
  compared: RfqCompareView | null,
): { rowNo: number; item: string | null; room: string | null; landedPaise: string }[] {
  const byRow = new Map((compared?.rows ?? []).map((r) => [`${r.boqId}|${r.rowNo}`, r]));
  return line.rows.map((r) => {
    const row = byRow.get(`${r.boqId}|${r.rowNo}`);
    return {
      rowNo: r.rowNo,
      item: row?.item ?? null,
      room: row?.room ?? null,
      landedPaise: r.landedPaise,
    };
  });
}

/** The landed cost's order form fields: each line's bid as quoted, and the amount shown. */
export function quotedOrder(quote: RfqQuoteView): {
  choices: { lineNo: number; bidId: string; bidVersion: number }[];
  expectedPayPaise: string | null;
} {
  return {
    choices: quote.lines.map((l) => ({
      lineNo: l.lineNo,
      bidId: l.bidId,
      bidVersion: l.bidVersion,
    })),
    expectedPayPaise: quote.payPaise,
  };
}

/** The versions and amount the landed cost's order form carries, read back. */
export function readQuoted(
  form: FormData,
  lineNos: readonly number[],
): { versions: Map<number, number>; expectedPayPaise: string | undefined } {
  const versions = new Map<number, number>();
  for (const lineNo of lineNos) {
    const v = Number(form.get(`version-${lineNo}`));
    if (Number.isInteger(v) && v >= 1) versions.set(lineNo, v);
  }
  const pay = String(form.get('expectedPayPaise') ?? '');
  return { versions, expectedPayPaise: /^[1-9]\d{0,14}$/.test(pay) ? pay : undefined };
}
