// The seller's own promotions and sponsored campaigns as its forms read them
// (seller-promotions.md §6, sponsored-placement.md §3, §7; offers-marketing-screens.md): a form
// read into core-api's body, a saved one read back into the form's fields, and what a running one
// may still change (a promotion its name, end and budget; a campaign its name, budget, end and
// bids). Pure: unit-tested.
import { paiseFromRupees, rupeesField } from './format';
import type { AdCampaignView, SellerPromotionView } from './types';

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 5.5 * 3_600_000;
/** As core-api takes them (sponsored-placement.md §2). */
const MAX_KEYWORDS = 20;
const CATEGORY_ID = /^cat_[0-9A-HJKMNP-TV-Z]{26}$/;

/** A date the seller picked, as the start of that day in India (IST, +05:30). */
export const istMidnight = (date: string) => new Date(`${date}T00:00:00+05:30`);

/** An instant's day in India, as a date field shows it. */
export const istDate = (at: string | Date) =>
  new Date(new Date(at).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/** A promotion's last day: it ends at the end of that day, so one instant before its end. */
export const lastDayOf = (endsAt: string) => istDate(new Date(Date.parse(endsAt) - 1));

// ── Promotions ──

export interface PromotionFields {
  name: string;
  kind: 'automatic' | 'coupon';
  code?: string | undefined;
  benefitKind: 'percent' | 'amount';
  percent?: string | undefined;
  cap?: string | undefined;
  amount?: string | undefined;
  minimum?: string | undefined;
  starts: string;
  ends: string;
  budget: string;
  perCustomer: number;
  totalUses?: string | undefined;
  codePrefix: string;
}

export type PromotionBody = Pick<
  SellerPromotionView,
  | 'name'
  | 'kind'
  | 'code'
  | 'benefit'
  | 'minGoodsPaise'
  | 'offerIds'
  | 'startsAt'
  | 'endsAt'
  | 'budgetPaise'
  | 'perCustomer'
  | 'totalUses'
>;

/** The form's money and dates as the API takes them; null where something does not read. */
export function promotionTermsFrom(
  data: PromotionFields,
  offerIds: string[],
): PromotionBody | null {
  const percent = Number(data.percent ?? '');
  const bps = Math.round(percent * 100);
  const cap = data.cap ? paiseFromRupees(data.cap) : null;
  const amount = paiseFromRupees(data.amount ?? '');
  const budget = paiseFromRupees(data.budget);
  const minimum = data.minimum ? paiseFromRupees(data.minimum) : '0';
  const totalUses = data.totalUses ? Number(data.totalUses) : null;
  if (data.benefitKind === 'percent' && !(bps >= 1 && bps <= 9_000)) return null;
  if (data.benefitKind === 'amount' && !amount) return null;
  if ((data.cap && !cap) || !budget || minimum === null) return null;
  if (totalUses !== null && !(Number.isInteger(totalUses) && totalUses >= 1)) return null;
  const code = data.code ?? '';
  return {
    name: data.name,
    kind: data.kind,
    // S8: the seller's codes start with its prefix; added when typed without it.
    code:
      data.kind === 'coupon'
        ? code.startsWith(data.codePrefix)
          ? code
          : `${data.codePrefix}${code}`
        : null,
    benefit:
      data.benefitKind === 'percent'
        ? { kind: 'percent', bps, capPaise: cap }
        : { kind: 'amount', paise: amount! },
    minGoodsPaise: minimum,
    offerIds,
    startsAt: istMidnight(data.starts).toISOString(),
    // To the end of the last day picked.
    endsAt: new Date(istMidnight(data.ends).getTime() + DAY_MS).toISOString(),
    budgetPaise: budget,
    perCustomer: data.perCustomer,
    totalUses,
  };
}

/** A saved promotion as its edit form's starting values. */
export function promotionValues(p: SellerPromotionView) {
  return {
    name: p.name,
    kind: p.kind,
    code: p.code ?? '',
    benefitKind: p.benefit.kind,
    percent: p.benefit.kind === 'percent' ? String(p.benefit.bps / 100) : '',
    cap: p.benefit.kind === 'percent' ? rupeesField(p.benefit.capPaise) : '',
    amount: p.benefit.kind === 'amount' ? rupeesField(p.benefit.paise) : '',
    minimum: p.minGoodsPaise === '0' ? '' : rupeesField(p.minGoodsPaise),
    starts: istDate(p.startsAt),
    ends: lastDayOf(p.endsAt),
    budget: rupeesField(p.budgetPaise),
    perCustomer: p.perCustomer,
    totalUses: p.totalUses === null ? '' : String(p.totalUses),
    offerIds: p.offerIds,
  };
}

/** The whole body from a saved promotion, as the API takes it back. */
export const promotionBodyOf = (p: SellerPromotionView): PromotionBody => ({
  name: p.name,
  kind: p.kind,
  code: p.code,
  benefit: p.benefit,
  minGoodsPaise: p.minGoodsPaise,
  offerIds: p.offerIds,
  startsAt: p.startsAt,
  endsAt: p.endsAt,
  budgetPaise: p.budgetPaise,
  perCustomer: p.perCustomer,
  totalUses: p.totalUses,
});

/**
 * A running (or paused) promotion's change (promotions.md P7): only its name, a later end and a
 * larger budget; everything else is sent back as saved so core-api sees no other change. Null
 * when the end or the budget does not read.
 */
export function runningPromotionBody(
  current: SellerPromotionView,
  fields: { name: string; ends: string; budget: string },
): PromotionBody | null {
  const budget = paiseFromRupees(fields.budget);
  if (!budget || !/^\d{4}-\d{2}-\d{2}$/.test(fields.ends)) return null;
  const ends = istMidnight(fields.ends).getTime() + DAY_MS;
  if (Number.isNaN(ends)) return null;
  // The same last day keeps the saved instant (a promotion made elsewhere may end mid-day).
  const endsAt =
    fields.ends === lastDayOf(current.endsAt) ? current.endsAt : new Date(ends).toISOString();
  return { ...promotionBodyOf(current), name: fields.name, endsAt, budgetPaise: budget };
}

// ── Sponsored campaigns ──

export interface CampaignFields {
  name: string;
  keywords?: string | undefined;
  keywordBid?: string | undefined;
  categoryId?: string | undefined;
  categoryBid?: string | undefined;
  budget: string;
  starts: string;
  ends?: string | undefined;
}

export type CampaignBody = {
  name: string;
  offerIds: string[];
  dailyBudgetPaise: string;
  startsOn: string;
  endsOn: string | null;
  keywords: { keyword: string; bidPaise: string }[];
  categories: { categoryId: string; bidPaise: string }[];
};

/** The form as the API takes it; null where a sum does not read. */
export function campaignTermsFrom(data: CampaignFields, offerIds: string[]): CampaignBody | null {
  const typed = (data.keywords ?? '').split(/[,\n]/).map((k) => k.trim());
  const keywords = [...new Set(typed.filter(Boolean))].slice(0, MAX_KEYWORDS);
  const keywordBid = data.keywordBid ? paiseFromRupees(data.keywordBid) : null;
  const categoryBid = data.categoryBid ? paiseFromRupees(data.categoryBid) : null;
  const budget = paiseFromRupees(data.budget);
  const category = data.categoryId && CATEGORY_ID.test(data.categoryId) ? data.categoryId : null;
  if (!budget || (keywords.length > 0 && !keywordBid) || (category && !categoryBid)) return null;
  return {
    name: data.name,
    offerIds,
    dailyBudgetPaise: budget,
    startsOn: data.starts,
    endsOn: data.ends || null,
    keywords: keywords.map((keyword) => ({ keyword, bidPaise: keywordBid! })),
    categories: category ? [{ categoryId: category, bidPaise: categoryBid! }] : [],
  };
}

/** A saved campaign as its edit form's starting values (one bid for its words, as it was made). */
export function campaignValues(c: AdCampaignView) {
  return {
    name: c.name,
    offerIds: c.offerIds,
    keywords: c.keywords.map((k) => k.keyword).join(', '),
    keywordBid: rupeesField(c.keywords[0]?.bidPaise),
    categoryId: c.categories[0]?.categoryId ?? '',
    categoryBid: rupeesField(c.categories[0]?.bidPaise),
    budget: rupeesField(c.dailyBudgetPaise),
    starts: c.startsOn,
    ends: c.endsOn ?? '',
  };
}

/**
 * A draft's change: the whole form, keeping any category after the first (Seller Hub's form edits
 * one; the API may have added more).
 */
export function draftCampaignBody(
  current: AdCampaignView,
  data: CampaignFields,
  offerIds: string[],
): CampaignBody | null {
  const body = campaignTermsFrom(data, offerIds);
  if (!body) return null;
  const others = current.categories
    .slice(1)
    .filter((c) => !body.categories.some((b) => b.categoryId === c.categoryId))
    .map((c) => ({ categoryId: c.categoryId, bidPaise: c.bidPaise }));
  return { ...body, categories: [...body.categories, ...others] };
}

/**
 * An approved campaign's change (sponsored-placement.md §3): its offers, words and categories
 * stay; its name, daily budget, end and bids change (a new bid applies to all its words, or all
 * its categories); its start only while in review. Null when a sum does not read.
 */
export function runningCampaignBody(
  current: AdCampaignView,
  data: Pick<CampaignFields, 'name' | 'budget' | 'starts' | 'ends' | 'keywordBid' | 'categoryBid'>,
): CampaignBody | null {
  const budget = paiseFromRupees(data.budget);
  const keywordBid = data.keywordBid ? paiseFromRupees(data.keywordBid) : null;
  const categoryBid = data.categoryBid ? paiseFromRupees(data.categoryBid) : null;
  if (!budget || (data.keywordBid && !keywordBid) || (data.categoryBid && !categoryBid)) {
    return null;
  }
  return {
    name: data.name,
    offerIds: [...current.offerIds],
    dailyBudgetPaise: budget,
    startsOn: current.status === 'review' ? data.starts : current.startsOn,
    endsOn: data.ends || null,
    keywords: current.keywords.map((k) => ({
      keyword: k.keyword,
      bidPaise: keywordBid ?? k.bidPaise,
    })),
    categories: current.categories.map((c) => ({
      categoryId: c.categoryId,
      bidPaise: categoryBid ?? c.bidPaise,
    })),
  };
}
