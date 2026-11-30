// A business's own suppliers, rate agreements and call-offs on the web (docs/design/
// rate-agreements.md §6; TD-27): the links that carry the business, each state's tone, and the
// forms read into core-api's bodies (core-api checks every one again). Pure: unit-tested.
import { ORG_ID } from './boq-owners';
import type { Tone } from './format';
import { paiseToRupees, rupeesToPaise } from './purchase-approvals';

export const LINK_ID = /^csl_[0-9A-HJKMNP-TV-Z]{26}$/;
export const AGREEMENT_ID = /^rag_[0-9A-HJKMNP-TV-Z]{26}$/;
export const CALL_OFF_ID = /^cof_[0-9A-HJKMNP-TV-Z]{26}$/;
const OFFER_ID = /^cpi_[0-9A-HJKMNP-TV-Z]{26}$/;
const CONTEXT_ID = /^pcx_[0-9A-HJKMNP-TV-Z]{26}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_SUPPLIER_LABEL = 80;
export const MAX_TERMS_TEXT = 1000;
/** Rows an agreement's form shows; more lines are agreed by a further version. */
export const AGREEMENT_FORM_ROWS = 10;
/** The most rows a version's form reads: core-api's lines per agreement (its default). */
export const MAX_FORM_ROWS = 100;

const forBusiness = (orgId: string) => new URLSearchParams({ for: orgId }).toString();
export const suppliersHref = (orgId: string) =>
  `/account/purchases/suppliers?${forBusiness(orgId)}`;
export const agreementsHref = (orgId: string) =>
  `/account/purchases/agreements?${forBusiness(orgId)}`;
export const agreementHref = (orgId: string, id: string) =>
  `/account/purchases/agreements/${id}?${forBusiness(orgId)}`;

export type LinkStatus = 'invited' | 'active' | 'withdrawn' | 'ended';
export type AgreementStanding = 'proposed' | 'not_yet' | 'active' | 'expired' | 'ended';
export type CallOffStatus = 'draft' | 'placing' | 'placed' | 'cancelled';

export const LINK_TONE: Readonly<Record<LinkStatus, Tone>> = {
  invited: 'waiting',
  active: 'safe',
  withdrawn: 'neutral',
  ended: 'neutral',
};
export const STANDING_TONE: Readonly<Record<AgreementStanding, Tone>> = {
  proposed: 'waiting',
  not_yet: 'waiting',
  active: 'safe',
  expired: 'neutral',
  ended: 'neutral',
};
export const CALL_OFF_TONE: Readonly<Record<CallOffStatus, Tone>> = {
  draft: 'waiting',
  placing: 'waiting',
  placed: 'done',
  cancelled: 'neutral',
};

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const whole = (value: string) => (/^[1-9]\d{0,7}$/.test(value) ? Number(value) : null);

/** A form's business and, when it names them, its link, agreement and call-off. */
export function parseStep(form: FormData):
  | {
      ok: true;
      value: { orgId: string; linkId?: string; agreementId?: string; callOffId?: string };
    }
  | { ok: false } {
  const orgId = text(form, 'orgId');
  const linkId = text(form, 'linkId');
  const agreementId = text(form, 'agreementId');
  const callOffId = text(form, 'callOffId');
  if (!ORG_ID.test(orgId)) return { ok: false };
  if (linkId && !LINK_ID.test(linkId)) return { ok: false };
  if (agreementId && !AGREEMENT_ID.test(agreementId)) return { ok: false };
  if (callOffId && !CALL_OFF_ID.test(callOffId)) return { ok: false };
  return {
    ok: true,
    value: {
      orgId,
      ...(linkId ? { linkId } : {}),
      ...(agreementId ? { agreementId } : {}),
      ...(callOffId ? { callOffId } : {}),
    },
  };
}

/** A1: the business's own name for the supplier it invites. */
export function parseLabel(form: FormData): string | null {
  const label = text(form, 'label');
  return label.length >= 1 && label.length <= MAX_SUPPLIER_LABEL ? label : null;
}

export interface OfferTermLine {
  lineNo: number;
  kind: 'offer';
  offerId: string;
  unitPricePaise: string;
  minQuantity: number;
  maxQuantity: number | null;
}

export interface TermsForm {
  validFrom: string;
  validUntil: string;
  contextIds: null;
  lines: OfferTermLine[];
  valueCeilingPaise: string | null;
  minOrderPaise: string | null;
  paymentTerms: string | null;
  note: null;
  sourceBidId: string | null;
}

export type TermsError = 'ra_dates' | 'ra_lines' | 'ra_money' | 'ra_words';

/**
 * A3: the agreement's form: its days, up to ten offer lines (`offer_<n>`, `price_<n>` in
 * rupees, `min_<n>`, `max_<n>` empty for no ceiling; a row left empty is skipped), the value
 * agreed and the minimum order in rupees (empty: none), and the payment terms. Every site.
 */
