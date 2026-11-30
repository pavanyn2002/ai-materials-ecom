// A supplier's own delivery's code and challan in Seller Hub (docs/design/own-delivery.md §6,
// FG-14): the buyer's six digits as the driver or seller types them (spaces allowed, nothing else
// kept), and where a part's challan is printed.

export type CodeRead = { ok: true; value: string | undefined } | { ok: false; error: string };

/** An empty field sends no code (the buyer's policy decides whether one is needed). */
export function deliveryCodeFrom(raw: unknown): CodeRead {
  const text = String(raw ?? '').replace(/\s+/g, '');
  if (text === '') return { ok: true, value: undefined };
  return /^\d{6}$/.test(text) ? { ok: true, value: text } : { ok: false, error: 'delivery_code' };
}

/** The print route of a part's challan (C4). */
export const challanHref = (orderId: string, dispatchId: string) =>
  `/seller-orders/${encodeURIComponent(orderId)}/parts/${encodeURIComponent(dispatchId)}/challan`;
