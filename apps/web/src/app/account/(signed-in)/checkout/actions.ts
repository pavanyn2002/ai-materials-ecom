'use server';
// The shop's checkout (docs/design/storefront.md slice F; marketplace-orders.md §4): choose or add
// the delivery address, then place the order, which prices the cart again on the server, holds the
// stock and opens one payment for every seller, paid on the aggregator's page (W3: one attempt,
// one order, however often the button is pressed). Each step comes back with a code (W5). The
// order may carry the buyer's client and project (trade-extras.md E1) and be collected from the
// sellers' stores the page priced it for (E4). A cart bought for a business may be delivered to one
// of its sites instead of the customer's own address (purchasing.md P6): the session is made the
// business's first, as its role there must place the business's purchases (P5).
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { checkoutPath, expectedPay } from '../../../../lib/account/checkout';
import { checkoutWhere, whereBody } from '../../../../lib/account/checkout-site';
import { chosenAddressId, parseShopAddress } from '../../../../lib/account/forms';
import { errorCode } from '../../../../lib/account/messages';
import { checkoutContact } from '../../../../lib/account/orders';
import { coreApi, identity, requireCustomer } from '../../../../lib/account/session';
import { labelsOf, pickupIds } from '../../../../lib/account/trade-extras';
import { sharedTripFrom } from '../../../../lib/account/shared-transport';
import { transportPicks } from '../../../../lib/account/transport';
import { parseNoCostChoice } from '../../../../lib/storefront/emi';
import { TRADE_CREDIT_CHOICE } from '../../../../lib/account/trade-credit';
import { isTransferChoice, transferPath } from '../../../../lib/account/checkout-transfer';
import { isDepositChoice } from '../../../../lib/account/deposit';
import { isSupplierCreditChoice, OVER_LIMIT_ID } from '../../../../lib/account/supplier-credit';
import { boqOrgsOf } from '../boqs/org';

const CHECKOUT = '/account/checkout';
const here = (params: Record<string, string> = {}) => {
  const query = new URLSearchParams(params).toString();
  return query ? `${CHECKOUT}?${query}` : CHECKOUT;
};

/** Step 1: a saved address, or a new one saved to the account first. */
export async function chooseCheckoutSite(form: FormData) {
  const customer = await requireCustomer(CHECKOUT);
  // A new address typed below wins over the saved one we pre-selected, so nothing typed is lost.
  const typed = String(form.get('line1') ?? '').trim() !== '';
  let addressId = typed ? null : chosenAddressId(form);
  if (!addressId) {
    const address = parseShopAddress(form);
    if (!address.ok) redirect(here({ step: 'new', error: address.error }));
    const saved = await identity(customer.token).POST('/v1/me/addresses', { body: address.value });
    if (!saved.data) redirect(here({ step: 'new', error: errorCode(saved.error) }));
    addressId = saved.data.id;
  }
  redirect(here({ address: addressId }));
}

