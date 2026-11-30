// Moodboards in `web` (docs/design/storefront.md §2, SF7, §9 Q3): a guest's board in one cookie,
// which moves into the account at sign-in by its reference, and the words board actions answer
// with. Pure, so the cookie and the move are unit-tested.
import { z } from 'zod';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libShopBoardNotices } from '../../i18n/messages/lib-shop-board-notices';
import { libShopBoards } from '../../i18n/messages/lib-shop-boards';
import { SLUG } from './values';

export const BOARD_COOKIE = 'web_board';
export const BOARD_DAYS = 90;
/** A cookie stays under 4 KB with 24 slugs and SKUs (§9 Q11). */
export const MAX_GUEST_ITEMS = 24;
/** The name the guest board takes in the account, in the language the visitor signed in in. */
export const guestBoardName = (locale: Locale) =>
  translator(locale, libShopBoards)('guestBoardName');
/** As core-api takes them (boards rules). */
export const MAX_BOARD_NAME = 60;
export const BOARD_ID = /^brd_[0-9A-HJKMNP-TV-Z]{26}$/;
export const ITEM_ID = /^bdi_[0-9A-HJKMNP-TV-Z]{26}$/;
const SKU = /^[A-Z0-9][A-Z0-9-]{2,39}$/;
const REF = /^[A-Za-z0-9-]{8,64}$/;

export interface GuestItem {
  slug: string;
  sku: string | null;
}

export interface GuestBoard {
  /** SF7: minted when the board was started; the account's board keeps it. */
  ref: string;
  items: GuestItem[];
}

const Stored = z.object({
  v: z.literal(1),
  r: z.string().regex(REF),
  i: z
    .array(z.tuple([z.string().max(120).regex(SLUG), z.string().regex(SKU).nullable()]))
    .max(MAX_GUEST_ITEMS),
});

export const encodeGuestBoard = (board: GuestBoard) =>
  Buffer.from(
    JSON.stringify({ v: 1, r: board.ref, i: board.items.map((i) => [i.slug, i.sku]) }),
  ).toString('base64url');

/** The guest board in the cookie, or null when there is none or it is not ours. */
export function decodeGuestBoard(value: string | undefined): GuestBoard | null {
  if (!value || value.length > 4000) return null;
  try {
    const parsed = Stored.safeParse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
    if (!parsed.success) return null;
    return { ref: parsed.data.r, items: parsed.data.i.map(([slug, sku]) => ({ slug, sku })) };
  } catch {
    return null;
  }
}

const same = (a: GuestItem, b: GuestItem) => a.slug === b.slug && a.sku === b.sku;

/** Saves on the guest board; saving it again changes nothing. */
export function addGuestItem(
  board: GuestBoard,
  item: GuestItem,
): { ok: true; board: GuestBoard; added: boolean } | { ok: false; reason: 'full' } {
  if (board.items.some((i) => same(i, item))) return { ok: true, board, added: false };
  if (board.items.length >= MAX_GUEST_ITEMS) return { ok: false, reason: 'full' };
  return { ok: true, board: { ...board, items: [item, ...board.items] }, added: true };
}

export const removeGuestItem = (board: GuestBoard, item: GuestItem): GuestBoard => ({
  ...board,
  items: board.items.filter((i) => !same(i, item)),
});

/** SF7: the account's new board for the guest board, carrying its reference. */
export const guestImport = (board: GuestBoard, locale: Locale) => ({
  name: guestBoardName(locale),
  clientRef: board.ref,
  items: board.items.map((i) => ({ productSlug: i.slug, ...(i.sku ? { sku: i.sku } : {}) })),
});

export type MoveResult = 'none' | 'moved' | 'kept';

/**
 * SF7: moves the guest board into the account through `create` (core-api's `POST /v1/me/boards`).
 * `moved` and `none` mean the cookie can go; `kept` means it stays for the next try, which sends
 * the same reference and so cannot make a second board.
 */
export async function moveGuest(
  board: GuestBoard | null,
  create: (body: ReturnType<typeof guestImport>) => Promise<{ status: number }>,
  locale: Locale,
): Promise<MoveResult> {
  if (!board || board.items.length === 0) return 'none';
  try {
    const { status } = await create(guestImport(board, locale));
    return status === 200 || status === 201 ? 'moved' : 'kept';
  } catch {
    return 'kept';
  }
}

/** A board's name as the customer typed it, or null when it is not one. */
export function boardName(value: unknown): string | null {
  const name = String(value ?? '').trim();
  return name.length >= 1 && name.length <= MAX_BOARD_NAME ? name : null;
}

/**
 * The words for a notice code a product page or board page says after a board action (W5: codes,
 * never text; the own-photo visualiser's saves too, own-photo-visualiser.md R5), or nothing for
 * one we did not write.
 */
export const boardNotice = (code: string | undefined, locale: Locale) =>
  hasKey(libShopBoardNotices, code)
    ? translator(locale, libShopBoardNotices)(code, { max: MAX_GUEST_ITEMS })
    : null;
