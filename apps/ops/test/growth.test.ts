// Referrals and the programme as Ops run them (growth.md §2 to §4, G6): words, the views with
// flagged ones first, the decisions each state allows, where the ids open, what the programme
// gives, and its form read as core-api takes it, with the code of what is wrong otherwise.
import { describe, expect, it } from 'vitest';
import {
  canApprove,
  canVoid,
  DECISION_NOTICE,
  FIELD_GROUPS,
  FIELD_WORDS,
  flagText,
  isView,
  KINDS,
  needsReview,
  parseProgramme,
  PROGRAMME_FIELDS,
  programmeError,
  programmeFacts,
  programmeSummary,
  programmeValues,
  programmeVersionOf,
  reasonOf,
  refOf,
  referralError,
  rewardsOf,
  STATUSES,
  statusOf,
  versionText,
  viewOf,
  viewRows,
  VIEWS,
  type Programme,
  type Referral,
} from '../src/lib/growth';
import { errorText, noticeText } from '../src/lib/messages';

const id = (prefix: string, digit: string) => `${prefix}_${digit.repeat(26)}`;
const USER = id('usr', '1');
const FRIEND = id('usr', '2');
const ORG = id('org', '3');
const ORDER = id('mto', '4');
const COUPON = id('prm', '5');
const COUPON2 = id('prm', '6');
const GENERIC = 'That did not work; try again.';

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.append(name, value);
  return data;
};

const referral = (over: Partial<Referral> = {}): Referral => ({
  id: id('rfl', '7'),
  kind: 'customer',
  status: 'attributed',
  createdAt: '2026-10-18T05:00:00.000Z',
  updatedAt: '2026-10-18T05:00:00.000Z',
  referrerUserId: USER,
  referrerOrgId: null,
  referredUserId: FRIEND,
  referredOrgId: null,
  qualifiedBy: null,
  referrerCouponId: null,
  referredCouponId: null,
  flag: null,
  voidReason: null,
  version: 1,
  ...over,
});

/** Q1's defaults, as core-api sends them before the programme is first saved. */
const DEFAULTS: Programme = {
  version: 0,
  customerRewardPaise: '25000',
  customerMinOrderPaise: '200000',
  vendorRewardPaise: '100000',
  vendorMinOrderPaise: '500000',
  tradeReferralPoints: 250,
  earnPointsPer100: 1,
  pointValuePaise: '100',
  pointsExpiryMonths: 12,
  minRedeemPoints: 100,
};

const typed = {
  customerReward: '₹300',
  customerMinOrder: '2,500',
  vendorReward: '1000',
  vendorMinOrder: '0',
  tradeReferralPoints: '1,000',
  earnPointsPer100: '2',
  pointValue: '0.50',
  pointsExpiryMonths: '18',
  minRedeemPoints: '200',
};

describe('words', () => {
  it('names every kind and state', () => {
    expect(KINDS.trade).toBe('Trade account');
    expect(STATUSES.attributed).toEqual({ label: 'Code used', tone: 'info' });
    expect(STATUSES.qualified.tone).toBe('warning');
    expect(STATUSES.rewarded.tone).toBe('success');
  });

  it('says why a referral was flagged, even for a flag it does not know', () => {
    expect(flagText('MANY_REFERRALS')).toMatch(/review threshold for rewards in its window/);
    expect(flagText('NEW_RULE')).toBe('Flagged (NEW_RULE): check it before any reward.');
    expect(flagText('constructor')).toBe('Flagged (constructor): check it before any reward.');
  });

  it('calls the defaults what they are', () => {
    expect(versionText(0)).toBe('The defaults, never saved');
    expect(versionText(3)).toBe('Version 3');
  });
});

