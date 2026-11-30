// The buyer's purchase order over one of the seller's shop orders (docs/design/purchasing.md §9;
// plan TD-06): what Seller Hub shows of it and when it offers the acknowledgment. core-api
// decides; these only choose the words and refuse a form before it is sent. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { SELLER_ORDER_ID } from './orders';

type Ok<P extends keyof CoreApiPaths, M extends 'get'> = CoreApiPaths[P][M] extends {
  responses: { 200: { content: { 'application/json': infer T } } };
}
  ? T
  : never;

export type SellerPurchaseOrder = NonNullable<
  Ok<'/v1/orgs/{orgId}/seller-orders/{id}/purchase-order', 'get'>['purchaseOrder']
>;

type Facts = Pick<SellerPurchaseOrder, 'status' | 'revision' | 'awaitsAcknowledgment'>;

/**
 * P17: the terms in force wait for the seller's acknowledgment and the viewer may give it. A
 * cancelled purchase order asks for none: there is nothing left to deliver against it.
 */
export const mayAcknowledge = (order: Facts, isOwner: boolean): boolean =>
  isOwner && order.status === 'issued' && order.awaitsAcknowledgment;

/** Where the acknowledgment stands, in the seller's words. */
export function acknowledgmentText(order: Facts): string {
  if (order.status === 'cancelled') return 'Cancelled. Nothing is delivered against it.';
  return order.awaitsAcknowledgment
    ? `Revision ${order.revision} waits for your acknowledgment.`
    : `You acknowledged revision ${order.revision}.`;
}

/** What the buyer changed in an amendment, in words. */
export const CHANGED_TEXT: Readonly<Record<string, string>> = {
  wantedBy: 'the date wanted',
  termsNote: 'the terms and instructions',
};

/** A later revision's change in a sentence; nothing for the first revision. */
export function changedText(order: Pick<SellerPurchaseOrder, 'revision' | 'revisions'>) {
  const latest = order.revisions.find((r) => r.revision === order.revision);
  if (!latest || latest.kind !== 'amended') return undefined;
  const what = latest.changed.map((field) => CHANGED_TEXT[field]).filter(Boolean);
  return what.length > 0
    ? `The buyer changed ${what.join(' and ')} in this revision.`
    : 'The buyer amended it in this revision.';
}

/** The acknowledgment's form: the order and the revision the page showed. */
export function acknowledgmentFrom(form: {
  orderId: unknown;
  revision: unknown;
}): { ok: true; value: { orderId: string; revision: number } } | { ok: false } {
  const orderId = String(form.orderId ?? '');
  const revision = Number(String(form.revision ?? ''));
  if (!SELLER_ORDER_ID.test(orderId)) return { ok: false };
  if (!Number.isInteger(revision) || revision < 1) return { ok: false };
  return { ok: true, value: { orderId, revision } };
}
