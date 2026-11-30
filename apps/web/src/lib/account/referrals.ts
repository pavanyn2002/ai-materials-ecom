// Referrals in the customer area (docs/design/growth.md §1, §3, §4, G1, G2; R2-02): the link and
// message to share, the programme's terms and each referral's state in plain words, and a claim's
// answer as a code for the URL (W5: codes, never text). A referral shows its state only, never who
// was referred. Pure, so it is unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { translator, type Locale } from '../../i18n/catalogue';
import { libAccountReferrals } from '../../i18n/messages/lib-account-referrals';
import { day, rupees, type Tone } from './format';
import { errorCode } from './messages';
import { PUBLIC_SETTING_DEFAULTS } from '../public-settings';
import { TRADE_PAGE } from './referral-code';

const t = (locale: Locale) => translator(locale, libAccountReferrals);

type CodePath = CoreApiPaths['/v1/me/referral']['get'];
/** A code with its terms and referrals: a person's (`/v1/me/referral`) or a trade account's. */
export type ReferralView = CodePath['responses'][200]['content']['application/json'];
export type ReferralRow = ReferralView['referrals'][number];
export type ReferralKind = ReferralView['kind'];
export type ReferralStatus = ReferralRow['status'];
export type ReferralTerms = ReferralView['terms'];

/** Whose claim: a person's (`/v1/me/referral/claim`) or a trade account's. */
export type ClaimAs = 'customer' | 'trade';

/** What became of a code used at sign-in or typed on a page; the URL's `referral=`. */
export type ReferralOutcome =
  | 'joined'
  | 'joined_trade'
  | 'self'
  | 'taken'
  | 'existing'
  | 'wrong_kind'
  | 'wrong_kind_trade'
  | 'unknown'
  | 'unavailable'
  | 'format'
  | 'failed';

/** core-api's answer to a claim (§4): its refusals, a malformed code (400), or core-api down. */
export function claimOutcome(status: number, error: unknown, as: ClaimAs): ReferralOutcome {
  if (status >= 200 && status < 300) return as === 'trade' ? 'joined_trade' : 'joined';
  switch (errorCode(error)) {
    case 'REFERRAL_SELF':
      return 'self';
    case 'REFERRAL_TAKEN':
      return 'taken';
    case 'REFERRAL_EXISTING_ACCOUNT':
      return 'existing';
    case 'REFERRAL_WRONG_KIND':
      return as === 'trade' ? 'wrong_kind_trade' : 'wrong_kind';
    case 'REFERRAL_UNKNOWN':
      return 'unknown';
  }
  if (status === 400) return 'format';
  if (status === 404) return 'unknown';
  return status >= 500 ? 'unavailable' : 'failed';
}

/** Whether each outcome worked (a notice) or not (an alert). */
export const REFERRAL_OUTCOME_OK: Record<ReferralOutcome, boolean> = {
  joined: true,
  joined_trade: true,
  self: false,
  taken: false,
  existing: false,
  wrong_kind: false,
  wrong_kind_trade: false,
  unknown: false,
  unavailable: false,
  format: false,
  failed: false,
};

/** The outcomes in words, and whether it worked (a notice) or not (an alert). */
export const referralOutcomes = (
  locale: Locale,
): Record<ReferralOutcome, { ok: boolean; text: string }> => {
  const say = t(locale);
  const entries = (Object.keys(REFERRAL_OUTCOME_OK) as ReferralOutcome[]).map(
    (code) => [code, { ok: REFERRAL_OUTCOME_OK[code], text: say(`outcome.${code}`) }] as const,
  );
  return Object.fromEntries(entries) as Record<ReferralOutcome, { ok: boolean; text: string }>;
};

/** The words for an outcome in the URL, or nothing for one we did not write. */
export const referralOutcome = (code: string | null | undefined, locale: Locale) =>
  code && Object.hasOwn(REFERRAL_OUTCOME_OK, code)
    ? {
        ok: REFERRAL_OUTCOME_OK[code as ReferralOutcome],
        text: t(locale)(`outcome.${code as ReferralOutcome}`),
      }
    : null;

/** §3's tones, in the states' order (ui-direction.md §4: colour never alone). */
export const REFERRAL_TONE: Record<ReferralStatus, Tone> = {
  attributed: 'waiting',
  qualified: 'safe',
  rewarded: 'done',
  void: 'neutral',
};

/** §3 in words, with its tone. */
export const referralStatus = (
  status: ReferralStatus,
  locale: Locale,
): { label: string; tone: Tone } => ({
  label: t(locale)(`status.${status}`),
  tone: REFERRAL_TONE[status],
});