describe('decisions (§3)', () => {
  it('flags only a qualified referral core-api held back', () => {
    expect(needsReview({ status: 'qualified', flag: 'MANY_REFERRALS' })).toBe(true);
    expect(needsReview({ status: 'qualified', flag: null })).toBe(false);
    expect(needsReview({ status: 'void', flag: 'MANY_REFERRALS' })).toBe(false);
  });

  it('voids one not yet rewarded, and approves a qualified one', () => {
    expect(canVoid('attributed')).toBe(true);
    expect(canVoid('qualified')).toBe(true);
    expect(canVoid('rewarded')).toBe(false);
    expect(canVoid('void')).toBe(false);
    expect(canApprove('qualified')).toBe(true);
    expect(canApprove('attributed')).toBe(false);
    expect(canApprove('rewarded')).toBe(false);
  });

  it('takes a reason of 3 to 500 characters', () => {
    expect(reasonOf(form({ reason: '  Same household  ' }))).toBe('Same household');
    expect(reasonOf(form({ reason: 'no' }))).toBeNull();
    expect(reasonOf(form({ reason: 'x'.repeat(501) }))).toBeNull();
    expect(reasonOf(form({}))).toBeNull();
  });

  it('says what each decision did, and words the refusals', () => {
    for (const notice of Object.values(DECISION_NOTICE)) expect(noticeText(notice)).toBeDefined();
    expect(noticeText('programme_saved')).toMatch(/new version/);
    expect(referralError('INVALID_TRANSITION')).toBe('referral_state');
    expect(referralError('NOT_FOUND')).toBe('NOT_FOUND');
    expect(programmeError('STALE')).toBe('programme_stale');
    expect(programmeError('FORBIDDEN')).toBe('FORBIDDEN');
    for (const code of [
      'referral_state',
      'referral_reason',
      'programme_stale',
      'growth_forbidden',
    ]) {
      expect(errorText(code)).not.toBe(GENERIC);
    }
  });
});

describe('the views', () => {
  it('reads a view from the link, every referral otherwise', () => {
    expect(VIEWS.map((v) => v.key)).toEqual([
      'all',
      'flagged',
      'attributed',
      'qualified',
      'rewarded',
      'void',
    ]);
    expect(isView('flagged')).toBe(true);
    expect(isView('pending')).toBe(false);
    expect(viewOf('void')).toBe('void');
    expect(viewOf('<script>')).toBe('all');
    expect(viewOf(undefined)).toBe('all');
  });

  it('asks core-api for the state a view filters on', () => {
    expect(statusOf('all')).toBeUndefined();
    expect(statusOf('flagged')).toBe('qualified');
    expect(statusOf('rewarded')).toBe('rewarded');
  });

  it('puts flagged ones first, each part newest first as sent', () => {
    const newest = referral({ id: id('rfl', 'A') });
    const flagged = referral({ id: id('rfl', 'B'), status: 'qualified', flag: 'MANY_REFERRALS' });
    const older = referral({ id: id('rfl', 'C'), status: 'rewarded' });
    const oldestFlagged = referral({
      id: id('rfl', 'D'),
      status: 'qualified',
      flag: 'MANY_REFERRALS',
    });
    const all = [newest, flagged, older, oldestFlagged];
    expect(viewRows('all', all).map((r) => r.id)).toEqual([
      flagged.id,
      oldestFlagged.id,
      newest.id,
      older.id,
    ]);
    const qualified = [flagged, referral({ status: 'qualified' })];
    expect(viewRows('flagged', qualified)).toEqual([flagged]);
    expect(viewRows('qualified', qualified)).toHaveLength(2);
  });
});

describe('where its ids open', () => {
  const everything = [
    'users:read',
    'network:read',
    'commerce:read',
    'projects:read',
    'pricing:read',
  ];

  it('links each id to its Ops page for staff who may open it', () => {
    expect(refOf(USER, everything)).toEqual({
      id: USER,
      label: 'Person',
      href: `/search?q=${USER}`,
    });
    expect(refOf(ORG, ['orgs:read']).href).toBe(`/search?q=${ORG}`);
    expect(refOf(ORDER, everything)).toEqual({
      id: ORDER,
      label: 'Marketplace order',
      href: `/marketplace/orders/${ORDER}`,
    });
    expect(refOf(id('qjb', '8'), everything).href).toBe(`/search?q=${id('qjb', '8')}`);
    expect(refOf(COUPON, everything).href).toBe(`/admin/promotions/${COUPON}`);
  });

  it('shows the id alone without the permission, a page, or a known prefix', () => {
    expect(refOf(ORDER, ['users:read'])).toEqual({
      id: ORDER,
      label: 'Marketplace order',
      href: null,
    });
    expect(refOf(id('pms', '9'), everything)).toEqual({
      id: id('pms', '9'),
      label: 'Milestone',
      href: null,
    });
    expect(refOf(id('abc', '1'), everything)).toEqual({
      id: id('abc', '1'),
      label: 'Reference',
      href: null,
    });
    expect(refOf('usr_../../admin', everything).href).toBeNull();
  });
});

