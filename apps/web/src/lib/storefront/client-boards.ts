// Client boards (docs/design/client-boards.md): a designer prices a board for their client, shares
// it as a link `/b/{token}` to the client's phone or email, the client approves or rejects each
// thing, and the designer puts the approved ones in their own cart at trade prices (C5). Pure, so
// the words, the prices each mode shows, the form values and the cart's way back are unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libShopBoardSkips } from '../../i18n/messages/lib-shop-board-skips';
import { libShopClientBoardNotices } from '../../i18n/messages/lib-shop-client-board-notices';
import { libShopClientBoards } from '../../i18n/messages/lib-shop-client-boards';
import { libShopDecidedNotices } from '../../i18n/messages/lib-shop-decided-notices';
import { libShopShareBoardErrors } from '../../i18n/messages/lib-shop-share-board-errors';
import { rupees } from '../account/format';
import { SHARE_TOKEN, type Ok } from './shared-carts';
import { SLUG } from './values';

export type ClientBoardView = Ok<'/v1/client-boards/open', 'post'>['board'];
export type ClientItem = ClientBoardView['items'][number];
export type Decision = Ok<'/v1/client-boards/review', 'post'>['decisions'][number];
export type DesignerBoard = Ok<'/v1/me/boards/{boardId}/client', 'get'>;
export type BoardLink = NonNullable<DesignerBoard['link']>;
export type ShowPrices = DesignerBoard['board']['showPrices'];
export type PriceKind = NonNullable<ClientItem['priceKind']>;
export type ConvertResult = Ok<'/v1/me/boards/{boardId}/convert', 'post'>;
type BoardTemplates = CoreApiPaths['/v1/board-templates']['get']['responses'][200]['content'];
export type BoardTemplate = BoardTemplates['application/json']['boardTemplates'][number];

/** C3: 32 random bytes, base64url, as a shared cart's. */
export const CLIENT_BOARD_TOKEN = SHARE_TOKEN;
/** C3: how long a link works. */
export const LINK_DAYS = 30;
/** As core-api takes them (client-boards.md §2, C4). */
export const MAX_SPEC = 300;
export const MAX_COMMENT = 500;
export const MAX_BOARD_QUANTITY = 100_000;
/** The most skipped things the cart names after converting (the URL stays short). */
const MAX_SKIPPED_SHOWN = 20;

/** The client's page for a token. */
export const clientBoardPath = (token: string) => `/b/${token}`;

/**
 * A thing on the board by its title and variant, "Grey floor tile (TILE-600-GRY)": two sizes of
 * one product are two things (§2), so each must read, and be named to assistive tech, apart.
 */
export const itemLabel = (item: { title: string; sku: string | null }) =>
  item.sku ? `${item.title} (${item.sku})` : item.title;

/** C2: what the client sees of the prices, as the designer chooses it, in the form's order. */
export const SHOW_PRICES_OPTIONS: readonly ShowPrices[] = ['none', 'client', 'trade'];

/** C2: a choice of what the client sees of the prices, in words. */
export const showPricesLabel = (value: ShowPrices, locale: Locale): string =>
  translator(locale, libShopClientBoards)(`showPrices_${value}`);

export const showPricesOf = (value: unknown): ShowPrices | null =>
  typeof value === 'string' && (SHOW_PRICES_OPTIONS as readonly string[]).includes(value)
    ? (value as ShowPrices)
    : null;

/** C2: "Your price: ₹1,080 each, before GST", or null when the board's mode hides it. */
export function clientPriceText(
  item: Pick<ClientItem, 'unitPricePaise' | 'priceKind'>,
  locale: Locale,
) {
  if (item.unitPricePaise === null || item.priceKind === null) return null;
  const kind: PriceKind = item.priceKind;
  return translator(locale, libShopClientBoards)(kind === 'client' ? 'clientPrice' : 'tradePrice', {
    price: rupees(item.unitPricePaise),
  });
}

/** The price a decision kept (C4), for the designer: "₹1,080, their price", or null when hidden. */
export function seenPriceText(
  decision: Pick<Decision, 'unitPricePaise' | 'priceKind'>,
  locale: Locale,
) {
  if (decision.unitPricePaise === null || decision.priceKind === null) return null;
  return translator(locale, libShopClientBoards)(
    decision.priceKind === 'client' ? 'seenClient' : 'seenTrade',
    { price: rupees(decision.unitPricePaise) },
  );
}

const PERCENT = /^(\d{1,3})(?:\.(\d{1,2}))?$/;

/** The margin field ("12.5" or "12.5%") as basis points, 0–100% (§9 Q3); empty is none. */
export function marginBpsOf(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/\s*%$/, '');
  if (text === '') return 0;
  const match = PERCENT.exec(text);
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bps <= 10_000 ? bps : null;
}

