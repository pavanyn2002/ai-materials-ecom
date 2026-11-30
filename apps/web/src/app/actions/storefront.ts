'use server';
// The shop's forms (docs/design/storefront.md §4): where to deliver (the buy box's place), saving
// to a board (the account's when signed in, else this device's guest board) and taking a thing off
// the guest board. Each returns to the page it came from with a code (W5).
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { discoverBoards } from '../../i18n/messages/discover-boards';
import { getLocale, getT } from '../../i18n/server';
import { coreApi, requireCustomer, sessionToken } from '../../lib/account/session';
import { servedCities } from '../../lib/estimator-data';
import {
  addGuestItem,
  BOARD_COOKIE,
  BOARD_DAYS,
  BOARD_ID,
  boardName,
  decodeGuestBoard,
  encodeGuestBoard,
  removeGuestItem,
  type GuestBoard,
} from '../../lib/storefront/boards';
import { saved } from '../../lib/storefront/analytics';
import { isSlug } from '../../lib/storefront/catalogue';
import { moveGuestBoardInto } from '../../lib/storefront/guest-move';
import { shopReturnPath, withQuery } from '../../lib/storefront/paths';
import { encodePlace, PLACE_COOKIE, PLACE_DAYS, placeFrom } from '../../lib/storefront/place';
import { track } from '../../lib/storefront/track';

const SKU = /^[A-Z0-9][A-Z0-9-]{2,39}$/;
const cookieOptions = (days: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: days * 86_400,
});

/** Where to deliver: a served city and, optionally, a PIN code (§9 Q9). */
export async function setPlace(form: FormData) {
  const back = shopReturnPath(form.get('returnTo'));
  const chosen = placeFrom(
    { city: form.get('city'), pincode: form.get('pincode') },
    await servedCities(),
  );
  if (!chosen.ok) redirect(withQuery(back, 'place', chosen.error, 'buy'));
  (await cookies()).set(PLACE_COOKIE, encodePlace(chosen.place), cookieOptions(PLACE_DAYS));
  redirect(`${back.split('#')[0]}#buy`);
}

const wantedFrom = (form: FormData) => {
  const slug = String(form.get('productSlug') ?? '');
  const sku = String(form.get('sku') ?? '');
  return isSlug(slug) && (sku === '' || SKU.test(sku)) ? { slug, sku: sku || null } : null;
};

async function saveForGuest(item: { slug: string; sku: string | null }): Promise<string> {
  const jar = await cookies();
  const board: GuestBoard = decodeGuestBoard(jar.get(BOARD_COOKIE)?.value) ?? {
    ref: randomUUID(),
    items: [],
  };
  const next = addGuestItem(board, item);
  if (!next.ok) return 'guest_full';
  if (!next.added) return 'already';
  jar.set(BOARD_COOKIE, encodeGuestBoard(next.board), cookieOptions(BOARD_DAYS));
  return 'saved_guest';
}

/** The account's answer as a notice code, or null when the session is gone (save as a guest). */
async function saveForCustomer(
  token: string,
  item: { slug: string; sku: string | null },
  boardId: string,
  name: string | null,
): Promise<string | null> {
  const body = { productSlug: item.slug, ...(item.sku ? { sku: item.sku } : {}) };
  const api = coreApi(token);
  const t = await getT(discoverBoards);
  const { response, error } = BOARD_ID.test(boardId)
    ? await api.POST('/v1/me/boards/{boardId}/items', { params: { path: { boardId } }, body })
    : await api.POST('/v1/me/boards', {
        body: { name: name ?? t('defaultBoardName'), items: [body] },
      });
  if (response.status === 401) return null;
  if (response.status === 201) return 'saved';
  if (response.status === 200) return BOARD_ID.test(boardId) ? 'already' : 'saved';
  return error?.error.code ?? 'failed';
}

/** Saves the product (or this variant) to a board, then returns to the page (§4). */
export async function saveToBoard(form: FormData) {
  const back = shopReturnPath(form.get('returnTo'));
  const item = wantedFrom(form);
  if (!item) redirect(withQuery(back, 'board', 'failed', 'save'));
  const token = await sessionToken();
  const boardId = String(form.get('boardId') ?? '');
  const named = form.get('name') ? boardName(form.get('name')) : null;
  if (token && boardId === 'new' && form.get('name') && !named) {
    redirect(withQuery(back, 'board', 'board_name', 'save'));
  }
  const code =
    (token ? await saveForCustomer(token, item, boardId, named) : null) ??
    (await saveForGuest(item));
  const productId = String(form.get('productId') ?? '');
  if (code === 'saved' && /^prd_[0-9A-HJKMNP-TV-Z]{26}$/.test(productId)) {
    await track(saved({ productId, guest: false }));
  }
  redirect(withQuery(back, 'board', code, 'save'));
}

/** Takes a thing off this device's guest board. */
export async function removeFromGuestBoard(form: FormData) {
  const item = wantedFrom(form);
  const jar = await cookies();
  const board = decodeGuestBoard(jar.get(BOARD_COOKIE)?.value);
  if (item && board) {
    jar.set(
      BOARD_COOKIE,
      encodeGuestBoard(removeGuestItem(board, item)),
      cookieOptions(BOARD_DAYS),
    );
  }
  redirect('/boards?board=removed');
}

/** SF7: moves the guest board in when sign-in could not (core-api was down then). */
export async function moveGuestBoard() {
  const customer = await requireCustomer('/account/boards');
  const result = await moveGuestBoardInto(customer.token, await getLocale());
  redirect(`/account/boards?board=${result === 'kept' ? 'failed' : 'moved'}`);
}
