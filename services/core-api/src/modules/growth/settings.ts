// Recommendations' thresholds (docs/design/recommendations.md Q1, configuration.md): a buyer of
// the platform may change them, so each is a setting with the design's default.
import {
  defineSetting,
  duration,
  hourOfDay,
  int,
  paise,
  type SettingDefinition,
  type SettingRef,
  type SettingsReader,
} from '../settings';
import {
  CLAIM_WINDOW_MS,
  COUPON_DAYS,
  DEFAULT_SETTINGS,
  POINTS_GOODS_MULTIPLE,
  REVIEW_AFTER_REWARDS,
  REVIEW_WINDOW_MS,
  type ProgrammeSettings,
} from './rules';

const DAY_MS = 86_400_000;

const COMMON = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'growth:manage',
  scopes: ['default'],
  public: false,
  group: 'Storefront › Recommendations',
} as const;

export const FBT_MIN_BASKETS = defineSetting({
  ...COMMON,
  key: 'growth.recommendations.fbt_min_baskets',
  type: int({ min: 2, max: 1000 }),
  unit: 'count',
  default: 3,
  label: 'Bought together: baskets needed',
  help: 'A pair shows only when at least this many delivered checkouts held both.',
});

export const FBT_WINDOW_DAYS = defineSetting({
  ...COMMON,
  key: 'growth.recommendations.fbt_window_days',
  type: duration('days', { min: 7, max: 730 }),
  unit: 'days',
  default: 180,
  label: 'Bought together: days counted',
  help: 'The nightly count covers checkouts delivered in this many days, ending yesterday.',
});

export const FBT_PER_PRODUCT = defineSetting({
  ...COMMON,
  key: 'growth.recommendations.fbt_per_product',
  type: int({ min: 1, max: 50 }),
  unit: 'count',
  default: 10,
  label: 'Bought together: pairs kept per product',
  help: 'The best ranked pairs kept for each product by the nightly count.',
});

export const FBT_MAX_BASKET_PRODUCTS = defineSetting({
  ...COMMON,
  key: 'growth.recommendations.fbt_max_basket_products',
  type: int({ min: 2, max: 1000 }),
  unit: 'count',
  default: 100,
  label: 'Bought together: most products in a basket',
  help: 'A delivered checkout of more distinct products than this (a bulk or trade order) is not counted.',
});

export const FBT_RUN_HOUR = defineSetting({
  ...COMMON,
  key: 'growth.recommendations.fbt_run_hour_ist',
  type: hourOfDay(),
  unit: 'hourOfDay',
  default: 2,
  label: 'Bought together: counted from',
  help: 'The hour (IST) from which the day’s count runs, once a day.',
});

export const LOOK_MINIMUM = defineSetting({
  ...COMMON,
  key: 'growth.recommendations.look_min',
  type: int({ min: 0, max: 48 }),
  unit: 'count',
  default: 8,
  label: 'Complete the look: from collections before rooms',
  help: 'When collections give fewer products than this, products sharing the room are added.',
});

export const RAIL_SIZE = defineSetting({
  ...COMMON,
  key: 'growth.recommendations.rail_size',
  type: int({ min: 1, max: 24 }),
  unit: 'count',
  default: 8,
  label: 'Products per rail',
  help: 'Most products the bought-together and complete-the-look rails each answer.',
});

export const recommendationSettings = [
  FBT_MIN_BASKETS,
  FBT_WINDOW_DAYS,
  FBT_PER_PRODUCT,
  FBT_MAX_BASKET_PRODUCTS,
  FBT_RUN_HOUR,
  LOOK_MINIMUM,
  RAIL_SIZE,
] as const;

/** S3 (R2-74): the referral and points programme's limits that are not its versioned settings. */
const PROGRAMME = { ...COMMON, group: 'Growth › Referrals and points' } as const;

export const CLAIM_WINDOW_DAYS = defineSetting({
  ...PROGRAMME,
  key: 'growth.referrals.claim_window_days',
  type: duration('days', { min: 1, max: 90 }),
  unit: 'days',
  default: CLAIM_WINDOW_MS / DAY_MS,
  public: true,
  label: 'Referral code used within',
  help: 'Days after an account is made in which it may use a referral code; later, the account already existed.',
});

