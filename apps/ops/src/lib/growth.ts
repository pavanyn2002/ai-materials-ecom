// Referrals and trade points as Ops run them (docs/design/growth.md §1 to §4, G1, G2, G6): kinds,
// states and flags in words, the views of the review list with flagged ones first, the decisions
// a referral's state allows, where the ids it names open in Ops, what the programme gives in plain
// sentences, and the programme's form read as core-api takes it (rupees typed, paise sent; points
// and months as whole numbers). core-api checks everything again and stays the authority on every
// decision and every save. Pure: unit-tested.
import type { Tone } from '@brand/ui';
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { z } from 'zod';
import type { Parsed } from './crm-forms';
import type { NoticeCode } from './messages';
import { paiseFromRupees, rupees, rupeesInput } from './money';
import { paiseOrZero, percent } from './pricing';

type Json<P extends keyof CoreApiPaths> = CoreApiPaths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;
type Body<P extends keyof CoreApiPaths, M extends 'post' | 'put'> = CoreApiPaths[P][M] extends {
  requestBody: { content: { 'application/json': infer T } };
}
  ? T
  : never;

export type Referral = Json<'/admin/growth/referrals'>['referrals'][number];
export type ReferralKind = Referral['kind'];
export type ReferralStatus = Referral['status'];
export type Programme = Json<'/admin/growth/settings'>;
/** The programme as core-api takes it back, without the version the page showed. */
export type ProgrammeBody = Omit<Body<'/admin/growth/settings', 'put'>, 'version'>;

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
export const REFERRAL_ID = new RegExp(`^rfl_${ULID}$`);
/** core-api lists at most this many referrals, newest first. */
export const LIST_LIMIT = 200;
/** core-api's limits on the reason for voiding a referral. */
export const REASON_MIN = 3;
export const REASON_MAX = 500;

export const KINDS: Record<ReferralKind, string> = {
  customer: 'Customer',
  trade: 'Trade account',
  vendor: 'Vendor',
};

export const STATUSES: Record<ReferralStatus, { label: string; tone: Tone }> = {
  attributed: { label: 'Code used', tone: 'info' },
  qualified: { label: 'Qualified', tone: 'warning' },
  rewarded: { label: 'Rewarded', tone: 'success' },
  void: { label: 'Void', tone: 'neutral' },
};

/** Why core-api held a qualified referral back for Ops (§3), by its flag. */
const FLAGS: Record<string, string> = {
  MANY_REFERRALS:
    'The referrer passed the review threshold for rewards in its window (Settings › Growth), so this one waits for Ops before any reward.',
};

export const flagText = (flag: string): string =>
  Object.hasOwn(FLAGS, flag) ? FLAGS[flag]! : `Flagged (${flag}): check it before any reward.`;

/** A qualified referral core-api flagged: nothing is given until Ops approve or void it. */
export const needsReview = (r: Pick<Referral, 'status' | 'flag'>) =>
  r.status === 'qualified' && r.flag !== null;

/** §3: Ops void a referral not yet rewarded, and let a qualified one through. */
export const canVoid = (status: ReferralStatus) =>
  status === 'attributed' || status === 'qualified';
export const canApprove = (status: ReferralStatus) => status === 'qualified';

/** The list's views: every referral, the flagged ones waiting for Ops, or one state. */
export type View = 'all' | 'flagged' | ReferralStatus;
export const VIEWS: readonly { key: View; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'flagged', label: 'Flagged for Ops' },
  { key: 'attributed', label: STATUSES.attributed.label },
  { key: 'qualified', label: STATUSES.qualified.label },
  { key: 'rewarded', label: STATUSES.rewarded.label },
  { key: 'void', label: STATUSES.void.label },
];

export const isView = (value: string): value is View => VIEWS.some((v) => v.key === value);

/** The view a link asks for; every referral otherwise. */
export const viewOf = (value: string | undefined): View =>
  value !== undefined && isView(value) ? value : 'all';

/** The state core-api filters on for a view: flagged ones are qualified ones with a flag. */
export const statusOf = (view: View): ReferralStatus | undefined =>
  view === 'all' ? undefined : view === 'flagged' ? 'qualified' : view;

/**
 * A view's referrals, flagged ones waiting for Ops first, each part newest first as core-api
 * sends them.
 */
export function viewRows(view: View, referrals: readonly Referral[]): Referral[] {
  const shown = view === 'flagged' ? referrals.filter(needsReview) : [...referrals];
  return [...shown.filter(needsReview), ...shown.filter((r) => !needsReview(r))];
}