/** What a referral's state means for the person who shared the code. */
export function referralStatusDetail(
  status: ReferralStatus,
  kind: ReferralKind,
  locale: Locale,
): string {
  const say = t(locale);
  const business = kind === 'trade';
  switch (status) {
    case 'attributed':
      return say('firstCounts', { kind: business ? 'trade' : 'customer' });
    case 'qualified':
      return say('detailQualified', { kind: business ? 'trade' : 'customer' });
    case 'rewarded':
      return business ? say('detailRewardedTrade') : say('detailRewarded');
    case 'void':
      return say('detailVoid');
  }
}

/** "A friend who joined on 15 Oct 2026": nothing about who they are (§4). */
export const referralWho = (row: Pick<ReferralRow, 'kind' | 'createdAt'>, locale: Locale) =>
  t(locale)('who', {
    kind: row.kind === 'customer' ? 'customer' : 'business',
    date: day(row.createdAt),
  });

/** Newest first, without changing the list it was given. */
export const newestFirst = (rows: readonly ReferralRow[]) =>
  [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

const money = (paise: string | null) => (paise === null ? null : rupees(paise));

/** The page's one line: what a referral is worth now (G6), when the programme says. */
export function referralLede(view: Pick<ReferralView, 'kind' | 'terms'>, locale: Locale): string {
  const say = t(locale);
  const { rewardPaise, qualifyingOrderPaise, points } = view.terms;
  const order = money(qualifyingOrderPaise);
  if (view.kind === 'trade') {
    return points === null ? say('ledeTrade') : say('ledeTradePoints', { points });
  }
  if (rewardPaise === null) return order ? say('ledeCouponMin', { order }) : say('ledeCoupon');
  const reward = rupees(rewardPaise);
  return order ? say('ledeRewardMin', { order, reward }) : say('ledeReward', { reward });
}

/** The terms in plain words, one step to a line. */
export function referralTermsLines(
  view: Pick<ReferralView, 'kind' | 'terms'>,
  locale: Locale,
  /** `growth.referrals.claim_window_days` in force. */
  days = PUBLIC_SETTING_DEFAULTS.referralDays,
): string[] {
  const say = t(locale);
  const { rewardPaise, minOrderPaise, points, qualifyingOrderPaise } = view.terms;
  const order = money(qualifyingOrderPaise);
  const first = (kind: 'trade' | 'customer') =>
    order ? say('firstCountsMin', { kind, order }) : say('firstCounts', { kind });
  if (view.kind === 'trade') {
    return [
      say('termsTradeShare', { days }),
      first('trade'),
      points === null ? say('termsTradeBoth') : say('termsTradeEach', { points }),
      say('termsTradePoints'),
    ];
  }
  const minimum = money(minOrderPaise);
  const reward = rewardPaise === null ? null : rupees(rewardPaise);
  return [
    say('termsShare', { days }),
    first('customer'),
    reward === null
      ? say('termsCoupon')
      : minimum
        ? say('termsCouponRewardMin', { reward, minimum })
        : say('termsCouponReward', { reward }),
    say('termsMessage'),
    say('termsRewards'),
  ];
}

/**
 * The link to share: the site with `?ref=CODE`, which the middleware keeps until sign-in. A trade
 * code goes to the Trade page, where the business enters it.
 */
export function referralLink(siteUrl: string, code: string, kind: ReferralKind): string {
  const url = new URL(kind === 'trade' ? TRADE_PAGE : '/', siteUrl);
  url.searchParams.set('ref', code);
  return url.toString();
}

/** The message to send with the link, in the platform's own name. */
export function shareMessage(input: {
  brand: string;
  code: string;
  link: string;
  view: Pick<ReferralView, 'kind' | 'terms'>;
  locale: Locale;
}): string {
  const { brand, code, link, view } = input;
  const say = t(input.locale);
  const { rewardPaise, qualifyingOrderPaise, points } = view.terms;
  if (view.kind === 'trade') {
    return points === null
      ? say('shareTrade', { brand, code, link })
      : say('shareTradePoints', { brand, code, points, link });
  }
  if (rewardPaise === null) return say('shareJoin', { brand, code, link });
  const order = money(qualifyingOrderPaise);
  const reward = rupees(rewardPaise);
  return order
    ? say('shareJoinRewardMin', { brand, code, order, reward, link })
    : say('shareJoinReward', { brand, code, reward, link });
}

/** WhatsApp's share link for a message (it opens the app, or WhatsApp Web, to pick a chat). */
export const whatsAppLink = (message: string) =>
  `https://wa.me/?text=${encodeURIComponent(message)}`;
