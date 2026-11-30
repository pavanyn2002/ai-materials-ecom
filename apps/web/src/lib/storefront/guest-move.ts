// The guest board's and the guest cart's moves into the account (docs/design/storefront.md SF7,
// SF11): at sign-in, and from the account's pages when sign-in could not. Server actions only, as
// they change cookies. The style quiz's move, which every product has, is `style-move.ts`.
import 'server-only';
import { cookies } from 'next/headers';
import type { Locale } from '../../i18n/catalogue';
import { coreApi } from '../account/session';
import { BOARD_COOKIE, decodeGuestBoard, moveGuest, type MoveResult } from './boards';
import { CART_COOKIE, decodeGuestCart, moveGuestCart, type CartMove } from './cart';
import { visitorPlace } from '../site-data';

/** The guest board moved in, named in the visitor's language. */
export async function moveGuestBoardInto(token: string, locale: Locale): Promise<MoveResult> {
  const jar = await cookies();
  const board = decodeGuestBoard(jar.get(BOARD_COOKIE)?.value);
  const result = await moveGuest(
    board,
    async (body) => (await coreApi(token).POST('/v1/me/boards', { body })).response,
    locale,
  );
  if (result !== 'kept' && jar.has(BOARD_COOKIE)) jar.delete({ name: BOARD_COOKIE, path: '/' });
  return result;
}

/** SF11: the guest cart merged once, keyed by its reference; the default offers for the place. */
export async function moveGuestCartInto(token: string): Promise<CartMove> {
  const jar = await cookies();
  const cart = decodeGuestCart(jar.get(CART_COOKIE)?.value);
  if (!cart || cart.lines.length === 0) {
    if (jar.has(CART_COOKIE)) jar.delete({ name: CART_COOKIE, path: '/' });
    return { result: 'none', skipped: 0 };
  }
  // Only a line that names no offer needs the place, and reading it asks the CMS for its cities.
  const place = cart.lines.some((l) => l.offerId === null) ? (await visitorPlace()).place : null;
  const moved = await moveGuestCart(
    cart,
    async (body, key) => {
      const { data, response } = await coreApi(token).POST('/v1/cart/merge', {
        headers: { 'idempotency-key': key },
        body,
      });
      return { status: response.status, skipped: data?.skipped.length ?? 0 };
    },
    place,
  );
  if (moved.result !== 'kept' && jar.has(CART_COOKIE)) jar.delete({ name: CART_COOKIE, path: '/' });
  return moved;
}
