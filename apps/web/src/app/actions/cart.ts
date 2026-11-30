'use server';
// The cart's forms (docs/design/storefront.md slice F, SF11; marketplace-orders.md §4): adding from
// the product page's buy box, changing a quantity, removing a line and swapping it for an in-stock
// alternative (alternatives.md A4), in the account's cart when signed in (core-api prices it) and
// in this device's cookie otherwise; the account cart's coupon
// (promotions.md §6); and the guest cart's move when sign-in could not make it. Each returns with
// a code (W5).
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getLocale } from '../../i18n/server';
import { errorCode } from '../../lib/account/messages';
import { signInPath } from '../../lib/account/paths';
import { coreApi, requireCustomer, sessionToken } from '../../lib/account/session';
import { VARIANT_ID } from '../../lib/storefront/buy-box';
import {
  CART_COOKIE,
  CART_DAYS,
  cartQuantity,
  decodeGuestCart,
  encodeGuestCart,
  OFFER_ID,
  removeGuestLine,
  setGuestLine,
  type GuestCart,
} from '../../lib/storefront/cart';
import { isSlug } from '../../lib/storefront/catalogue';
import { visitorPlace } from '../../lib/site-data';
import { moveGuestCartInto } from '../../lib/storefront/guest-move';
import { shopReturnPath, withQuery } from '../../lib/storefront/paths';
import { couponCode, couponNotice, couponState } from '../../lib/storefront/promotions';
import { report } from '../../lib/storefront/report';
import { isInstallationNotice } from '../../lib/storefront/installation';
import { cartSignal } from '../../lib/storefront/signals';

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: CART_DAYS * 86_400,
};

interface Wanted {
  slug: string;
  variantId: string;
  offerId: string | null;
  quantity: number;
}

function wantedFrom(form: FormData): Wanted | 'quantity' | null {
  const slug = String(form.get('productSlug') ?? '');
  const variantId = String(form.get('variantId') ?? '');
  const offerId = String(form.get('offerId') ?? '');
  if (!isSlug(slug) || !VARIANT_ID.test(variantId) || (offerId && !OFFER_ID.test(offerId))) {
    return null;
  }
  const quantity = cartQuantity(form.get('quantity'));
  if (quantity === null) return 'quantity';
  return { slug, variantId, offerId: offerId || null, quantity };
}

async function guestCart(): Promise<GuestCart> {
  return (
    decodeGuestCart((await cookies()).get(CART_COOKIE)?.value) ?? { ref: randomUUID(), lines: [] }
  );
}

async function saveGuest(cart: GuestCart) {
  (await cookies()).set(CART_COOKIE, encodeGuestCart(cart), cookieOptions);
}

/** Sets the line in this device's cart; the code to show. */
async function setForGuest(wanted: Wanted): Promise<string> {
  const next = setGuestLine(await guestCart(), wanted, randomUUID());
  if (!next.ok) return 'guest_full';
  await saveGuest(next.cart);
  return 'added_guest';
}

/** Sets the line in the account's cart: the code to show, or null once the session has gone. */
async function setForCustomer(token: string, wanted: Wanted): Promise<string | null> {
  const { place } = await visitorPlace();
  const { response, error } = await coreApi(token).PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId: wanted.variantId } },
    body: {
      quantity: wanted.quantity,
      ...(wanted.offerId ? { offerId: wanted.offerId } : {}),
      city: place.city,
      ...(place.pincode ? { pincode: place.pincode } : {}),
    },
  });
  if (response.status === 401) return null;
  if (response.ok) return 'added';
  const code = errorCode(error);
  return code === 'GENERIC' ? 'failed' : code;
}

/** From the buy box: the quantity of this offer (the winner unless another was chosen). */
export async function addToCart(form: FormData) {
  const back = shopReturnPath(form.get('returnTo'));
  const wanted = wantedFrom(form);
  if (wanted === null) redirect(withQuery(back, 'cart', 'failed', 'buy'));
  if (wanted === 'quantity') redirect(withQuery(back, 'cart', 'quantity', 'buy'));
  const token = await sessionToken();
  const code = (token ? await setForCustomer(token, wanted) : null) ?? (await setForGuest(wanted));
  // Sellers' counts (A3): an add naming the buy box's offer.
  if ((code === 'added' || code === 'added_guest') && wanted.offerId) {
    const { variantId, offerId, quantity } = wanted;
    await report(cartSignal({ variantId, offerId, quantity }));
  }
  redirect(withQuery(back, 'cart', code, 'buy'));
}