export const COUPON_VALID_DAYS = defineSetting({
  ...PROGRAMME,
  key: 'growth.coupons.valid_days',
  type: duration('days', { min: 1, max: 365 }),
  unit: 'days',
  default: COUPON_DAYS,
  public: true,
  label: 'Reward coupons last',
  help: 'How long a referral reward or a points coupon can be used.',
});

export const POINTS_MULTIPLE = defineSetting({
  ...PROGRAMME,
  key: 'growth.points.goods_multiple',
  type: int({ min: 1, max: 20 }),
  unit: 'count',
  default: Number(POINTS_GOODS_MULTIPLE),
  timing: 'dated',
  approval: 'two',
  public: true,
  label: 'Goods needed per rupee of points',
  help: 'A points coupon needs goods of this many times its value: 5 lets points pay at most a fifth.',
});

export const REVIEW_REWARDS = defineSetting({
  ...PROGRAMME,
  key: 'growth.referrals.review_after_rewards',
  type: int({ min: 1, max: 1_000 }),
  unit: 'count',
  default: REVIEW_AFTER_REWARDS,
  label: 'Ops review a referrer after',
  help: 'Rewards in the review window after which a referrer’s next reward waits for Ops.',
});

export const REVIEW_WINDOW_DAYS = defineSetting({
  ...PROGRAMME,
  key: 'growth.referrals.review_window_days',
  type: duration('days', { min: 1, max: 365 }),
  unit: 'days',
  default: REVIEW_WINDOW_MS / DAY_MS,
  label: 'Review window',
  help: 'Days over which a referrer’s rewards are counted for review.',
});

export const growthLimitSettings = [
  CLAIM_WINDOW_DAYS,
  COUPON_VALID_DAYS,
  POINTS_MULTIPLE,
  REVIEW_REWARDS,
  REVIEW_WINDOW_DAYS,
] as const;

/**
 * The programme (G6), folded in from `growth_settings` (configuration.md §2, S3; R2-74): what a
 * referral rewards and what trade points earn. Immediate and one-person, as Ops' programme page
 * always saved them; a referral keeps the values in force when its code was used (`setting_refs`).
 * The bounds are the old table's CHECKs, the amounts' ceilings below.
 */
const TERMS = { ...PROGRAMME, group: 'Growth › Referral programme' } as const;
/**
 * A reward's ceiling, ₹1,00,000, and a qualifying or minimum order's, ₹10,00,000. The old route took
 * any 15 digits of paise, a technical bound; these keep a mistyped amount (one person saves them, as
 * the programme page always did) from issuing coupons worth crores. A larger programme is a release.
 */
const MAX_REWARD_PAISE = 10_000_000;
const MAX_ORDER_PAISE = 100_000_000;

export const CUSTOMER_REWARD = defineSetting({
  ...TERMS,
  key: 'growth.referrals.customer_reward_paise',
  type: paise({ min: 1, max: MAX_REWARD_PAISE }),
  unit: 'paise',
  default: Number(DEFAULT_SETTINGS.customerRewardPaise),
  label: 'Customer referral: each coupon',
  help: 'The coupon each of the two people gets once the referred person’s first order is paid out.',
});

export const CUSTOMER_MIN_ORDER = defineSetting({
  ...TERMS,
  key: 'growth.referrals.customer_min_order_paise',
  type: paise({ min: 0, max: MAX_ORDER_PAISE }),
  unit: 'paise',
  default: Number(DEFAULT_SETTINGS.customerMinOrderPaise),
  label: 'Customer referral: order needed',
  help: 'The goods a customer’s or trade account’s first order must reach to qualify the referral, and the cart each customer coupon needs.',
});

export const VENDOR_REWARD = defineSetting({
  ...TERMS,
  key: 'growth.referrals.vendor_reward_paise',
  type: paise({ min: 1, max: MAX_REWARD_PAISE }),
  unit: 'paise',
  default: Number(DEFAULT_SETTINGS.vendorRewardPaise),
  label: 'Vendor referral: the referrer’s coupon',
  help: 'A materials coupon for whoever referred a vendor, once its first job is paid out.',
});