/** What Ops did, for the notice. */
export const DECISION_NOTICE = {
  void: 'referral_voided',
  approve: 'referral_approved',
} as const satisfies Record<string, NoticeCode>;

/** core-api's refusals in Ops' words: a decision its state no longer allows. */
export const referralError = (code: string) =>
  code === 'INVALID_TRANSITION' ? 'referral_state' : code;

/** The programme's refusals: STALE when someone saved it since the page loaded. */
export const programmeError = (code: string) => (code === 'STALE' ? 'programme_stale' : code);

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

/** The reason for voiding, as core-api takes it: 3 to 500 characters. */
export function reasonOf(form: FormData): string | null {
  const reason = text(form, 'reason');
  return reason.length >= REASON_MIN && reason.length <= REASON_MAX ? reason : null;
}

/** An id a referral names, with what it is and its Ops page when this staff member may open it. */
export interface Ref {
  id: string;
  label: string;
  href: string | null;
}

const search = (id: string) => `/search?q=${id}`;

/** Ids with a page in Ops, and who may open it (any one of the permissions). */
const REF_PAGES: Record<
  string,
  { label: string; page: ((id: string) => string) | null; permissions: readonly string[] }
> = {
  usr: { label: 'Person', page: search, permissions: ['users:read'] },
  // Search opens a vendor's or trade account's Network page, or the organisation otherwise.
  org: { label: 'Organisation', page: search, permissions: ['network:read', 'orgs:read'] },
  mto: {
    label: 'Marketplace order',
    page: (id) => `/marketplace/orders/${id}`,
    permissions: ['commerce:read'],
  },
  qjb: { label: 'Quick job', page: search, permissions: ['projects:read'] },
  // A milestone has no page of its own: its project's page shows it.
  pms: { label: 'Milestone', page: null, permissions: [] },
  prm: {
    label: 'Coupon',
    page: (id) => `/admin/promotions/${id}`,
    permissions: ['pricing:read'],
  },
};

export function refOf(id: string, permissions: readonly string[]): Ref {
  const match = new RegExp(`^([a-z]{2,4})_${ULID}$`).exec(id);
  const known = match && Object.hasOwn(REF_PAGES, match[1]!) ? REF_PAGES[match[1]!]! : null;
  if (!known) return { id, label: 'Reference', href: null };
  const may = known.permissions.some((p) => permissions.includes(p));
  return { id, label: known.label, href: known.page && may ? known.page(id) : null };
}

/** What a referral gave, once rewarded: two customers' coupons, a vendor's, or trade points. */
export function rewardsOf(
  r: Pick<Referral, 'kind' | 'status' | 'referrerCouponId' | 'referredCouponId'>,
): { label: string; couponId: string | null }[] {
  if (r.kind === 'trade') {
    return r.status === 'rewarded'
      ? [{ label: 'Points to both trade accounts', couponId: null }]
      : [];
  }
  const coupons: [string, string | null][] = [
    ['Referrer’s coupon', r.referrerCouponId],
    ['Referred’s coupon', r.referredCouponId],
  ];
  return coupons
    .filter((c): c is [string, string] => c[1] !== null)
    .map(([label, couponId]) => ({ label, couponId }));
}

// The programme (§2 growth_settings, G6): each field with its words, in the form's order.
export const PROGRAMME_FIELDS = [
  'customerReward',
  'customerMinOrder',
  'vendorReward',
  'vendorMinOrder',
  'tradeReferralPoints',
  'earnPointsPer100',
  'pointValue',
  'pointsExpiryMonths',
  'minRedeemPoints',
] as const;
export type ProgrammeField = (typeof PROGRAMME_FIELDS)[number];

export interface FieldWords {
  label: string;
  hint: string;
  /** Rupees take decimals; the rest are whole numbers. */
  rupees: boolean;
}

