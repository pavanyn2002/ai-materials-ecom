// Client boards' rules (docs/design/client-boards.md §3, §5, C2–C4): prices, what a client is
// shown, a link's life and the client's contact as the link keeps it. Pure, so tested without a
// database.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { normaliseContact, type ContactKind } from '@platform/kernel';
import { priceGoodsLine } from '../pricing';

/** C3: a link lives 30 days. */
export const SHARE_DAYS = 30;
const DAY_MS = 86_400_000;
/**
 * §2: an item's quantity, the designer's words on it, and the client's on a decision. The quantity's
 * bound is the database's (adaptability.md §7, R3-31): a board plans what the cart then takes
 * within Commerce's `commerce.line.max_quantity` when the client converts it.
 */
export const MAX_QUANTITY = 10_000_000;
export const MAX_SPEC = 300;
export const MAX_COMMENT = 500;
/** §2: a board's margin, at most 100%. */
export const MAX_MARGIN_BPS = 10_000;

export const SHOW_PRICES = ['none', 'client', 'trade'] as const;
export type ShowPrices = (typeof SHOW_PRICES)[number];
export const DECISIONS = ['approved', 'rejected'] as const;
export type Decision = (typeof DECISIONS)[number];
export type PriceKind = 'client' | 'trade';
export type ShareState = 'live' | 'revoked' | 'expired';

/** C2: one unit at the tier, before GST, as procurement prices a job (trade-accounts.md T4). */
export const tradeUnitPaise = (pricePaise: bigint, tierDiscountBps: number): bigint =>
  priceGoodsLine({
    unitPaise: pricePaise,
    quantity: 1,
    gstRateBps: 0n,
    tierDiscountBps: BigInt(tierDiscountBps),
    interstate: false,
  }).taxablePaise;

/** C2, Q3: the trade price with the board's margin, rounded up to the rupee. */
export function clientUnitPaise(trade: bigint, marginBps: number): bigint {
  const raw = trade * BigInt(10_000 + marginBps);
  const paise = (raw + 9_999n) / 10_000n;
  return ((paise + 99n) / 100n) * 100n;
}

/** C2: what the client is shown; nothing its mode hides. */
export function shown(
  mode: ShowPrices,
  trade: bigint | null,
  client: bigint | null,
): { unitPricePaise: bigint | null; priceKind: PriceKind | null } {
  if (mode === 'client' && client !== null) return { unitPricePaise: client, priceKind: 'client' };
  if (mode === 'trade' && trade !== null) return { unitPricePaise: trade, priceKind: 'trade' };
  return { unitPricePaise: null, priceKind: null };
}

/** C2: a decision's kept price, shown only while the board's mode still shows that kind. */
export function shownDecision<
  D extends { unitPricePaise: bigint | null; priceKind: PriceKind | null },
>(mode: ShowPrices, decision: D): D {
  return decision.priceKind === mode
    ? decision
    : { ...decision, unitPricePaise: null, priceKind: null };
}

/** C3: when a link made now ends, after `days` (`boards.client.link_days`). */
export const shareExpiry = (now: Date, days = SHARE_DAYS) =>
  new Date(now.getTime() + days * DAY_MS);

export function shareState(
  share: { revokedAt: Date | null; expiresAt: Date },
  now: Date,
): ShareState {
  if (share.revokedAt) return 'revoked';
  return share.expiresAt <= now ? 'expired' : 'live';
}

/** The contact the designer typed, as Identity keeps it: E.164 or lower case; null if invalid. */
export function clientContact(value: string): { kind: ContactKind; value: string } | null {
  const kind: ContactKind = value.includes('@') ? 'email' : 'phone';
  const normal = normaliseContact(kind, value);
  return normal ? { kind, value: normal } : null;
}

/** C3: enough for the designer to know whom they shared with, never the whole contact. */
export function contactHint(kind: ContactKind, value: string): string {
  if (kind === 'phone') return value.slice(-4);
  const [local, domain] = value.split('@');
  return `${local!.slice(0, 1)}…@${domain}`;
}

/** C3: the contact's digest under core-api's hash key (base64), bound to its kind. */
export const contactHmac = (key: string, kind: ContactKind, value: string) =>
  createHmac('sha256', Buffer.from(key, 'base64'))
    .update(`board-contact:${kind}:${value}`)
    .digest('hex');

/** C4: in constant time; a person without a contact of that kind never matches. */
export function contactMatches(
  key: string,
  share: { contactKind: ContactKind; contactHmac: string },
  contact: string | null,
): boolean {
  if (!contact) return false;
  const normal = normaliseContact(share.contactKind, contact);
  if (!normal) return false;
  const expected = Buffer.from(contactHmac(key, share.contactKind, normal), 'hex');
  const actual = Buffer.from(share.contactHmac, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
