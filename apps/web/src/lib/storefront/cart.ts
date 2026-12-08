// The guest's cart in `web` (docs/design/storefront.md §2, SF11; marketplace-orders.md Q3): lines
// in one cookie until the visitor signs in, then merged into the account's cart once, its
// reference the merge's Idempotency-Key. Pure, so the cookie and the merge are unit-tested.
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libShopCartNotices } from '../../i18n/messages/lib-shop-cart-notices';
import { MAX_QUANTITY, VARIANT_ID } from './buy-box';
import { SLUG } from './values';

export const CART_COOKIE = 'web_cart';
export const CART_DAYS = 30;
/** A cookie stays under 4 KB with 20 lines of slug, variant, offer and quantity (§9 Q11). */
export const MAX_GUEST_LINES = 20;
const MAX_ENCODED = 3_800;
export const OFFER_ID = /^cpi_[0-9A-HJKMNP-TV-Z]{26}$/;
const REF = /^[A-Za-z0-9-]{8,64}$/;

export interface GuestLine {
  /** The product's page, for the link and its picture. */
  slug: string;
  variantId: string;
  /** The seller's offer chosen; null takes the buy box's winner at the merge. */
  offerId: string | null;
  quantity: number;
}

export interface GuestCart {
  /** SF11: minted again on every change, so one reference always names one set of lines. */
  ref: string;
  lines: GuestLine[];
}

const Stored = z.object({
  v: z.literal(1),
  r: z.string().regex(REF),
  l: z
    .array(
      z.tuple([
        z.string().max(120).regex(SLUG),
        z.string().regex(VARIANT_ID),
        z.string().regex(OFFER_ID).nullable(),
        z.number().int().min(1).max(MAX_QUANTITY),
      ]),
    )
    .max(MAX_GUEST_LINES),
});

export const encodeGuestCart = (cart: GuestCart) =>
  Buffer.from(
    JSON.stringify({
      v: 1,
      r: cart.ref,
      l: cart.lines.map((l) => [l.slug, l.variantId, l.offerId, l.quantity]),
    }),
  ).toString('base64url');

/** The guest cart in the cookie, or null when there is none or it is not ours. */
export function decodeGuestCart(value: string | undefined): GuestCart | null {
  if (!value || value.length > MAX_ENCODED) return null;
  try {
    const parsed = Stored.safeParse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
    if (!parsed.success) return null;
    return {
      ref: parsed.data.r,
      lines: parsed.data.l.map(([slug, variantId, offerId, quantity]) => ({
        slug,
        variantId,
        offerId,
        quantity,
      })),
    };
  } catch {
    return null;
  }
}

export type GuestChange = { ok: true; cart: GuestCart } | { ok: false; reason: 'full' };

/**
 * Sets a line's quantity (adding it, or replacing what it had: a second click changes nothing),
 * under a new reference. The 21st line, or one that would not fit the cookie, is refused.
 */
export function setGuestLine(cart: GuestCart, line: GuestLine, ref: string): GuestChange {
  const others = cart.lines.filter((l) => l.variantId !== line.variantId);
  const exists = others.length < cart.lines.length;
  if (!exists && cart.lines.length >= MAX_GUEST_LINES) return { ok: false, reason: 'full' };
  const lines = exists
    ? cart.lines.map((l) => (l.variantId === line.variantId ? line : l))
    : [...cart.lines, line];
  const next = { ref, lines };
  return encodeGuestCart(next).length > MAX_ENCODED
    ? { ok: false, reason: 'full' }
    : { ok: true, cart: next };
}

export const removeGuestLine = (cart: GuestCart, variantId: string, ref: string): GuestCart => ({
  ref,
  lines: cart.lines.filter((l) => l.variantId !== variantId),
});

/**
 * What core-api's merge takes (`POST /v1/cart/merge`). The place goes only when a line names no
 * offer (the buy box picks one there): the key's request then stays the same however the visitor's
 * place changes before a retry, so the retry replays rather than being refused as another request.
 */
export const mergeBody = (
  cart: GuestCart,
  place: { city: string; pincode: string | null } | null,
) => ({
  lines: cart.lines.map((l) => ({
    variantId: l.variantId,
    quantity: l.quantity,
    ...(l.offerId ? { offerId: l.offerId } : {}),
  })),
  ...(place && cart.lines.some((l) => l.offerId === null)
    ? { city: place.city, ...(place.pincode ? { pincode: place.pincode } : {}) }
    : {}),
});

export type CartMove = { result: 'none' | 'moved' | 'kept'; skipped: number };

/**
 * SF11: merges the guest cart into the account through `merge`, keyed by the cart's reference.
 * `moved` and `none` mean the cookie can go: merged (200), or a cart core-api can never take (400,
 * every line left out). Anything else (the session gone, the key in use, core-api down) is `kept`
 * for the next try, which replays under the same key and never adds twice.
 */
export async function moveGuestCart(
  cart: GuestCart | null,
  merge: (
    body: ReturnType<typeof mergeBody>,
    key: string,
  ) => Promise<{ status: number; skipped: number }>,
  place: { city: string; pincode: string | null } | null,
): Promise<CartMove> {
  if (!cart || cart.lines.length === 0) return { result: 'none', skipped: 0 };
  try {
    const { status, skipped } = await merge(mergeBody(cart, place), cart.ref);
    if (status === 200) return { result: 'moved', skipped };
    if (status === 400) return { result: 'moved', skipped: cart.lines.length };
    return { result: 'kept', skipped: 0 };
  } catch {
    return { result: 'kept', skipped: 0 };
  }
}

/** A quantity from a form: a whole number from 1 to the most a line takes, or null. */
export function cartQuantity(value: unknown): number | null {
  const text = String(value ?? '').trim();
  if (!/^\d{1,6}$/.test(text)) return null;
  const n = Number(text);
  return n >= 1 && n <= MAX_QUANTITY ? n : null;
}

/**
 * The words for a notice code (W5: codes, never text) the cart and product pages say after a cart
 * action, or nothing for one we did not write. Shared carts (shared-carts.md H3), client boards
 * (client-boards.md C5), BOQs (boq.md B5), scheduled reorders (trade-extras.md E3), trade buyers
 * (trade-accounts.md §4), a dealer's upstream order (supply-chain.md S9) and coupons
 * (promotions.md §4, §6) have their own codes.
 */
export const cartNotice = (code: string | undefined, locale: Locale) =>
  hasKey(libShopCartNotices, code)
    ? translator(locale, libShopCartNotices)(code, { max: MAX_GUEST_LINES })
    : null;

/**
 * core-api's refusal of a cart line as the code the page says: its own words where we wrote
 * some, else "failed". A code with no words (a server error, an item gone) would show nothing,
 * and the press would seem to do nothing.
 */
export const cartRefusalCode = (code: string): string =>
  code !== 'added' && code !== 'added_guest' && hasKey(libShopCartNotices, code) ? code : 'failed';