describe('what a referral gave', () => {
  it('lists the coupons it made, and trade points once rewarded', () => {
    expect(
      rewardsOf(
        referral({ status: 'rewarded', referrerCouponId: COUPON, referredCouponId: COUPON2 }),
      ),
    ).toEqual([
      { label: 'Referrer’s coupon', couponId: COUPON },
      { label: 'Referred’s coupon', couponId: COUPON2 },
    ]);
    expect(
      rewardsOf(referral({ kind: 'vendor', status: 'rewarded', referrerCouponId: COUPON })),
    ).toEqual([{ label: 'Referrer’s coupon', couponId: COUPON }]);
    expect(rewardsOf(referral({ kind: 'trade', status: 'rewarded' }))).toEqual([
      { label: 'Points to both trade accounts', couponId: null },
    ]);
    expect(rewardsOf(referral({ kind: 'trade', status: 'qualified' }))).toEqual([]);
    expect(rewardsOf(referral())).toEqual([]);
  });
});

describe('the programme in words', () => {
  it('words and groups every field once', () => {
    const grouped = FIELD_GROUPS.flatMap((g) => g.fields);
    expect([...grouped].sort()).toEqual([...PROGRAMME_FIELDS].sort());
    for (const name of PROGRAMME_FIELDS) expect(FIELD_WORDS[name].label).not.toBe('');
  });

  it('fills the form with rupees, points and months', () => {
    expect(programmeValues(DEFAULTS)).toEqual({
      customerReward: '250',
      customerMinOrder: '2000',
      vendorReward: '1000',
      vendorMinOrder: '5000',
      tradeReferralPoints: '250',
      earnPointsPer100: '1',
      pointValue: '1',
      pointsExpiryMonths: '12',
      minRedeemPoints: '100',
    });
  });

  it('reads each value for staff who only see it', () => {
    expect(programmeFacts(DEFAULTS)).toEqual({
      customerReward: '₹250',
      customerMinOrder: '₹2,000',
      vendorReward: '₹1,000',
      vendorMinOrder: '₹5,000',
      tradeReferralPoints: '250 points',
      earnPointsPer100: '1 point',
      pointValue: '₹1',
      pointsExpiryMonths: '12 months',
      minRedeemPoints: '100 points',
    });
    const none = programmeFacts({
      ...DEFAULTS,
      customerMinOrderPaise: '0',
      vendorMinOrderPaise: '0',
      pointsExpiryMonths: 1,
      tradeReferralPoints: 100_000,
    });
    expect(none).toMatchObject({
      customerMinOrder: 'None',
      vendorMinOrder: 'None',
      pointsExpiryMonths: '1 month',
      tradeReferralPoints: '1,00,000 points',
    });
  });

  it('says what customers, vendors and trade accounts get', () => {
    expect(programmeSummary(DEFAULTS)).toEqual([
      'A customer and the friend they refer each get a ₹250 coupon on a cart of at least ₹2,000, once the friend’s first marketplace order of ₹2,000 or more is released to its sellers.',
      'A vendor who refers another vendor gets a ₹1,000 materials coupon on a cart of at least ₹5,000, once the new vendor’s first milestone or quick job is paid out.',
      'A trade account that refers another, and the account it refers, each get 250 points once the new account’s first marketplace order of ₹2,000 or more is released.',
      'Trade accounts earn 1 point per ₹100 of goods they pay for and keep: about 1% back.',
      'Each point takes ₹1 off a later order, within the share of its goods set in Settings › Growth; points expire 12 months after they are earned, and at least 100 points are redeemed at once.',
    ]);
  });

  it('says so when a part gives nothing or needs no minimum', () => {
    const sentences = programmeSummary({
      ...DEFAULTS,
      customerMinOrderPaise: '0',
      vendorMinOrderPaise: '0',
      tradeReferralPoints: 0,
      earnPointsPer100: 0,
      pointValuePaise: '50',
      minRedeemPoints: 1,
    });
    expect(sentences[0]).toBe(
      'A customer and the friend they refer each get a ₹250 coupon, once the friend’s first marketplace order is released to its sellers.',
    );
    expect(sentences[1]).toBe(
      'A vendor who refers another vendor gets a ₹1,000 materials coupon, once the new vendor’s first milestone or quick job is paid out.',
    );
    expect(sentences[2]).toBe('A trade account that refers another gets no points.');
    expect(sentences[3]).toBe('Trade accounts earn no points on their orders.');
    expect(sentences[4]).toMatch(/takes ₹0.50 off .* at least 1 point is redeemed at once\.$/);
    expect(programmeSummary({ ...DEFAULTS, earnPointsPer100: 3, pointValuePaise: '25' })[3]).toBe(
      'Trade accounts earn 3 points per ₹100 of goods they pay for and keep: about 0.75% back.',
    );
  });
});