export const FIELD_WORDS: Record<ProgrammeField, FieldWords> = {
  customerReward: {
    label: 'Each customer’s coupon, rupees',
    hint: 'The customer who shared the code and the friend who used it each get a coupon of this much.',
    rupees: true,
  },
  customerMinOrder: {
    label: 'The order a customer referral needs, rupees',
    hint: 'The friend’s first marketplace order must reach this (goods with GST, after returns) to qualify, and each coupon needs a cart of at least this. A trade referral qualifies at this too. 0 for none.',
    rupees: true,
  },
  vendorReward: {
    label: 'A vendor’s coupon for a referral, rupees',
    hint: 'A materials coupon for the vendor who referred another, once the new vendor’s first milestone or quick job is paid out.',
    rupees: true,
  },
  vendorMinOrder: {
    label: 'The order that vendor coupon needs, rupees',
    hint: 'The cart of materials, with GST, the coupon needs. 0 for none.',
    rupees: true,
  },
  tradeReferralPoints: {
    label: 'Points for each trade account in a referral',
    hint: 'Both trade accounts, the one that referred and the one referred, get these. 0 to 1,00,000.',
    rupees: false,
  },
  earnPointsPer100: {
    label: 'Points earned per ₹100 of goods',
    hint: 'On each trade order released to its sellers, for the whole ₹100s of goods paid for and kept. 0 to 100; 0 stops earning.',
    rupees: false,
  },
  pointValue: {
    label: 'What one point is worth, rupees',
    hint: 'What each point takes off a later order, from ₹0.01 to ₹99.99. Points pay at most the share of an order’s goods set in Settings › Growth.',
    rupees: true,
  },
  pointsExpiryMonths: {
    label: 'Points expire after, months',
    hint: 'Counted from when they are earned. 1 to 60.',
    rupees: false,
  },
  minRedeemPoints: {
    label: 'Fewest points redeemed at once',
    hint: 'A trade account turns at least this many points into a coupon. 1 to 10,00,000.',
    rupees: false,
  },
};

/** The groups the form and the facts show the fields in. */
export const FIELD_GROUPS: readonly { title: string; fields: readonly ProgrammeField[] }[] = [
  { title: 'Customer referrals', fields: ['customerReward', 'customerMinOrder'] },
  { title: 'Vendor referrals', fields: ['vendorReward', 'vendorMinOrder'] },
  {
    title: 'Trade points',
    fields: [
      'tradeReferralPoints',
      'earnPointsPer100',
      'pointValue',
      'pointsExpiryMonths',
      'minRedeemPoints',
    ],
  },
];

/** "Version 4", or the defaults core-api uses until the programme is first saved. */
export const versionText = (version: number) =>
  version === 0 ? 'The defaults, never saved' : `Version ${version}`;

/** The form's fields filled from the programme as it is. */
export function programmeValues(p: Programme): Record<ProgrammeField, string> {
  return {
    customerReward: rupeesInput(p.customerRewardPaise),
    customerMinOrder: rupeesInput(p.customerMinOrderPaise),
    vendorReward: rupeesInput(p.vendorRewardPaise),
    vendorMinOrder: rupeesInput(p.vendorMinOrderPaise),
    tradeReferralPoints: String(p.tradeReferralPoints),
    earnPointsPer100: String(p.earnPointsPer100),
    pointValue: rupeesInput(p.pointValuePaise),
    pointsExpiryMonths: String(p.pointsExpiryMonths),
    minRedeemPoints: String(p.minRedeemPoints),
  };
}

/** "₹250" for whole rupees, "₹0.50" otherwise. */
const shortRupees = (paise: string) => rupees(paise).replace(/\.00$/, '');
const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

/** Each field as it reads in words, for the facts. */
export function programmeFacts(p: Programme): Record<ProgrammeField, string> {
  return {
    customerReward: shortRupees(p.customerRewardPaise),
    customerMinOrder:
      p.customerMinOrderPaise === '0' ? 'None' : shortRupees(p.customerMinOrderPaise),
    vendorReward: shortRupees(p.vendorRewardPaise),
    vendorMinOrder: p.vendorMinOrderPaise === '0' ? 'None' : shortRupees(p.vendorMinOrderPaise),
    tradeReferralPoints: count(p.tradeReferralPoints, 'point', 'points'),
    earnPointsPer100: count(p.earnPointsPer100, 'point', 'points'),
    pointValue: shortRupees(p.pointValuePaise),
    pointsExpiryMonths: count(p.pointsExpiryMonths, 'month', 'months'),
    minRedeemPoints: count(p.minRedeemPoints, 'point', 'points'),
  };
}