/** Step 2: place the order and pay for every seller's part at once (T4). */
export async function placeOrder(form: FormData) {
  // P6: one of the customer's addresses, or a site of the business the cart is bought for.
  const where = checkoutWhere(form);
  if (!where) redirect(CHECKOUT);
  const pickup = pickupIds(form.getAll('pickup'));
  // shared-transport.md S3: the shared trip's freight the page showed, if it was chosen.
  const sharedTrip = sharedTripFrom(form.get('sharedTrip'));
  // buyer-transport.md T11 (TD-30): each part's way and the total the page showed for it.
  const picks = transportPicks(form.getAll('transportPick'));
  const at = {
    ...where,
    ...(pickup.length > 0 ? { pickup: pickup.join(',') } : {}),
    ...(sharedTrip ? { shared: '1' } : {}),
    ...(picks.length > 0
      ? {
          transport: picks
            .map((p) =>
              [p.sellerOrgId, p.locationId ?? 'city', p.mode, p.vehicleClass]
                .filter(Boolean)
                .join('~'),
            )
            .join(','),
        }
      : {}),
  };
  const back = (error: string): never => redirect(here({ ...at, error }));
  const customer = await requireCustomer(here(at));
  if ('site' in where) {
    // P5: core-api places a site's purchase for the session's active organisation only.
    const { acting } = await boqOrgsOf(customer.token, String(form.get('org') ?? ''));
    if (!acting) return back('PLACE_NOT_ALLOWED');
  }
  const attempt = z.uuid().safeParse(form.get('attempt'));
  if (!attempt.success) back('form');
  const contact = checkoutContact(form);
  if (!contact.ok) return back(contact.error);
  const { name, phone, floor, note } = contact.value;
  const labels = labelsOf(form);
  if (!labels.ok) return back(labels.error);
  // What the page showed: core-api refuses with PRICE_CHANGED if a promotion ended or ran out
  // since, keeping nothing, and the page is shown again priced anew for the customer to confirm.
  // financing.md §4: a no-cost EMI plan carries its own price, the one its option showed.
  // trade-credit.md TC3: the business's lender pays it instead (one choice among the ways to pay).
  const credit = form.get('emi') === TRADE_CREDIT_CHOICE;
  // material-bank-transfer.md T1 (TD-13): the buyer sends it into the order's own account.
  const transfer = isTransferChoice(form);
  // partial-payments.md D1 (TD-16): a deposit now at the default percentage, each balance later.
  const deposit = isDepositChoice(form);
  // supplier-credit.md D4 (TD-17): the cart's one supplier's own credit, with its approval of an
  // order above the limit (D7) when the page offered one.
  const onCredit = isSupplierCreditChoice(form);
  const approval = String(form.get('overLimitId') ?? '');
  const overLimitId = onCredit && OVER_LIMIT_ID.test(approval) ? approval : null;
  const noCost =
    credit || transfer || deposit || onCredit ? null : parseNoCostChoice(form.get('emi'));
  const expected = noCost?.expectedPayPaise ?? expectedPay(form.get('expectedPay'));
  const { data, error } = await coreApi(customer.token).POST('/v1/checkouts', {
    headers: { 'idempotency-key': attempt.data! },
    body: {
      ...whereBody(where),
      contact: { name, phone },
      ...(floor ? { floor } : {}),
      ...(note ? { note } : {}),
      ...(expected ? { expectedPayPaise: expected } : {}),
      ...labels.value,
      ...(pickup.length > 0 ? { pickupLocationIds: pickup } : {}),
      ...(sharedTrip ? { sharedTrip: { tripFreightPaise: sharedTrip } } : {}),
      ...(picks.length > 0 ? { transport: picks } : {}),
      ...(noCost ? { emiPlan: noCost.emiPlan } : {}),
      ...(credit ? { payWith: 'trade_credit' as const } : {}),
      ...(transfer ? { payWith: 'bank_transfer' as const } : {}),
      ...(deposit ? { deposit: {} } : {}),
      ...(onCredit ? { payWith: 'supplier_credit' as const } : {}),
      ...(overLimitId ? { overLimitId } : {}),
    },
  });
  if (!data) {
    const code = errorCode(error);
    if (code === 'CART_EMPTY') redirect('/cart?cart=failed');
    // E4: a store no longer offered is not chosen again: the page is priced for delivery to choose.
    if (code === 'PICKUP_NOT_OFFERED') redirect(here({ ...where, error: code }));
    back(code === 'FINANCING_INSUFFICIENT' ? 'TRADE_CREDIT_SHORT' : code);
  }
  const orderPath = `/account/orders/${data!.checkout.id}`;
  // The lender pays its account (TC4): the customer goes to the order, not a payment page.
  if (data!.checkout.payWith === 'trade_credit') redirect(`${orderPath}?notice=lender_paying`);
  // The account to send it to, verified by core-api when the page opens (T5).
  if (data!.checkout.payWith === 'bank_transfer') redirect(transferPath(data!.checkout.id));
  // D4, SC1: nothing to pay here; the business pays the supplier directly by the due day.
  if (data!.checkout.payWith === 'supplier_credit') {
    redirect(`${orderPath}?notice=supplier_credit_placed`);
  }
  const target = checkoutPath(data!.payment, orderPath);
  redirect(target ?? `${orderPath}?error=payment_unavailable`);
}