/** Basis points as the margin field shows them: 1250 → "12.5". */
export const marginPercent = (bps: number) => String(bps / 100);

type Field<T> = { ok: true; value: T | null } | { ok: false };

/** A thing's quantity on the board: a whole number 1–1,00,000, or empty for none yet. */
export function boardQuantityOf(value: unknown): Field<number> {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return { ok: true, value: null };
  if (!/^\d{1,6}$/.test(text)) return { ok: false };
  const n = Number(text);
  return n >= 1 && n <= MAX_BOARD_QUANTITY ? { ok: true, value: n } : { ok: false };
}

/** The designer's or client's words: trimmed, empty as none, too long refused. */
export function wordsOf(value: unknown, max: number): Field<string> {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > max) return { ok: false };
  return { ok: true, value: text === '' ? null : text };
}

/** What the designer's board page says after a client-board action (W5: codes, never text). */
export const clientBoardNotice = (code: string | undefined, locale: Locale) =>
  hasKey(libShopClientBoardNotices, code)
    ? translator(locale, libShopClientBoardNotices)(code, { max: MAX_SPEC })
    : null;

/** The share form's state: nothing yet, the link made (shown this once, C3), or why not. */
export type ShareBoardState =
  | { status: 'idle' }
  | { status: 'shared'; link: string; expiresAt: string; hint: string }
  | { status: 'error'; message: string };

/** Why sharing did not make a link, in words; an unknown code reads as `failed`. */
export const shareBoardError = (code: string, locale: Locale) =>
  translator(
    locale,
    libShopShareBoardErrors,
  )(hasKey(libShopShareBoardErrors, code) ? code : 'failed');

/** The link's state for the designer (C3): whom it went to, whether it was opened, its end. */
export function linkStateText(
  link: Pick<BoardLink, 'state' | 'contactHint'>,
  locale: Locale,
): string {
  const t = translator(locale, libShopClientBoards);
  const values = { contact: link.contactHint };
  if (link.state === 'live') return t('linkShared', values);
  return link.state === 'revoked' ? t('linkStopped', values) : t('linkExpired', values);
}

/** What the client's page says after an answer (W5). */
export const decidedNotice = (code: string | undefined, locale: Locale) =>
  hasKey(libShopDecidedNotices, code)
    ? translator(locale, libShopDecidedNotices)(code, { max: MAX_COMMENT })
    : null;

/** Why converting left an approved thing out of the cart (C5), as the cart says it. */
export const skipText = (code: string, locale: Locale): string =>
  translator(locale, libShopBoardSkips)(hasKey(libShopBoardSkips, code) ? code : 'failed');

const SKIP_CODE = /^[A-Za-z_]{2,40}$/;

/**
 * Where converting goes (C5): the cart, naming the things it skipped (by product slug and code)
 * and why its buyer did not change (T1), when either happened.
 */
export function convertedCartPath(
  result: Pick<ConvertResult, 'skipped' | 'buyerNotice'>,
  slugs: ReadonlyMap<string, string>,
): string {
  const query = new URLSearchParams({
    cart: result.skipped.length > 0 ? 'board_converted_some' : 'board_converted',
  });
  const named = result.skipped
    .flatMap((s) => {
      const slug = slugs.get(s.itemId);
      const code = hasKey(libShopBoardSkips, s.code) ? s.code : 'failed';
      return slug ? [`${slug}:${code}`] : [];
    })
    .slice(0, MAX_SKIPPED_SHOWN);
  if (named.length > 0) query.set('skipped', named.join(','));
  if (result.buyerNotice) query.set('buyer', result.buyerNotice);
  return `/cart?${query.toString()}`;
}

/** The cart's skipped things from its URL: well-formed slugs, each with its reason in words. */
export function boardSkipped(
  value: string | undefined,
  locale: Locale,
): { slug: string; why: string }[] {
  if (!value) return [];
  return value
    .split(',')
    .flatMap((part) => {
      const [slug = '', code = ''] = part.split(':');
      if (!SLUG.test(slug) || slug.length > 120 || !SKIP_CODE.test(code)) return [];
      return [{ slug, why: skipText(code, locale) }];
    })
    .slice(0, MAX_SKIPPED_SHOWN);
}

/** T1: why converting left the cart's buyer as it was, from the cart's URL. */
export const boardBuyerNotice = (value: string | undefined) =>
  value === 'not_a_member' || value === 'not_verified' ? value : null;

/** T1 on the board page, when nothing went in the cart: the cart's words, pointing to the cart. */
export const boardBuyerText = (
  code: NonNullable<ReturnType<typeof boardBuyerNotice>>,
  locale: Locale,
): string => translator(locale, libShopClientBoards)(`buyer_${code}`);
