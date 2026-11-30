// Returns and credits for buyers (docs/design/returns.md; plan TD-11): the view core-api
// answers, the notices the page shows, and the credit form's reader. core-api decides what may be
// returned or credited and refuses anything else; these only read a form and choose what the
// page offers.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { z } from 'zod';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type OrderReturnsView = Ok<'/v1/checkouts/{id}/orders/{orderId}/returns', 'get'>;
export type ReturnView = OrderReturnsView['returns'][number];

/** What the buyer just did, as the page's address says. */
export const RETURNS_NOTICES = [
  'credited',
  'invalid',
  'limit',
  'changed',
  'released',
  'failed',
] as const;
export type ReturnsNotice = (typeof RETURNS_NOTICES)[number];
export const returnsNotice = (value: string | undefined): ReturnsNotice | null =>
  (RETURNS_NOTICES as readonly string[]).includes(value ?? '') ? (value as ReturnsNotice) : null;

/** core-api's refusal as the page's notice. */
export function noticeOfReturnCode(code: string | undefined): ReturnsNotice {
  if (code === 'RETURN_QUANTITY_INVALID' || code === 'VALIDATION_FAILED') return 'invalid';
  if (code === 'RETURN_LIMIT') return 'limit';
  if (code === 'RETURN_CHANGED') return 'changed';
  if (code === 'ORDER_RELEASED' || code === 'RETURN_WINDOW_CLOSED') return 'released';
  return 'failed';
}

export const ShortfallText = z.string().trim().min(10).max(2000);

/**
 * The credit form: for each line that can be credited, how many never arrived (`credit_<lineNo>`),
 * within what core-api said is left; null when nothing valid was chosen.
 */
export function shortfallFrom(
  form: FormData,
  view: Pick<OrderReturnsView, 'returnable'>,
): { lineNo: number; quantity: number }[] | null {
  const chosen: { lineNo: number; quantity: number }[] = [];
  for (const line of view.returnable) {
    const raw = String(form.get(`credit_${line.lineNo}`) ?? '').trim();
    if (!raw) continue;
    if (!/^\d{1,7}$/.test(raw)) return null;
    const quantity = Number(raw);
    if (quantity === 0) continue;
    if (quantity > line.creditable) return null;
    chosen.push({ lineNo: line.lineNo, quantity });
  }
  return chosen.length > 0 ? chosen : null;
}

/** Whether a seller's part shows its returns: one exists, or something can be credited. */
export const showsReturns = (view: Pick<OrderReturnsView, 'returns' | 'returnable'>) =>
  view.returns.length > 0 || view.returnable.some((l) => l.creditable > 0);

/** Lines that can still be credited, for the form. */
export const creditableLines = (view: Pick<OrderReturnsView, 'returnable'>) =>
  view.returnable.filter((l) => l.creditable > 0);