/** What the programme gives now, in sentences: what customers, vendors and trade accounts get. */
export function programmeSummary(p: Programme): string[] {
  const minimum = p.customerMinOrderPaise === '0' ? null : shortRupees(p.customerMinOrderPaise);
  const firstOrder = minimum
    ? `first marketplace order of ${minimum} or more`
    : 'first marketplace order';
  const vendorCart =
    p.vendorMinOrderPaise === '0'
      ? ''
      : ` on a cart of at least ${shortRupees(p.vendorMinOrderPaise)}`;
  const value = shortRupees(p.pointValuePaise);
  return [
    `A customer and the friend they refer each get a ${shortRupees(p.customerRewardPaise)} coupon${minimum ? ` on a cart of at least ${minimum}` : ''}, once the friend’s ${firstOrder} is released to its sellers.`,
    `A vendor who refers another vendor gets a ${shortRupees(p.vendorRewardPaise)} materials coupon${vendorCart}, once the new vendor’s first milestone or quick job is paid out.`,
    p.tradeReferralPoints === 0
      ? 'A trade account that refers another gets no points.'
      : `A trade account that refers another, and the account it refers, each get ${count(p.tradeReferralPoints, 'point', 'points')} once the new account’s ${firstOrder} is released.`,
    p.earnPointsPer100 === 0
      ? 'Trade accounts earn no points on their orders.'
      : `Trade accounts earn ${count(p.earnPointsPer100, 'point', 'points')} per ₹100 of goods they pay for and keep: about ${percent(p.earnPointsPer100 * Number(p.pointValuePaise))} back.`,
    `Each point takes ${value} off a later order, within the share of its goods set in Settings › Growth; points expire ${count(p.pointsExpiryMonths, 'month', 'months')} after they are earned, and at least ${count(p.minRedeemPoints, 'point is', 'points are')} redeemed at once.`,
  ];
}

// The form, read with Zod: each field's text in, the value core-api takes out, and on the first
// field that is wrong (in the form's order) the code messages.ts words.

/** A field read by `read`, refused with `code` where it gives undefined. */
const readAs = <T>(read: (value: string) => T | undefined, code: string) =>
  z.string().transform((value, ctx): T => {
    const out = read(value);
    if (out === undefined) {
      ctx.addIssue({ code: 'custom', message: code });
      return z.NEVER;
    }
    return out;
  });

/** A whole number from `min` to `max`, typed with or without Indian grouping. */
const wholeIn =
  (min: number, max: number) =>
  (value: string): number | undefined => {
    const digits = value.replace(/[,\s]/g, '');
    if (!/^\d{1,9}$/.test(digits)) return undefined;
    const n = Number(digits);
    return n >= min && n <= max ? n : undefined;
  };

/** core-api's ceiling for a point's worth: 4 digits of paise. */
const MAX_POINT_PAISE = 9_999;
const pointPaise = (value: string): string | undefined => {
  const paise = paiseFromRupees(value);
  return paise && Number(paise) <= MAX_POINT_PAISE ? paise : undefined;
};

const Reward = readAs((v) => paiseFromRupees(v) ?? undefined, 'programme_reward');
const Minimum = readAs((v) => paiseOrZero(v) ?? undefined, 'programme_minimum');

const Fields = z.object({
  customerReward: Reward,
  customerMinOrder: Minimum,
  vendorReward: Reward,
  vendorMinOrder: Minimum,
  tradeReferralPoints: readAs(wholeIn(0, 100_000), 'programme_trade_points'),
  earnPointsPer100: readAs(wholeIn(0, 100), 'programme_earn'),
  pointValue: readAs(pointPaise, 'programme_point_value'),
  pointsExpiryMonths: readAs(wholeIn(1, 60), 'programme_expiry'),
  minRedeemPoints: readAs(wholeIn(1, 1_000_000), 'programme_min_redeem'),
});

/** The programme as typed, checked as core-api checks it. */
export function parseProgramme(form: FormData): Parsed<ProgrammeBody> {
  const parsed = Fields.safeParse(
    Object.fromEntries(PROGRAMME_FIELDS.map((name) => [name, text(form, name)])),
  );
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'form' };
  const f = parsed.data;
  return {
    ok: true,
    value: {
      customerRewardPaise: f.customerReward,
      customerMinOrderPaise: f.customerMinOrder,
      vendorRewardPaise: f.vendorReward,
      vendorMinOrderPaise: f.vendorMinOrder,
      tradeReferralPoints: f.tradeReferralPoints,
      earnPointsPer100: f.earnPointsPer100,
      pointValuePaise: f.pointValue,
      pointsExpiryMonths: f.pointsExpiryMonths,
      minRedeemPoints: f.minRedeemPoints,
    },
  };
}

/** The version the page showed (0 for the defaults), which core-api compares (STALE). */
export function programmeVersionOf(form: FormData): number | null {
  const value = text(form, 'version');
  return /^\d{1,9}$/.test(value) ? Number(value) : null;
}
