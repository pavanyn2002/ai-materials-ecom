// The cart's one supplier's own credit at checkout (docs/design/supplier-credit.md D4, D7; TD-17):
// core-api's answer for the cart, read as the business it is bought for, and the account's
// approvals only when the order is over what is available. Server only.
import 'server-only';
import type { Locale } from '../../../../i18n/catalogue';
import { translator } from '../../../../i18n/catalogue';
import { tradeSupplierCredit } from '../../../../i18n/messages/trade-supplier-credit';
import { coreApi } from '../../../../lib/account/session';
import {
  creditOffer,
  needsApprovals,
  supplierNameOf,
  type CreditOffer,
} from '../../../../lib/account/supplier-credit';
import type { CartView } from '../../../../lib/storefront/cart-view';

/**
 * supplier-credit.md D4, D7 (TD-17): what the checkout offers of the cart's one supplier's credit,
 * read as the business; its approvals are read only when the order is over what is available.
 */
export async function supplierCreditOf(
  token: string,
  cart: CartView,
  orgId: string,
  locale: Locale,
): Promise<{ offer: CreditOffer; supplier: string } | null> {
  const api = coreApi(token);
  const read = await api
    .GET('/v1/cart/supplier-credit')
    .then((res) => res.data ?? null)
    .catch(() => null);
  const pay = cart.payPaise ?? cart.totals?.totalPaise;
  const approvals =
    read?.accountId && needsApprovals(read, pay)
      ? ((
          await api
            .GET('/v1/orgs/{orgId}/supplier-credit/{accountId}', {
              params: { path: { orgId, accountId: read.accountId } },
            })
            .catch(() => null)
        )?.data?.overLimits ?? [])
      : [];
  const offer = creditOffer(read, pay, approvals, new Date());
  if (offer.kind === 'none') return null;
  const named = 'supplierOrgId' in offer ? supplierNameOf(cart.lines, offer.supplierOrgId) : null;
  return { offer, supplier: named ?? translator(locale, tradeSupplierCredit)('theSupplier') };
}
