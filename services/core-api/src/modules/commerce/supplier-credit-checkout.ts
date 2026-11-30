// What a checkout on a supplier's credit may and may not carry (docs/design/supplier-credit.md D5;
// TD-17), decided before anything is held: the business the cart is bought for, placed by
// one whose role places its purchases, with one way to pay (no EMI plan, deposit or shared trip),
// and a cart of one supplier's goods with no installation, sample or {Brand} promotion. Pure.
import { AppError } from '@platform/kernel';

/** What to take off the cart or the checkout to pay on credit (`SUPPLIER_CREDIT_NOT_WITH`). */
export type NotWith = 'emi' | 'deposit' | 'shared_trip' | 'installation' | 'sample' | 'promotion';

const notWith = (remove: NotWith) =>
  new AppError(
    'SUPPLIER_CREDIT_NOT_WITH',
    422,
    'Credit does not pay for this; take it off, or pay another way.',
    { remove },
  );

/** D5: what is known before the cart is priced. */
export interface CreditRequest {
  enabled: boolean;
  /** The business the cart is bought for; null for the customer themselves. */
  buyerOrgId: string | null;
  /** The businesses whose purchases the session may place (`org:purchases:place`). */
  placeOrgIds: readonly string[];
  emi: boolean;
  deposit: boolean;
  sharedTrip: boolean;
}

/** D5: refusals that come before anything is priced, held or opened at Payments. */
export function assertCreditRequest(r: CreditRequest): void {
  if (!r.enabled) {
    throw new AppError(
      'SUPPLIER_CREDIT_UNAVAILABLE',
      422,
      'Supplier credit is not available for this order.',
    );
  }
  if (r.buyerOrgId === null) {
    throw new AppError(
      'SUPPLIER_CREDIT_BUSINESS',
      422,
      'Choose your business in the cart to buy on a supplier’s credit.',
    );
  }
  if (!r.placeOrgIds.includes(r.buyerOrgId)) {
    throw new AppError(
      'PLACE_NOT_ALLOWED',
      403,
      'Your role prepares this business’s purchases; hand this one to a member who places them.',
      { reason: 'org_purchases_place', orgId: r.buyerOrgId },
    );
  }
  if (r.emi) throw notWith('emi');
  if (r.deposit) throw notWith('deposit');
  if (r.sharedTrip) throw notWith('shared_trip');
}

/** D5: what the priced cart holds. */
export interface CreditCart {
  orders: readonly { sellerOrgId: string; sample: boolean }[];
  installations: number;
  /** {Brand}'s promotions applied; a seller's own discount is not one and applies as usual. */
  promotionsApplied: boolean;
}

/** D5: the one supplier whose goods the cart holds, or the reason it cannot be bought on credit. */
export function creditSupplierOf(cart: CreditCart): string {
  if (cart.orders.some((o) => o.sample)) throw notWith('sample');
  if (cart.installations > 0) throw notWith('installation');
  if (cart.promotionsApplied) throw notWith('promotion');
  const suppliers = [...new Set(cart.orders.map((o) => o.sellerOrgId))];
  if (suppliers.length !== 1) {
    throw new AppError(
      'SUPPLIER_CREDIT_ONE_SUPPLIER',
      422,
      'Credit pays for one supplier’s goods at a time; take the others out of the cart.',
      { suppliers: suppliers.length },
    );
  }
  return suppliers[0]!;
}
