// A trade account's points in the customer area (docs/design/growth.md G3, G4, §7; R2-02): the
// balance and what it is worth, each movement in words, and the points to redeem read from the
// form. The coupon a redemption makes is listed with the person's other coupons (`/v1/me/coupons`).
// Points are a discount only: never cash, never transferable. Pure, so it is unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libAccountPoints } from '../../i18n/messages/lib-account-points';
import { PUBLIC_SETTING_DEFAULTS } from '../public-settings';

type PointsPath = CoreApiPaths['/v1/orgs/{orgId}/points']['get'];
export type PointsView = PointsPath['responses'][200]['content']['application/json'];
export type PointMovement = PointsView['movements'][number];

// G4: points pay at most 1/n of an order's goods, and their coupon runs some days: the settings
// `growth.points.goods_multiple` and `growth.coupons.valid_days`, passed in by the pages.
/** The most a redemption takes (core-api's limit). */
export const MAX_REDEEM_POINTS = 1_000_000;
/** The history shows the newest movements; older ones still count in the balance. */
export const MOVEMENTS_SHOWN = 30;

const t = (locale: Locale) => translator(locale, libAccountPoints);

/** Why the balance moved (G3). */
export const POINT_REASON_CODES = [
  'earned',
  'referral',
  'redeemed',
  'expired',
  'reversed',
  'restored',
] as const;

/** Why the balance moved, in words; anything else is an adjustment. */
export const pointReason = (reason: string, locale: Locale) => {
  const key = `reason.${reason}`;
  return hasKey(libAccountPoints, key) ? t(locale)(key) : t(locale)('adjusted');
};

const grouped = (n: number) => Math.abs(n).toLocaleString('en-IN');

/** "1 point", "1,250 points". */
export const pointsText = (n: number, locale: Locale) =>
  t(locale)('points', { count: Math.abs(n), points: grouped(n) });

/** "+120" or "−500", as the history shows a movement. */
export const signedPoints = (delta: number) => `${delta < 0 ? '−' : '+'}${grouped(delta)}`;

/** What `points` are worth, in paise. */
export const pointsWorth = (points: number, pointValuePaise: string) =>
  BigInt(points) * BigInt(pointValuePaise);

/** G4: the smallest cart a coupon of `points` needs, in paise. */
export const pointsMinGoods = (
  points: number,
  pointValuePaise: string,
  multiple = PUBLIC_SETTING_DEFAULTS.pointsGoodsMultiple,
) => pointsWorth(points, pointValuePaise) * BigInt(multiple);

export const canRedeem = (view: Pick<PointsView, 'balance' | 'minRedeemPoints'>) =>
  view.balance >= Math.max(1, view.minRedeemPoints);

/** The points to redeem from the form: a whole number from 1, or null. */
export function redeemQuantity(value: unknown): number | null {
  const text = String(value ?? '').trim();
  if (!/^\d{1,7}$/.test(text)) return null;
  const n = Number(text);
  return n >= 1 && n <= MAX_REDEEM_POINTS ? n : null;
}

/** Newest first, at most `MOVEMENTS_SHOWN`, without changing the list it was given. */
export const recentMovements = (movements: readonly PointMovement[]) =>
  [...movements].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MOVEMENTS_SHOWN);
