// The seller's side of sending in parts and of the buyer's receipts (goods-receiving.md R1, R2,
// R5, R8; plan TD-10): what each line has sent and the buyer accepted, the part form's reader,
// and whether a part may still be sent. core-api decides; these only read and choose.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type SellerReceiving = Ok<'/v1/orgs/{orgId}/seller-orders/{id}/receiving', 'get'>;

export const DISPATCH_ID = /^odp_[0-9A-HJKMNP-TV-Z]{26}$/;

/** What is left to send of each line: ordered, less sent and closed. */
export const leftToSend = (view: SellerReceiving) =>
  view.lines
    .map((l) => ({
      lineNo: l.lineNo,
      description: l.description,
      left: l.ordered - l.dispatched - l.notShipped,
    }))
    .filter((l) => l.left > 0);

/** Whether the seller may send a part now: its own delivery, accepted or partly sent, not closed. */
export const maySendPart = (view: SellerReceiving, status: string) =>
  (status === 'confirmed' || (status === 'dispatched' && view.inParts)) &&
  !view.parts.some((p) => p.kind === 'closure') &&
  leftToSend(view).length > 0;

/** Whether what is left may be closed: some was sent in parts and some is left. */
export const mayCloseRest = (view: SellerReceiving, status: string) =>
  status === 'dispatched' &&
  view.inParts &&
  !view.parts.some((p) => p.kind === 'closure') &&
  leftToSend(view).length > 0;

type Read<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * A part's form: a whole quantity for each line sent (blank or 0 leaves the line out), the batch
 * named for it, the vehicle and the e-way bill's own number when there is one.
 */
export function partFrom(
  form: { get(name: string): unknown },
  lineNos: readonly number[],
): Read<{
  lines: { lineNo: number; quantity: number; batch?: string }[];
  vehicleNumber?: string;
  ewayBillNumber?: string;
}> {
  const lines: { lineNo: number; quantity: number; batch?: string }[] = [];
  for (const lineNo of lineNos) {
    const raw = String(form.get(`line-${lineNo}`) ?? '').trim();
    if (raw === '' || raw === '0') continue;
    if (!/^\d{1,8}$/.test(raw)) return { ok: false, error: 'PART_INVALID' };
    const batch = String(form.get(`batch-${lineNo}`) ?? '').trim();
    if (batch.length > 60) return { ok: false, error: 'PART_INVALID' };
    lines.push({ lineNo, quantity: Number(raw), ...(batch ? { batch } : {}) });
  }
  if (lines.length === 0) return { ok: false, error: 'PART_INVALID' };
  const vehicleNumber = String(form.get('vehicleNumber') ?? '').trim();
  const ewayBillNumber = String(form.get('ewayBillNumber') ?? '').trim();
  if (vehicleNumber && !/^[A-Za-z0-9 -]{4,15}$/.test(vehicleNumber))
    return { ok: false, error: 'vehicle' };
  if (ewayBillNumber && !/^\d{12}$/.test(ewayBillNumber)) return { ok: false, error: 'eway_bill' };
  return {
    ok: true,
    value: {
      lines,
      ...(vehicleNumber ? { vehicleNumber } : {}),
      ...(ewayBillNumber ? { ewayBillNumber } : {}),
    },
  };
}