/**
 * "Order a sample" on the product page (samples.md S2): the seller's sample into the account's
 * sample box. Samples are bought signed in, so a guest signs in first and comes back to the page.
 * At most five: core-api refuses a sixth (`SAMPLE_LIMIT`), as the page's button already does.
 */
export async function addCartSample(form: FormData) {
  const back = shopReturnPath(form.get('returnTo'));
  const variantId = String(form.get('variantId') ?? '');
  const offerId = String(form.get('offerId') ?? '');
  if (!VARIANT_ID.test(variantId) || !OFFER_ID.test(offerId)) {
    redirect(withQuery(back, 'sample', 'sample_failed', 'sample'));
  }
  const token = await sessionToken();
  if (!token) redirect(signInPath(back));
  const { response, error } = await coreApi(token).PUT('/v1/cart/samples/{variantId}', {
    params: { path: { variantId } },
    body: { offerId },
  });
  if (response.status === 401) redirect(signInPath(back));
  const code = response.ok ? 'sample_added' : errorCode(error);
  redirect(withQuery(back, 'sample', code === 'GENERIC' ? 'sample_failed' : code, 'sample'));
}

/** On the cart page: a sample out of the box. */
export async function removeCartSample(form: FormData) {
  const variantId = String(form.get('variantId') ?? '');
  if (!VARIANT_ID.test(variantId)) redirect('/cart?cart=sample_failed');
  const token = await sessionToken();
  if (!token) redirect(signInPath('/cart'));
  const { response } = await coreApi(token).DELETE('/v1/cart/samples/{variantId}', {
    params: { path: { variantId } },
  });
  redirect(`/cart?cart=${response.ok ? 'sample_removed' : 'sample_failed'}`);
}

/** On the cart page: a line's new quantity. */
export async function setCartLine(form: FormData) {
  const wanted = wantedFrom(form);
  if (wanted === null) redirect('/cart?cart=failed');
  if (wanted === 'quantity') redirect('/cart?cart=quantity');
  const token = await sessionToken();
  const code = (token ? await setForCustomer(token, wanted) : null) ?? (await setForGuest(wanted));
  const shown = code === 'added' || code === 'added_guest' ? 'changed' : code;
  redirect(`/cart?cart=${encodeURIComponent(shown)}`);
}

export async function removeCartLine(form: FormData) {
  const variantId = String(form.get('variantId') ?? '');
  if (!VARIANT_ID.test(variantId)) redirect('/cart?cart=failed');
  const token = await sessionToken();
  if (token) {
    const { response } = await coreApi(token).DELETE('/v1/cart/lines/{variantId}', {
      params: { path: { variantId } },
    });
    if (response.ok) redirect('/cart?cart=removed');
    if (response.status !== 401) redirect('/cart?cart=failed');
  }
  await saveGuest(removeGuestLine(await guestCart(), variantId, randomUUID()));
  redirect('/cart?cart=removed');
}

/**
 * A line swapped for an in-stock alternative at the same quantity, with the alternative's offer
 * (alternatives.md §3, A4). In the account's cart the alternative is added first and the line
 * removed once it is in, so a refused add leaves the cart as it was; this device's cart changes in
 * one write. Back to the cart, which prices it again.
 */
export async function swapCartLine(form: FormData) {
  const from = String(form.get('fromVariantId') ?? '');
  const wanted = wantedFrom(form);
  if (!VARIANT_ID.test(from) || wanted === null || wanted === 'quantity') {
    redirect('/cart?cart=failed');
  }
  if (wanted.variantId === from) redirect('/cart?cart=failed');
  const token = await sessionToken();
  const code = token ? await setForCustomer(token, wanted) : null;
  if (token && code === 'added') {
    const { response } = await coreApi(token).DELETE('/v1/cart/lines/{variantId}', {
      params: { path: { variantId: from } },
    });
    redirect(`/cart?cart=${response.ok ? 'swapped' : 'failed'}`);
  }
  if (code !== null) redirect(`/cart?cart=${encodeURIComponent(code)}`);
  const next = setGuestLine(
    removeGuestLine(await guestCart(), from, randomUUID()),
    wanted,
    randomUUID(),
  );
  if (!next.ok) redirect('/cart?cart=guest_full');
  await saveGuest(next.cart);
  redirect('/cart?cart=swapped');
}