export function parseTerms(
  form: FormData,
  rows: number = AGREEMENT_FORM_ROWS,
): { ok: true; value: TermsForm } | { ok: false; error: TermsError } {
  const validFrom = text(form, 'validFrom');
  const validUntil = text(form, 'validUntil');
  if (!DATE.test(validFrom) || !DATE.test(validUntil) || validUntil < validFrom) {
    return { ok: false, error: 'ra_dates' };
  }
  const lines: OfferTermLine[] = [];
  for (let n = 1; n <= Math.min(Math.max(rows, 1), MAX_FORM_ROWS); n += 1) {
    const offerId = text(form, `offer_${n}`);
    const price = text(form, `price_${n}`);
    if (!offerId && !price) continue;
    const paise = rupeesToPaise(price);
    const min = whole(text(form, `min_${n}`) || '1');
    const maxText = text(form, `max_${n}`);
    const max = maxText ? whole(maxText) : null;
    if (!OFFER_ID.test(offerId) || paise === null || paise === '0' || min === null) {
      return { ok: false, error: 'ra_lines' };
    }
    if (maxText && (max === null || max < min)) return { ok: false, error: 'ra_lines' };
    lines.push({
      lineNo: lines.length + 1,
      kind: 'offer',
      offerId,
      unitPricePaise: paise,
      minQuantity: min,
      maxQuantity: max,
    });
  }
  if (lines.length === 0) return { ok: false, error: 'ra_lines' };
  const money = (name: string): string | null | undefined => {
    const written = text(form, name);
    if (!written) return null;
    const paise = rupeesToPaise(written);
    return paise === null || paise === '0' ? undefined : paise;
  };
  const valueCeilingPaise = money('valueCeiling');
  const minOrderPaise = money('minOrder');
  if (valueCeilingPaise === undefined || minOrderPaise === undefined) {
    return { ok: false, error: 'ra_money' };
  }
  const paymentTerms = text(form, 'paymentTerms');
  if (paymentTerms.length > MAX_TERMS_TEXT) return { ok: false, error: 'ra_words' };
  const sourceBidId = text(form, 'sourceBidId');
  return {
    ok: true,
    value: {
      validFrom,
      validUntil,
      contextIds: null,
      lines,
      valueCeilingPaise,
      minOrderPaise,
      paymentTerms: paymentTerms || null,
      note: null,
      sourceBidId: /^rfb_[0-9A-HJKMNP-TV-Z]{26}$/.test(sourceBidId) ? sourceBidId : null,
    },
  };
}

/** A6: a call-off's form: its site and, per agreement line, the units wanted (`qty_<lineNo>`). */
export function parseCallOff(
  form: FormData,
  lineNos: readonly number[],
):
  | { ok: true; value: { contextId: string; lines: { lineNo: number; quantity: number }[] } }
  | { ok: false; error: 'co_site' | 'co_lines' } {
  const contextId = text(form, 'contextId');
  if (!CONTEXT_ID.test(contextId)) return { ok: false, error: 'co_site' };
  const lines: { lineNo: number; quantity: number }[] = [];
  for (const lineNo of lineNos) {
    const written = text(form, `qty_${lineNo}`);
    if (!written) continue;
    const quantity = whole(written);
    if (quantity === null) return { ok: false, error: 'co_lines' };
    lines.push({ lineNo, quantity });
  }
  return lines.length === 0
    ? { ok: false, error: 'co_lines' }
    : { ok: true, value: { contextId, lines } };
}

/** A version's terms as core-api answers them (rate-agreement-dto.ts `TermsDto`). */
export interface VersionTerms {
  validFrom: string;
  validUntil: string;
  contextIds: string[] | null;
  lines: (
    | {
        lineNo: number;
        kind: 'offer';
        offerId: string;
        unitPricePaise: string;
        minQuantity: number;
        maxQuantity: number | null;
      }
    | {
        lineNo: number;
        kind: 'category';
        categoryId: string;
        discountBps: number;
        minQuantity: number;
      }
  )[];
  valueCeilingPaise: string | null;
  minOrderPaise: string | null;
  paymentTerms: string | null;
  note: string | null;
  sourceBidId: string | null;
}

/** What the terms form shows first: empty for a new agreement, a version's for its next one. */
export interface TermsDefaults {
  validFrom: string;
  validUntil: string;
  rows: { offerId: string; price: string; min: string; max: string }[];
  valueCeiling: string;
  minOrder: string;
  paymentTerms: string;
}

/** A3 (FS-02): a version's terms as the form for the next version shows them, offer lines only. */
export function termsDefaults(terms: VersionTerms): TermsDefaults {
  return {
    validFrom: terms.validFrom,
    validUntil: terms.validUntil,
    rows: terms.lines.flatMap((l) =>
      l.kind === 'offer'
        ? [
            {
              offerId: l.offerId,
              price: paiseToRupees(l.unitPricePaise),
              min: String(l.minQuantity),
              max: l.maxQuantity === null ? '' : String(l.maxQuantity),
            },
          ]
        : [],
    ),
    valueCeiling: terms.valueCeilingPaise ? paiseToRupees(terms.valueCeilingPaise) : '',
    minOrder: terms.minOrderPaise ? paiseToRupees(terms.minOrderPaise) : '',
    paymentTerms: terms.paymentTerms ?? '',
  };
}

/** Rows the next version's form shows: ten, or as many offer lines as the latest has. */
export const versionRows = (defaults: TermsDefaults) =>
  Math.min(Math.max(AGREEMENT_FORM_ROWS, defaults.rows.length), MAX_FORM_ROWS);

/**
 * A3 (FS-02): the next version's terms: the form's offer lines, days and money, with what the form
 * cannot show carried from the latest version as it was: its sites, its category lines (numbered
 * after the offer lines), its note and the quote it was made from.
 */
export function nextVersionTerms(form: TermsForm, latest: VersionTerms) {
  const categories = latest.lines
    .filter((l) => l.kind === 'category')
    .map((l, i) => ({ ...l, lineNo: form.lines.length + i + 1 }));
  return {
    ...form,
    contextIds: latest.contextIds,
    lines: [...form.lines, ...categories],
    note: latest.note,
    sourceBidId: latest.sourceBidId,
  };
}

/** An agreed or listed price as the page shows it, in rupees without separators. */
export const rupeesOf = (paise: string): string => paiseToRupees(paise);
