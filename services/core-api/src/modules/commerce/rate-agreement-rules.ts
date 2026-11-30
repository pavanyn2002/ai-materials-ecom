// A business's own suppliers, their negotiated rates and the orders called off against them
// (docs/design/rate-agreements.md; plan TD-27): the states of a supplier link, an agreement,
// its versions and a call-off; what a version's terms may say; the rate a call-off line is priced
// at; and how much of an agreement's agreed quantities and value its live call-offs use. Pure:
// the services, the routes and the tests share it.
import { stateMachine } from '@platform/kernel';

// ---- Supplier links (A1) ------------------------------------------------------------------------

export const SUPPLIER_LINK_STATUSES = ['invited', 'active', 'withdrawn', 'ended'] as const;
export type SupplierLinkStatus = (typeof SUPPLIER_LINK_STATUSES)[number];

/** A1: invited by the business; accepted by the supplier with its own organisation; ended by either. */
export const SUPPLIER_LINK = stateMachine<SupplierLinkStatus>('supplier_link', {
  invited: ['active', 'withdrawn'],
  active: ['ended'],
  withdrawn: [],
  ended: [],
});

/** An invite's code: 12 characters a person can read aloud (no I, L, O, U, 0 or 1). */
export const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
export const INVITE_CODE = /^[ABCDEFGHJKMNPQRSTVWXYZ2-9]{12}$/;
export const MAX_SUPPLIER_LABEL = 80;

/** A code from random bytes (one byte a character; the alphabet's bias is negligible here). */
export function inviteCodeOf(bytes: Uint8Array): string {
  if (bytes.length < 12) throw new Error('an invite code needs 12 random bytes');
  return Array.from(bytes.slice(0, 12), (b) => INVITE_ALPHABET[b % INVITE_ALPHABET.length]).join(
    '',
  );
}

/** A code as a person typed it: spaces and dashes out, capitals; null when it cannot be one. */
export function inviteCodeFrom(typed: string): string | null {
  const code = typed.replace(/[\s-]+/g, '').toUpperCase();
  return INVITE_CODE.test(code) ? code : null;
}

// ---- Agreements and their versions (A2, A3) -----------------------------------------------------

export const RATE_AGREEMENT_STATUSES = ['proposed', 'active', 'ended'] as const;
export type RateAgreementStatus = (typeof RATE_AGREEMENT_STATUSES)[number];

/** A2: proposed until the supplier confirms a version; active from then; ended by either side. */
export const RATE_AGREEMENT = stateMachine<RateAgreementStatus>('rate_agreement', {
  proposed: ['active', 'ended'],
  active: ['ended'],
  ended: [],
});

export const AGREEMENT_VERSION_STATUSES = [
  'proposed',
  'confirmed',
  'rejected',
  'withdrawn',
  'superseded',
] as const;
export type AgreementVersionStatus = (typeof AGREEMENT_VERSION_STATUSES)[number];

/**
 * A3: a version is proposed by the business and confirmed or rejected by the supplier; a newer
 * proposal (or the agreement's end) withdraws one still waiting; a newer confirmed version
 * supersedes the one in force. Its terms never change.
 */
export const AGREEMENT_VERSION = stateMachine<AgreementVersionStatus>('rate_agreement_version', {
  proposed: ['confirmed', 'rejected', 'withdrawn'],
  confirmed: ['superseded'],
  rejected: [],
  withdrawn: [],
  superseded: [],
});

/** A line at a fixed price: one of the supplier's offers (its product, unit and origin). */
export interface OfferRateLine {
  lineNo: number;
  kind: 'offer';
  offerId: string;
  variantId: string;
  /** Per unit, before GST (string paise). */
  unitPricePaise: string;
  /** The fewest units one call-off takes of it. */
  minQuantity: number;
  /** The units agreed over the agreement's life; null: no ceiling. */
  maxQuantity: number | null;
}