describe('the programme’s form', () => {
  it('reads it as core-api takes it: paise strings, whole numbers', () => {
    expect(parseProgramme(form(typed))).toEqual({
      ok: true,
      value: {
        customerRewardPaise: '30000',
        customerMinOrderPaise: '250000',
        vendorRewardPaise: '100000',
        vendorMinOrderPaise: '0',
        tradeReferralPoints: 1000,
        earnPointsPer100: 2,
        pointValuePaise: '50',
        pointsExpiryMonths: 18,
        minRedeemPoints: 200,
      },
    });
  });

  it('gives back what it was filled with', () => {
    const parsed = parseProgramme(form(programmeValues(DEFAULTS)));
    expect(parsed.ok && { ...parsed.value, version: DEFAULTS.version }).toEqual(DEFAULTS);
  });

  it('refuses the first field that is wrong, in the form’s order', () => {
    const error = (over: Record<string, string>) => {
      const parsed = parseProgramme(form({ ...typed, ...over }));
      return parsed.ok ? null : parsed.error;
    };
    expect(error({ customerReward: '0', vendorReward: 'lots' })).toBe('programme_reward');
    expect(error({ vendorReward: '' })).toBe('programme_reward');
    expect(error({ customerMinOrder: '' })).toBe('programme_minimum');
    expect(error({ vendorMinOrder: '-5' })).toBe('programme_minimum');
    expect(error({ tradeReferralPoints: '100001' })).toBe('programme_trade_points');
    expect(error({ tradeReferralPoints: '2.5' })).toBe('programme_trade_points');
    expect(error({ earnPointsPer100: '101' })).toBe('programme_earn');
    expect(error({ pointValue: '0' })).toBe('programme_point_value');
    expect(error({ pointValue: '100' })).toBe('programme_point_value');
    expect(error({ pointsExpiryMonths: '0' })).toBe('programme_expiry');
    expect(error({ pointsExpiryMonths: '61' })).toBe('programme_expiry');
    expect(error({ minRedeemPoints: '0' })).toBe('programme_min_redeem');
    expect(error({ minRedeemPoints: '10,00,001' })).toBe('programme_min_redeem');
    for (const code of [
      'programme_reward',
      'programme_minimum',
      'programme_trade_points',
      'programme_earn',
      'programme_point_value',
      'programme_expiry',
      'programme_min_redeem',
    ]) {
      expect(errorText(code)).not.toBe(GENERIC);
    }
  });

  it('takes the edges core-api allows', () => {
    const parsed = parseProgramme(
      form({
        ...typed,
        tradeReferralPoints: '0',
        earnPointsPer100: '100',
        pointValue: '99.99',
        pointsExpiryMonths: '60',
        minRedeemPoints: '10,00,000',
      }),
    );
    expect(parsed.ok && parsed.value).toMatchObject({
      tradeReferralPoints: 0,
      earnPointsPer100: 100,
      pointValuePaise: '9999',
      pointsExpiryMonths: 60,
      minRedeemPoints: 1_000_000,
    });
  });

  it('carries the version the page showed, 0 for the defaults', () => {
    expect(programmeVersionOf(form({ version: '0' }))).toBe(0);
    expect(programmeVersionOf(form({ version: '7' }))).toBe(7);
    expect(programmeVersionOf(form({ version: '-1' }))).toBeNull();
    expect(programmeVersionOf(form({}))).toBeNull();
  });
});
