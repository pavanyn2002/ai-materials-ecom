'use server';
// The customer's moodboards (docs/design/storefront.md §4): make, rename and delete a board, and
// take a thing off one; for a client (client-boards.md §4), each thing's quantity and spec, the
// prices, a copy, stopping the link and putting the approved things in the cart. core-api checks
// every board is the customer's own (SF6, C1); a refusal comes back as a code (W5).
import { redirect } from 'next/navigation';
import { errorCode } from '../../../../lib/account/messages';
import { coreApi, requireCustomer } from '../../../../lib/account/session';
import { BOARD_ID, boardName, ITEM_ID } from '../../../../lib/storefront/boards';
import {
  boardQuantityOf,
  convertedCartPath,
  marginBpsOf,
  MAX_SPEC,
  showPricesOf,
  wordsOf,
} from '../../../../lib/storefront/client-boards';
import { hasKey } from '../../../../i18n/catalogue';
import { libShopBoardNotices } from '../../../../i18n/messages/lib-shop-board-notices';
import { libShopClientBoardNotices } from '../../../../i18n/messages/lib-shop-client-board-notices';

const LIST = '/account/boards';
const boardPage = (id: string) => `${LIST}/${id}`;
/** A refusal's code when the board page has words for it, else `failed`. */
const noticeCode = (error: unknown) => {
  const code = errorCode(error);
  return hasKey(libShopBoardNotices, code) || hasKey(libShopClientBoardNotices, code)
    ? code
    : 'failed';
};

const boardIdOf = (form: FormData) => {
  const id = String(form.get('boardId') ?? '');
  return BOARD_ID.test(id) ? id : null;
};

/** An empty board, or one from a platform room template (C6): what is off sale is left out. */
export async function createBoard(form: FormData) {
  const customer = await requireCustomer(LIST);
  const name = boardName(form.get('name'));
  if (!name) redirect(`${LIST}?board=board_name`);
  const templateKey = String(form.get('templateKey') ?? '');
  const { data, error } = await coreApi(customer.token).POST('/v1/me/boards', {
    body: /^[A-Za-z0-9_-]{1,100}$/.test(templateKey) ? { name, templateKey } : { name, items: [] },
  });
  if (!data) redirect(`${LIST}?board=${error?.error.code ?? 'failed'}`);
  redirect(
    `${boardPage(data.board.id)}?board=${data.skipped.length > 0 ? 'created_some' : 'created'}`,
  );
}

/** A thing's quantity and spec for the client (client-boards.md §2); empty clears either. */
export async function saveBoardItem(form: FormData) {
  const id = boardIdOf(form);
  const itemId = String(form.get('itemId') ?? '');
  const customer = await requireCustomer(id ? boardPage(id) : LIST);
  if (!id || !ITEM_ID.test(itemId)) redirect(LIST);
  const quantity = boardQuantityOf(form.get('quantity'));
  if (!quantity.ok) redirect(`${boardPage(id)}?board=quantity`);
  const spec = wordsOf(form.get('spec'), MAX_SPEC);
  if (!spec.ok) redirect(`${boardPage(id)}?board=spec`);
  const { error, response } = await coreApi(customer.token).PUT(
    '/v1/me/boards/{boardId}/items/{itemId}',
    {
      params: { path: { boardId: id, itemId } },
      body: { quantity: quantity.value, spec: spec.value },
    },
  );
  redirect(`${boardPage(id)}?board=${response.ok ? 'item_saved' : noticeCode(error)}`);
}

/** The margin and what the client sees of the prices (C2). */
export async function priceBoard(form: FormData) {
  const id = boardIdOf(form);
  const customer = await requireCustomer(id ? boardPage(id) : LIST);
  if (!id) redirect(LIST);
  const marginBps = marginBpsOf(form.get('margin'));
  const showPrices = showPricesOf(form.get('showPrices'));
  if (marginBps === null || !showPrices) redirect(`${boardPage(id)}?board=margin`);
  const { response } = await coreApi(customer.token).PUT('/v1/me/boards/{boardId}', {
    params: { path: { boardId: id } },
    body: { marginBps, showPrices },
  });
  redirect(`${boardPage(id)}?board=${response.ok ? 'priced' : 'failed'}`);
}