/** A line for a category: the supplier's offers in it, at a discount off their price then. */
export interface CategoryRateLine {
  lineNo: number;
  kind: 'category';
  categoryId: string;
  /** Off the offer's price before GST at the call-off, in basis points. */
  discountBps: number;
  minQuantity: number;
}

export type RateLine = OfferRateLine | CategoryRateLine;

/**
 * A3: one version's terms. Prices are before GST; GST is the product's rate at each call-off
 * and freight is quoted for each call-off as for any order (neither is agreed here).
 */
export interface RateTerms {
  /** `YYYY-MM-DD`, IST, both days included. */
  validFrom: string;
  validUntil: string;
  /** The business's sites it applies to; null: every site of the business. */
  contextIds: string[] | null;
  lines: RateLine[];
  /** The goods before GST agreed over its life (string paise); null: no ceiling. */
  valueCeilingPaise: string | null;
  /** The least one call-off comes to, goods before GST (string paise); null: none. */
  minOrderPaise: string | null;
  /** Payment and other commercial terms, in the parties' words. */
  paymentTerms: string | null;
  note: string | null;
  /** The supplier's private quote it was made from (an RFQ bid), if any: its source. */
  sourceBidId: string | null;
}

export const MAX_TERMS_TEXT = 1000;
/** The route's bound on lines, whatever the setting says. */
export const RATE_LINES_CEILING = 200;
/** A category discount's ceiling, whatever the parties write: 90%. */
export const MAX_DISCOUNT_BPS = 9000;
const MAX_UNIT_PAISE = 10_000_000_000n;
const MAX_QUANTITY = 10_000_000;
const PAISE = /^(0|[1-9][0-9]{0,15})$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
/** A calendar date that exists: `2026-02-30` is not one, though `Date` would roll it over. */
const isDate = (date: string) => {
  if (!DATE.test(date)) return false;
  const at = Date.parse(`${date}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === date;
};

export interface TermsBounds {
  /** Today, IST (`YYYY-MM-DD`). */
  today: string;
  maxLines: number;
  /** The longest a version may run, from its first day to its last. */
  maxDays: number;
}

/** A3: what is wrong with a version's terms, in words; none when they may be proposed. */
export function termsProblems(terms: RateTerms, bounds: TermsBounds): string[] {
  const problems: string[] = [];
  if (!isDate(terms.validFrom) || !isDate(terms.validUntil)) {
    problems.push('validFrom and validUntil are dates');
  } else {
    if (terms.validUntil < bounds.today) problems.push('validUntil is today or later');
    if (terms.validUntil < terms.validFrom) problems.push('validUntil is on or after validFrom');
    if (dayNumber(terms.validUntil) - dayNumber(terms.validFrom) + 1 > bounds.maxDays) {
      problems.push(`a version runs at most ${bounds.maxDays} days`);
    }
  }
  if (terms.lines.length === 0) problems.push('name at least one line');
  if (terms.lines.length > bounds.maxLines) {
    problems.push(`an agreement has at most ${bounds.maxLines} lines`);
  }
  const numbers = terms.lines.map((l) => l.lineNo);
  if (new Set(numbers).size !== numbers.length) problems.push('a line number is used twice');
  const offers = terms.lines.flatMap((l) => (l.kind === 'offer' ? [l.offerId] : []));
  if (new Set(offers).size !== offers.length) problems.push('an offer is named twice');
  const categories = terms.lines.flatMap((l) => (l.kind === 'category' ? [l.categoryId] : []));
  if (new Set(categories).size !== categories.length) problems.push('a category is named twice');
  for (const line of terms.lines) {
    const at = `line ${line.lineNo}`;
    if (!Number.isInteger(line.lineNo) || line.lineNo < 1) problems.push(`${at}: lineNo from 1`);
    if (!Number.isInteger(line.minQuantity) || line.minQuantity < 1) {
      problems.push(`${at}: minQuantity from 1`);
    }
    if (line.kind === 'offer') {
      const price = PAISE.test(line.unitPricePaise) ? BigInt(line.unitPricePaise) : 0n;
      if (price <= 0n || price > MAX_UNIT_PAISE) problems.push(`${at}: a price above zero`);
      if (
        line.maxQuantity !== null &&
        (!Number.isInteger(line.maxQuantity) ||
          line.maxQuantity < line.minQuantity ||
          line.maxQuantity > MAX_QUANTITY)
      ) {
        problems.push(`${at}: maxQuantity at least minQuantity`);
      }
    } else if (
      !Number.isInteger(line.discountBps) ||
      line.discountBps < 1 ||
      line.discountBps > MAX_DISCOUNT_BPS
    ) {
      problems.push(`${at}: discountBps between 1 and ${MAX_DISCOUNT_BPS}`);
    }
  }
  for (const [name, value] of [
    ['valueCeilingPaise', terms.valueCeilingPaise],
    ['minOrderPaise', terms.minOrderPaise],
  ] as const) {
    if (value !== null && (!PAISE.test(value) || BigInt(value) <= 0n)) {
      problems.push(`${name} is whole paise above zero`);
    }
  }
  if (
    terms.valueCeilingPaise !== null &&
    terms.minOrderPaise !== null &&
    PAISE.test(terms.valueCeilingPaise) &&
    PAISE.test(terms.minOrderPaise) &&
    BigInt(terms.minOrderPaise) > BigInt(terms.valueCeilingPaise)
  ) {
    problems.push('minOrderPaise is at most valueCeilingPaise');
  }
  if (terms.contextIds !== null && terms.contextIds.length === 0) {
    problems.push('sites name at least one, or none at all for every site');
  }
  for (const [name, value] of [
    ['paymentTerms', terms.paymentTerms],
    ['note', terms.note],
  ] as const) {
    if (value !== null && (value.length < 1 || value.length > MAX_TERMS_TEXT)) {
      problems.push(`${name} is 1 to ${MAX_TERMS_TEXT} characters`);
    }
  }
  return problems;
}

export const AGREEMENT_STANDINGS = ['proposed', 'not_yet', 'active', 'expired', 'ended'] as const;
export type AgreementStanding = (typeof AGREEMENT_STANDINGS)[number];

/**
 * A4: an agreement as it reads today: ended; still only proposed; or, with a version in force,
 * not yet begun, in force, or past its last day. No sweep: read against the day.
 */
export function agreementStanding(
  status: RateAgreementStatus,
  inForce: Pick<RateTerms, 'validFrom' | 'validUntil'> | null,
  today: string,
): AgreementStanding {
  if (status === 'ended') return 'ended';
  if (status === 'proposed' || inForce === null) return 'proposed';
  if (today < inForce.validFrom) return 'not_yet';
  if (today > inForce.validUntil) return 'expired';
  return 'active';
}

/**
 * A5: the agreed price of one unit before GST: the line's own price; or, for a category line,
 * the offer's price then less the discount, rounded down to the paisa.
 */
export function agreedUnitPaise(line: RateLine, offerPricePaise: bigint): bigint {
  if (line.kind === 'offer') return BigInt(line.unitPricePaise);
  return (offerPricePaise * BigInt(10_000 - line.discountBps)) / 10_000n;
}

// ---- Call-offs (A5 to A8) -----------------------------------------------------------------------

export const CALL_OFF_STATUSES = ['draft', 'placing', 'placed', 'cancelled'] as const;
export type CallOffStatus = (typeof CALL_OFF_STATUSES)[number];

/**
 * A6: drafted by one who prepares; placed (its checkout opened) by one who places, back to a
 * draft if that checkout lapses unpaid, placed once paid; a draft may be cancelled.
 */
export const CALL_OFF = stateMachine<CallOffStatus>('call_off', {
  draft: ['placing', 'cancelled'],
  placing: ['placed', 'draft'],
  placed: [],
  cancelled: [],
});

/** The states in which a call-off uses the agreement's quantities and value. */
export const CALL_OFF_USING: readonly CallOffStatus[] = ['placing', 'placed'];

/**
 * What an agreement's line is, whatever its number in a version: its offer or its category. A7's
 * units are counted by it, so a later version that renumbers its lines moves no units between
 * them (review M1).
 */
export const lineKeyOf = (line: RateLine): string =>
  line.kind === 'offer' ? `offer:${line.offerId}` : `category:${line.categoryId}`;

/** One line of a call-off, priced at the agreement's rate when drafted. */
export interface CallOffLine {
  /** The agreement's line it calls off, by its number in the version that priced it. */
  lineNo: number;
  /** What that line is (`lineKeyOf`): the units it uses are counted by this. */
  key: string;
  offerId: string;
  variantId: string;
  sellerOrgId: string;
  quantity: number;
  unitPricePaise: string;
  /** Its units at the agreed price, before GST. */
  amountPaise: string;
  /** The seller order that carries it, once placed. */
  orderId: string | null;
  /** A7: its order was cancelled and its quantity given back to the agreement (once). */
  released: boolean;
  /**
   * Batch 10 review M1: units its order's seller closed and will not send (goods-receiving.md
   * R2), given back to the agreement once; absent: none. All of them once `released`.
   */
  releasedQuantity?: number;
}

/** The units and the value a call-off line still uses of its agreement. */
function lineUse(line: CallOffLine): { units: number; valuePaise: bigint } {
  if (line.released) return { units: 0, valuePaise: 0n };
  const back = Math.min(line.quantity, Math.max(0, line.releasedQuantity ?? 0));
  const units = line.quantity - back;
  const amount = BigInt(line.amountPaise);
  return {
    units,
    valuePaise: back === 0 ? amount : (amount * BigInt(units)) / BigInt(line.quantity),
  };
}

export interface AgreementUse {
  /** Units used per agreement line, by what the line is (`lineKeyOf`). */
  byKey: Map<string, number>;
  valuePaise: bigint;
}

/** A7: what the agreement's live call-offs use: placing or placed, less lines given back. */
export function usedOf(
  callOffs: readonly { status: CallOffStatus; lines: readonly CallOffLine[] }[],
): AgreementUse {
  const byKey = new Map<string, number>();
  let valuePaise = 0n;
  for (const callOff of callOffs) {
    if (!CALL_OFF_USING.includes(callOff.status)) continue;
    for (const line of callOff.lines) {
      const use = lineUse(line);
      if (line.released) continue;
      byKey.set(line.key, (byKey.get(line.key) ?? 0) + use.units);
      valuePaise += use.valuePaise;
    }
  }
  return { byKey, valuePaise };
}

export const CALL_OFF_PROBLEMS = [
  'line_unknown',
  'line_twice',
  'offer_required',
  'offer_mismatch',
  'offer_unavailable',
  'offer_twice',
  'above_mrp',
  'below_minimum',
  'above_agreed_quantity',
  'above_agreed_value',
  'below_minimum_order',
  'site_not_covered',
] as const;
export type CallOffProblem = (typeof CALL_OFF_PROBLEMS)[number];

/** A call-off line as asked: the agreement line, the units, and the offer for a category line. */
export interface CallOffAsk {
  lineNo: number;
  quantity: number;
  offerId?: string | undefined;
}

/** A6: the problems of a call-off's lines against the terms in force; empty when it stands. */
export function callOffProblems(
  terms: RateTerms,
  asked: readonly CallOffAsk[],
  contextId: string,
): { lineNo: number | null; problem: CallOffProblem }[] {
  const out: { lineNo: number | null; problem: CallOffProblem }[] = [];
  if (terms.contextIds !== null && !terms.contextIds.includes(contextId)) {
    out.push({ lineNo: null, problem: 'site_not_covered' });
  }
  const seen = new Set<number>();
  for (const ask of asked) {
    const line = terms.lines.find((l) => l.lineNo === ask.lineNo);
    if (!line) {
      out.push({ lineNo: ask.lineNo, problem: 'line_unknown' });
      continue;
    }
    if (seen.has(ask.lineNo)) out.push({ lineNo: ask.lineNo, problem: 'line_twice' });
    seen.add(ask.lineNo);
    if (line.kind === 'category' && !ask.offerId) {
      out.push({ lineNo: ask.lineNo, problem: 'offer_required' });
    }
    if (line.kind === 'offer' && ask.offerId !== undefined && ask.offerId !== line.offerId) {
      out.push({ lineNo: ask.lineNo, problem: 'offer_mismatch' });
    }
    if (ask.quantity < line.minQuantity) out.push({ lineNo: ask.lineNo, problem: 'below_minimum' });
  }
  return out;
}

/**
 * A7: whether a call-off's lines fit what is left of the agreed quantities and value, with the
 * agreement's live call-offs counted; and A6's minimum order. Null when it fits.
 */
export function capacityProblem(
  terms: RateTerms,
  used: AgreementUse,
  lines: readonly Pick<CallOffLine, 'lineNo' | 'quantity' | 'amountPaise'>[],
): { lineNo: number | null; problem: CallOffProblem } | null {
  const value = lines.reduce((sum, l) => sum + BigInt(l.amountPaise), 0n);
  if (terms.minOrderPaise !== null && value < BigInt(terms.minOrderPaise)) {
    return { lineNo: null, problem: 'below_minimum_order' };
  }
  for (const line of lines) {
    const agreed = terms.lines.find((l) => l.lineNo === line.lineNo);
    if (agreed?.kind !== 'offer' || agreed.maxQuantity === null) continue;
    if ((used.byKey.get(lineKeyOf(agreed)) ?? 0) + line.quantity > agreed.maxQuantity) {
      return { lineNo: line.lineNo, problem: 'above_agreed_quantity' };
    }
  }
  if (
    terms.valueCeilingPaise !== null &&
    used.valuePaise + value > BigInt(terms.valueCeilingPaise)
  ) {
    return { lineNo: null, problem: 'above_agreed_value' };
  }
  return null;
}

/** What is left of each line's agreed units and of the agreed value; null where none was agreed. */
export function remainingOf(
  terms: RateTerms,
  used: AgreementUse,
): { byLine: Map<number, number | null>; valuePaise: bigint | null } {
  const byLine = new Map<number, number | null>();
  for (const line of terms.lines) {
    const ceiling = line.kind === 'offer' ? line.maxQuantity : null;
    byLine.set(
      line.lineNo,
      ceiling === null ? null : Math.max(0, ceiling - (used.byKey.get(lineKeyOf(line)) ?? 0)),
    );
  }
  const valuePaise =
    terms.valueCeilingPaise === null
      ? null
      : BigInt(terms.valueCeilingPaise) > used.valuePaise
        ? BigInt(terms.valueCeilingPaise) - used.valuePaise
        : 0n;
  return { byLine, valuePaise };
}

/**
 * Batch 10 review M1: a call-off's lines with the units its order's seller closed given back:
 * exactly those, never more than the line, once (a repeat gives nothing).
 */
export function releaseClosed(
  lines: readonly CallOffLine[],
  orderId: string,
  closed: readonly { variantId: string; quantity: number }[],
): { lines: CallOffLine[]; released: number } {
  let released = 0;
  const next = lines.map((line) => {
    if (line.orderId !== orderId || line.released) return line;
    const units = closed
      .filter((c) => c.variantId === line.variantId)
      .reduce((sum, c) => sum + c.quantity, 0);
    const target = Math.min(line.quantity, units);
    const before = line.releasedQuantity ?? 0;
    if (target <= before) return line;
    released += target - before;
    return { ...line, releasedQuantity: target };
  });
  return { lines: next, released };
}

/** A7: a call-off's lines with those carried by a cancelled order given back; changed or not. */
export function releaseOrder(
  lines: readonly CallOffLine[],
  orderId: string,
): { lines: CallOffLine[]; released: number } {
  let released = 0;
  const next = lines.map((line) => {
    if (line.orderId !== orderId || line.released) return line;
    released += 1;
    return { ...line, released: true };
  });
  return { lines: next, released };
}
