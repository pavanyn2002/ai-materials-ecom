// A buyer's returns in one list, changing an unpaid order, the payment receipt and asking for a
// missing product (docs/design/buyer-extras.md §6; FG-13): the views core-api answers and the
// forms' readers. core-api decides what may be changed, priced or asked and refuses anything else;
// these only read a form and choose the words.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { accountBuyerExtras } from '../../i18n/messages/account-buyer-extras';
import type { Tone } from './format';
import { statementPdf, type StatementPdf } from './trade-extras';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type BuyerReturn = Ok<'/v1/returns', 'get'>['returns'][number];
export type EditView = Ok<'/v1/checkouts/{id}/edit', 'get'>;
export type EditLine = EditView['lines'][number];
export type EditReason = NonNullable<EditView['reason']>;
export type ProductRequest = Ok<'/v1/catalogue/product-requests', 'get'>['requests'][number];

const t = (locale: Locale) => translator(locale, accountBuyerExtras);

/** A return's kind in words. */
export const returnKindText = (kind: BuyerReturn['kind'], locale: Locale): string =>
  kind === 'shortfall' ? t(locale)('shortfallKind') : t(locale)('returnKind');

const REASON_KEYS = {
  paid: 'reasonPaid',
  lapsed: 'reasonLapsed',
  business: 'reasonBusiness',
  not_from_cart: 'reasonNotFromCart',
  payment_method: 'reasonPaymentMethod',
  deposit: 'reasonDeposit',
  installation: 'reasonInstallation',
  samples: 'reasonSamples',
  boq: 'reasonBoq',
  transport: 'reasonTransport',
} as const satisfies Record<EditReason, string>;

/** Why an order cannot be changed, in words; the general sentence for none. */
export const editReasonText = (reason: EditReason | null, locale: Locale): string =>
  reason ? t(locale)(REASON_KEYS[reason]) : t(locale)('cannotChange');

/** The form field of a line's new quantity. */
export const quantityField = (line: Pick<EditLine, 'orderId' | 'lineNo'>) =>
  `qty_${line.orderId}_${line.lineNo}`;

const MAX_QUANTITY = 10_000;

/**
 * The lines whose quantity the form changes (0 drops one), within what core-api takes; an empty
 * list when nothing changed, null when a quantity is not a whole number in bounds.
 */
export function editedLines(
  form: FormData,
  lines: readonly Pick<EditLine, 'orderId' | 'lineNo' | 'quantity'>[],
): { orderId: string; lineNo: number; quantity: number }[] | null {
  const out: { orderId: string; lineNo: number; quantity: number }[] = [];
  for (const line of lines) {
    const raw = String(form.get(quantityField(line)) ?? '').trim();
    if (raw === '') continue;
    if (!/^\d{1,5}$/.test(raw)) return null;
    const quantity = Number(raw);
    if (quantity > MAX_QUANTITY) return null;
    if (quantity !== line.quantity)
      out.push({ orderId: line.orderId, lineNo: line.lineNo, quantity });
  }
  return out;
}

/** The receipt PDF as Media answers for it; a failed render has its own words. */
export function receiptPdf(read: Parameters<typeof statementPdf>[0]): StatementPdf {
  const pdf = statementPdf(read);
  return pdf.kind === 'failed' && pdf.error === 'statement_pdf_failed'
    ? { kind: 'failed', error: 'receipt_pdf_failed' }
    : pdf;
}

/** A request's state in words and the badge tone it shows with. */
export function requestStatus(
  status: ProductRequest['status'],
  locale: Locale,
): { label: string; tone: Tone } {
  if (status === 'added') return { label: t(locale)('requestAdded'), tone: 'done' };
  if (status === 'declined') return { label: t(locale)('requestDeclined'), tone: 'neutral' };
  return { label: t(locale)('requestOpen'), tone: 'waiting' };
}

const CATEGORY_ID = /^cat_[0-9A-HJKMNP-TV-Z]{26}$/;

/** The product-request form as core-api takes it; null when the name is not 3 to 120 characters. */
export function productRequestFrom(form: FormData): {
  name: string;
  brand: string | null;
  categoryId: string | null;
  description: string | null;
  link: string | null;
} | null {
  const text = (key: string) => String(form.get(key) ?? '').trim();
  const name = text('name').replace(/\s+/g, ' ');
  if (name.length < 3 || name.length > 120) return null;
  const description = text('description');
  if (description.length > 1000) return null;
  const brand = text('brand').replace(/\s+/g, ' ');
  if (brand.length > 80) return null;
  const category = text('categoryId');
  const link = text('link');
  return {
    name,
    brand: brand || null,
    categoryId: CATEGORY_ID.test(category) ? category : null,
    description: description || null,
    link: link || null,
  };
}

/** A return's badge tone: done (refunded, replaced, settled), gone (withdrawn), or under way. */
export const returnTone = (status: BuyerReturn['status']): 'brand' | 'neutral' | 'warning' =>
  ['refunded', 'replaced', 'settled'].includes(status)
    ? 'brand'
    : status === 'withdrawn'
      ? 'neutral'
      : 'warning';