/** C6: a copy with its things and prices, never its link or the client's answers. */
export async function duplicateBoard(form: FormData) {
  const id = boardIdOf(form);
  const customer = await requireCustomer(id ? boardPage(id) : LIST);
  if (!id) redirect(LIST);
  const { data, error } = await coreApi(customer.token).POST('/v1/me/boards/{boardId}/duplicate', {
    params: { path: { boardId: id } },
    body: {},
  });
  if (!data) redirect(`${boardPage(id)}?board=${noticeCode(error)}`);
  redirect(`${boardPage(data.id)}?board=duplicated`);
}

/** C3: the client's link stops at once. */
export async function revokeBoardLink(form: FormData) {
  const id = boardIdOf(form);
  const customer = await requireCustomer(id ? boardPage(id) : LIST);
  if (!id) redirect(LIST);
  const { response } = await coreApi(customer.token).POST('/v1/me/boards/{boardId}/share/revoke', {
    params: { path: { boardId: id } },
  });
  redirect(`${boardPage(id)}?board=${response.ok ? 'revoked' : 'failed'}`);
}

/**
 * C5: the client's approved things into the designer's own cart at trade prices, then to the
 * cart, which names what was left out and why; back to the board when nothing went in.
 */
export async function convertBoard(form: FormData) {
  const id = boardIdOf(form);
  const customer = await requireCustomer(id ? boardPage(id) : LIST);
  if (!id) redirect(LIST);
  const api = coreApi(customer.token);
  const path = { params: { path: { boardId: id } } };
  const { data, error } = await api.POST('/v1/me/boards/{boardId}/convert', path);
  if (!data) redirect(`${boardPage(id)}?board=${noticeCode(error)}`);
  if (data.added.length === 0) {
    // T1: why the cart's buyer did not change is said here too, as the cart says it.
    const buyer = data.buyerNotice ? `&buyer=${data.buyerNotice}` : '';
    redirect(`${boardPage(id)}?board=convert_none${buyer}`);
  }
  // The cart names a skipped thing by its product's catalogue title, so it needs the slugs.
  const board =
    data.skipped.length > 0 ? (await api.GET('/v1/me/boards/{boardId}', path)).data : null;
  const slugs = new Map((board?.items ?? []).map((item) => [item.id, item.productSlug]));
  redirect(convertedCartPath(data, slugs));
}

export async function renameBoard(form: FormData) {
  const id = boardIdOf(form);
  const customer = await requireCustomer(id ? boardPage(id) : LIST);
  if (!id) redirect(LIST);
  const name = boardName(form.get('name'));
  if (!name) redirect(`${boardPage(id)}?board=board_name`);
  const { response } = await coreApi(customer.token).PUT('/v1/me/boards/{boardId}', {
    params: { path: { boardId: id } },
    body: { name },
  });
  redirect(`${boardPage(id)}?board=${response.ok ? 'renamed' : 'failed'}`);
}

export async function deleteBoard(form: FormData) {
  const id = boardIdOf(form);
  const customer = await requireCustomer(LIST);
  if (!id) redirect(LIST);
  const { response } = await coreApi(customer.token).DELETE('/v1/me/boards/{boardId}', {
    params: { path: { boardId: id } },
  });
  redirect(response.status === 204 ? `${LIST}?board=deleted` : `${boardPage(id)}?board=failed`);
}

export async function removeBoardItem(form: FormData) {
  const id = boardIdOf(form);
  const itemId = String(form.get('itemId') ?? '');
  const customer = await requireCustomer(id ? boardPage(id) : LIST);
  if (!id || !ITEM_ID.test(itemId)) redirect(LIST);
  const { response } = await coreApi(customer.token).DELETE(
    '/v1/me/boards/{boardId}/items/{itemId}',
    { params: { path: { boardId: id, itemId } } },
  );
  redirect(`${boardPage(id)}?board=${response.status === 204 ? 'removed' : 'failed'}`);
}
