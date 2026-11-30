// A BOQ's sellers compared line by line (docs/design/boq-ranking.md §6; TD-29): the
// page's address, the choice per line read from the form, and the words for a line's state and a
// seller left out. core-api ranks and carts; these only shape and say. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Ok<P extends keyof CoreApiPaths> = CoreApiPaths[P]['get'] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;
export type RankingView = Ok<'/v1/boqs/{id}/ranking'>;
export type RankingLine = RankingView['lines'][number];
export type RankedSeller = RankingLine['ranked'][number];

const ADDRESS_ID = /^adr_[0-9A-HJKMNP-TV-Z]{26}$/;
const VARIANT_ID = /^var_[0-9A-HJKMNP-TV-Z]{26}$/;
const OFFER_ID = /^cpi_[0-9A-HJKMNP-TV-Z]{26}$/;
const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;

/** The page, for a BOQ and an address (and the business acting for, B11). */
export function rankingHref(
  boqId: string,
  params: { addressId?: string | null; orgId?: string | null } = {},
): string {
  const query = new URLSearchParams();
  if (params.addressId) query.set('addressId', params.addressId);
  if (params.orgId) query.set('for', params.orgId);
  const text = query.toString();
  return `/account/boqs/${boqId}/suppliers${text ? `?${text}` : ''}`;
}

/** An address id from the page's query or form; null otherwise. */
export const addressFrom = (value: unknown): string | null => {
  const text = String(value ?? '');
  return ADDRESS_ID.test(text) ? text : null;
};

/** A business id from the page's form; null otherwise. */
export const orgFrom = (value: unknown): string | null => {
  const text = String(value ?? '');
  return ORG_ID.test(text) ? text : null;
};

/**
 * R8: the offers chosen per line, from fields named `choice:<variantId>` whose value is the
 * offer; null when one cannot be read (a forged form), [] when none is chosen.
 */
export function choicesFrom(form: {
  forEach(fn: (value: FormDataEntryValue, key: string) => void): void;
}): { variantId: string; offerId: string }[] | null {
  const lines: { variantId: string; offerId: string }[] = [];
  let bad = false;
  form.forEach((value, key) => {
    if (!key.startsWith('choice:')) return;
    const variantId = key.slice('choice:'.length);
    const offerId = String(value);
    if (!VARIANT_ID.test(variantId) || !OFFER_ID.test(offerId)) bad = true;
    else lines.push({ variantId, offerId });
  });
  return bad ? null : lines;
}

/** The message key for a line that is not ranked; null for a ranked one. */
export const stateKey = (state: RankingLine['state']) =>
  state === 'ranked' ? null : (`state.${state}` as const);

/** The message key for why a seller is left out. */
export const reasonKey = (reason: RankingLine['excluded'][number]['reasons'][number]) =>
  `reason.${reason}` as const;

/** The message key for an error code core-api answered; the generic one otherwise. */
export function rankingErrorKey(
  code: string | undefined,
):
  | 'error.CHOICE_INVALID'
  | 'error.SITE_REQUIRED'
  | 'error.RANKING_OFF'
  | 'error.RANKING_TOO_LARGE'
  | 'error.generic'
  | null {
  if (!code) return null;
  switch (code) {
    case 'CHOICE_INVALID':
    case 'SITE_REQUIRED':
    case 'RANKING_OFF':
    case 'RANKING_TOO_LARGE':
      return `error.${code}`;
    default:
      return 'error.generic';
  }
}

/** An average rating in stars to one decimal, "4.2". */
export const stars = (average: number) =>
  average.toLocaleString('en-IN', { maximumFractionDigits: 1, minimumFractionDigits: 1 });

/** R6: each weight as a whole percentage of their sum (0 each when they sum to nothing). */
export function weightShares(w: RankingView['weights']) {
  const total = w.costBps + w.deliveryBps + w.ratingBps + w.stockBps;
  const pct = (v: number) => (total > 0 ? Math.round((v * 100) / total) : 0);
  return {
    cost: pct(w.costBps),
    delivery: pct(w.deliveryBps),
    rating: pct(w.ratingBps),
    stock: pct(w.stockBps),
  };
}
