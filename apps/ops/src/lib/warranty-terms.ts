// Warranty terms on a product or a service as Ops set them (docs/design/warranties.md §2): the
// months and the terms in words, both or neither; copied into each customer's warranty when the
// goods are delivered or the work handed over, so a change applies to later ones only. Pure.
import type { Read } from './trades';

/** core-api's bounds (catalogue dto.ts): 1–120 months, terms up to 2,000 characters. */
export const MIN_WARRANTY_MONTHS = 1;
export const MAX_WARRANTY_MONTHS = 120;
export const MAX_WARRANTY_TERMS = 2000;

export interface WarrantyTerms {
  warrantyMonths: number | null;
  warrantyTerms: string | null;
}

/** Both blank clears the terms; both filled sets them; one without the other is refused. */
export function readWarrantyTerms(fields: { months: string; terms: string }): Read<WarrantyTerms> {
  const rawMonths = fields.months.trim();
  const terms = fields.terms.trim();
  if (rawMonths === '' && terms === '') {
    return { ok: true, body: { warrantyMonths: null, warrantyTerms: null } };
  }
  if (rawMonths === '' || terms === '') return { ok: false, error: 'warranty_terms' };
  const months = Number(rawMonths);
  if (!Number.isInteger(months) || months < MIN_WARRANTY_MONTHS || months > MAX_WARRANTY_MONTHS) {
    return { ok: false, error: 'warranty_months' };
  }
  if (terms.length > MAX_WARRANTY_TERMS) return { ok: false, error: 'warranty_terms_long' };
  return { ok: true, body: { warrantyMonths: months, warrantyTerms: terms } };
}

/** "12 months", "None". */
export const warrantyText = (t: { warrantyMonths: number | null }) =>
  t.warrantyMonths === null
    ? 'None'
    : `${t.warrantyMonths} ${t.warrantyMonths === 1 ? 'month' : 'months'}`;