export const VENDOR_MIN_ORDER = defineSetting({
  ...TERMS,
  key: 'growth.referrals.vendor_min_order_paise',
  type: paise({ min: 0, max: MAX_ORDER_PAISE }),
  unit: 'paise',
  default: Number(DEFAULT_SETTINGS.vendorMinOrderPaise),
  label: 'Vendor referral: cart the coupon needs',
  help: 'The goods an order needs to use the vendor referrer’s coupon.',
});

export const TRADE_REFERRAL_POINTS = defineSetting({
  ...TERMS,
  key: 'growth.referrals.trade_points',
  type: int({ min: 0, max: 100_000 }),
  unit: 'count',
  default: DEFAULT_SETTINGS.tradeReferralPoints,
  label: 'Trade referral: points for each account',
  help: 'Points each of the two trade accounts gets once the referred one’s first order is paid out.',
});

export const EARN_POINTS_PER_100 = defineSetting({
  ...TERMS,
  key: 'growth.points.earned_per_hundred',
  type: int({ min: 0, max: 100 }),
  unit: 'count',
  default: DEFAULT_SETTINGS.earnPointsPer100,
  label: 'Points earned per ₹100',
  help: 'Trade points a business earns for each whole ₹100 of goods paid for and kept.',
});

export const POINT_VALUE = defineSetting({
  ...TERMS,
  key: 'growth.points.value_paise',
  type: paise({ min: 1, max: 10_000 }),
  unit: 'paise',
  default: Number(DEFAULT_SETTINGS.pointValuePaise),
  label: 'A point is worth',
  help: 'What one trade point takes off when redeemed as a coupon.',
});

export const POINTS_EXPIRY_MONTHS = defineSetting({
  ...TERMS,
  key: 'growth.points.expiry_months',
  type: int({ min: 1, max: 60 }),
  unit: 'count',
  default: DEFAULT_SETTINGS.pointsExpiryMonths,
  label: 'Points expire after (months)',
  help: 'Months after they are earned that trade points expire, oldest first.',
});

export const MIN_REDEEM_POINTS = defineSetting({
  ...TERMS,
  key: 'growth.points.min_redeem',
  type: int({ min: 1, max: 1_000_000 }),
  unit: 'count',
  default: DEFAULT_SETTINGS.minRedeemPoints,
  label: 'Fewest points redeemed',
  help: 'The fewest points one redemption takes.',
});

export const programmeSettings = [
  CUSTOMER_REWARD,
  CUSTOMER_MIN_ORDER,
  VENDOR_REWARD,
  VENDOR_MIN_ORDER,
  TRADE_REFERRAL_POINTS,
  EARN_POINTS_PER_100,
  POINT_VALUE,
  POINTS_EXPIRY_MONTHS,
  MIN_REDEEM_POINTS,
] as const;

/** The programme from values by key (the register's, or a referral's refs). */
function programmeFrom(valueOf: (setting: SettingDefinition) => unknown): ProgrammeSettings {
  const n = (setting: SettingDefinition) => Number(valueOf(setting));
  return {
    customerRewardPaise: BigInt(n(CUSTOMER_REWARD)),
    customerMinOrderPaise: BigInt(n(CUSTOMER_MIN_ORDER)),
    vendorRewardPaise: BigInt(n(VENDOR_REWARD)),
    vendorMinOrderPaise: BigInt(n(VENDOR_MIN_ORDER)),
    tradeReferralPoints: n(TRADE_REFERRAL_POINTS),
    earnPointsPer100: n(EARN_POINTS_PER_100),
    pointValuePaise: BigInt(n(POINT_VALUE)),
    pointsExpiryMonths: n(POINTS_EXPIRY_MONTHS),
    minRedeemPoints: n(MIN_REDEEM_POINTS),
  };
}

/** The programme in force (G6). */
export const programmeIn = (settings: SettingsReader): ProgrammeSettings =>
  programmeFrom((setting) => settings.at(setting));

/**
 * The programme a referral kept when its code was used (C3); a key it did not keep reads the
 * shipped default, never today's value.
 */
export const programmeOf = (refs: readonly SettingRef[]): ProgrammeSettings =>
  programmeFrom((setting) => refs.find((ref) => ref.key === setting.key)?.value ?? setting.default);