const ORG_ID = /^org_[0-9A-HJKMNP-TV-Z]{26}$/;

/** Trade accounts (trade-accounts.md T1): buy for one of the customer's businesses, or oneself. */
export async function chooseCartBuyer(form: FormData) {
  const customer = await requireCustomer('/cart');
  const chosen = String(form.get('buyer') ?? '');
  if (chosen !== 'self' && !ORG_ID.test(chosen)) redirect('/cart?cart=failed');
  const orgId = chosen === 'self' ? null : chosen;
  const { response, error } = await coreApi(customer.token).PUT('/v1/cart/buyer', {
    body: { orgId },
  });
  if (!response.ok) {
    const code = errorCode(error);
    redirect(`/cart?cart=${encodeURIComponent(code === 'GENERIC' ? 'failed' : code)}`);
  }
  redirect(`/cart?cart=${orgId ? 'buyer_business' : 'buyer_self'}`);
}

/**
 * The cart's coupon (promotions.md §4, §6): core-api keeps it on the cart and says whether it
 * applies and why not. A coupon is the account's, so a guest is asked to sign in first.
 */
export async function applyCartCoupon(form: FormData) {
  const code = couponCode(form.get('code'));
  if (code === null) redirect('/cart?cart=coupon_format');
  const token = await sessionToken();
  if (!token) redirect('/cart?cart=coupon_sign_in');
  const { data, response } = await coreApi(token).PUT('/v1/cart/coupon', { body: { code } });
  if (response.status === 401) redirect('/cart?cart=coupon_sign_in');
  if (response.status === 400) redirect('/cart?cart=coupon_format');
  if (!data) redirect('/cart?cart=coupon_failed');
  redirect(`/cart?cart=${couponNotice(couponState(data, await getLocale()))}`);
}

export async function removeCartCoupon() {
  const token = await sessionToken();
  if (!token) redirect('/cart?cart=coupon_sign_in');
  const { response } = await coreApi(token).DELETE('/v1/cart/coupon');
  if (response.status === 401) redirect('/cart?cart=coupon_sign_in');
  redirect(`/cart?cart=${response.ok ? 'coupon_removed' : 'failed'}`);
}

/** SF11: moves this device's cart in when sign-in could not (core-api was down then). */
export async function moveGuestCart() {
  const customer = await requireCustomer('/account/checkout');
  const moved = await moveGuestCartInto(customer.token);
  const code = moved.result === 'kept' ? 'failed' : moved.skipped > 0 ? 'moved_some' : 'moved';
  redirect(`/cart?cart=${code}`);
}

/** On the cart page: installation added to a goods line, or taken off (installation.md §4). */
async function installation(form: FormData, add: boolean) {
  const variantId = String(form.get('variantId') ?? '');
  if (!VARIANT_ID.test(variantId)) redirect('/cart?cart=installation_failed');
  const token = await sessionToken();
  if (!token) redirect(signInPath('/cart'));
  const path = { params: { path: { variantId } } };
  const { response, error } = add
    ? await coreApi(token).PUT('/v1/cart/installations/{variantId}', path)
    : await coreApi(token).DELETE('/v1/cart/installations/{variantId}', path);
  if (response.status === 401) redirect(signInPath('/cart'));
  const code = response.ok
    ? add
      ? 'installation_added'
      : 'installation_removed'
    : errorCode(error);
  const known = isInstallationNotice(code);
  redirect(`/cart?cart=${known ? code : 'installation_failed'}`);
}

export async function addCartInstallation(form: FormData) {
  await installation(form, true);
}

export async function removeCartInstallation(form: FormData) {
  await installation(form, false);
}
