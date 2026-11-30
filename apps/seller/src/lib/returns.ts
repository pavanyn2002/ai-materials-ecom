// The seller's side of returns and credits (docs/design/returns.md R3, R6; plan TD-11): the
// view core-api answers, which returns wait for the seller's answer or inspection, and the
// inspection form's reader. core-api decides; these only read and choose.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type SellerReturns = Ok<'/v1/orgs/{orgId}/seller-orders/{id}/returns', 'get'>;
export type SellerReturn = SellerReturns['returns'][number];

export const RETURN_ID = /^ret_[0-9A-HJKMNP-TV-Z]{26}$/;

/** A return waiting for the seller to agree to its pickup (or credit). */
export const awaitsAnswer = (row: SellerReturn) =>
  row.status === 'requested' &&
  row.authorisedAs === null &&
  row.respondBy !== null &&
  row.supplierResponse === null &&
  row.opsDecision === null;

/** A return come back to the seller and not yet inspected. */
export const awaitsInspection = (row: SellerReturn) =>
  row.kind === 'return' &&
  row.inspectedAt === null &&
  ['received', 'refunding', 'refunded', 'replacing', 'replaced', 'settled'].includes(row.status);

/**
 * The inspection form: for each returned line, how many are fit to sell again
 * (`resaleable-<lineNo>`); the rest are damaged. Null when a number is not whole or too many.
 */
export function inspectionFrom(
  form: FormData,
  row: Pick<SellerReturn, 'lines'>,
): { lineNo: number; resaleable: number; damaged: number }[] | null {
  const out: { lineNo: number; resaleable: number; damaged: number }[] = [];
  for (const line of row.lines) {
    const raw = String(form.get(`resaleable-${line.lineNo}`) ?? '0').trim() || '0';
    if (!/^\d{1,7}$/.test(raw)) return null;
    const resaleable = Number(raw);
    if (resaleable > line.quantity) return null;
    out.push({ lineNo: line.lineNo, resaleable, damaged: line.quantity - resaleable });
  }
  return out;
}
