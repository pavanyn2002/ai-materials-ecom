// Who may check out what carries a business's BOQ or site (docs/design/purchasing.md P5, P6;
// plan TD-04, the TD-01 audit §4.1): such a purchase is bought for that business, by a member
// who may place its purchases. Asked before anything is priced or held, so a refusal leaves the
// cart as it was.
import { AppError } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { inArray } from 'drizzle-orm';
import type { PricedCheckout } from './checkout-rules';
import type { PayWith, Placement } from './purchase-approval-rules';
import { purchaseRefusal } from './saved-purchase-rules';
import { commerceBoqImports } from './schema-boqs';

/**
 * purchasing.md P11: a checkout just priced, as the approval check reads it: where it is
 * delivered, how it is paid, and each seller order's lines by product, with what the business
 * pays for them before GST (net of the seller's and its tier's discounts; freight, GST and what
 * {Brand}'s promotions give are not part of what is approved).
 */
export function placementOfCheckout(
  source: {
    site: { city: string; pincode: string };
    procurementContextId?: string | null | undefined;
    payWith?: PayWith | 'bank_transfer' | undefined;
  },
  priced: PricedCheckout,
): Placement {
  return {
    contextId: source.procurementContextId ?? null,
    city: source.site.city,
    pincode: source.site.pincode,
    // A bank transfer is the business's own money, as a card is (material-bank-transfer.md T2):
    // approved as paid at checkout; only a lender's credit is other terms.
    // supplier-credit.md M4: credit from the supplier is other terms too: an approval names it.
    payWith:
      source.payWith === 'trade_credit' || source.payWith === 'supplier_credit'
        ? source.payWith
        : 'checkout',
    lines: priced.orders.flatMap((order) =>
      order.priced.lines.map((line) => ({
        variantId: line.variantId,
        sellerOrgId: order.sellerOrgId,
        quantity: line.quantity,
        amountPaise: line.taxablePaise,
        ...(line.sample ? { sample: true as const } : {}),
      })),
    ),
  };
}

export interface BusinessPurchase {
  /** The BOQs whose rows the cart's lines carry (boq.md B8). */
  boqIds: readonly string[];
  /** The business the cart is bought for; null for the customer themselves. */
  buyerOrgId: string | null;
  /** The checkout delivers to a site of the business (P6). */
  forSite: boolean;
  /** The businesses whose purchases the session may place (`org:purchases:place`). */
  placeOrgIds: readonly string[];
}

/** The businesses that own these BOQs; a person's own BOQ names none. */
async function owningOrgs(db: Db, boqIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(boqIds)];
  if (ids.length === 0) return [];
  const rows = await db
    .select({ buyerOrgId: commerceBoqImports.buyerOrgId })
    .from(commerceBoqImports)
    .where(inArray(commerceBoqImports.id, ids));
  return [...new Set(rows.flatMap((r) => (r.buyerOrgId === null ? [] : [r.buyerOrgId])))];
}

/**
 * P5: 422 `BUYER_ORG_REQUIRED` when the cart carries a business's BOQ rows (or names its site)
 * and is not bought for that business; 403 `PLACE_NOT_ALLOWED` when the member's role there does
 * not place its purchases (they hand a saved purchase to one whose role does).
 */
export async function assertBusinessPurchase(db: Db, purchase: BusinessPurchase): Promise<void> {
  const boqOrgIds = await owningOrgs(db, purchase.boqIds);
  const refusal = purchaseRefusal({ ...purchase, boqOrgIds });
  if (refusal === 'buyer_org_required') {
    throw new AppError(
      'BUYER_ORG_REQUIRED',
      422,
      'This cart carries a business’s BOQ or site: buy it for that business.',
      { orgIds: boqOrgIds },
    );
  }
  if (refusal === 'place_not_allowed') {
    throw new AppError(
      'PLACE_NOT_ALLOWED',
      403,
      'Your role prepares this business’s purchases; hand this one to a member who places them.',
      { reason: 'org_purchases_place', orgId: purchase.buyerOrgId },
    );
  }
}
