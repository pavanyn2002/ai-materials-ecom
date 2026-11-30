// Sponsored placement's limits (docs/design/adaptability.md §7, D-ADAPT-13; sponsored-placement.md
// D32): the least bid per click, a campaign's daily budget range and its offers. The registry's
// range is the company's; the database keeps only the ceilings (a bid above zero and at most
// ₹1,000, a budget of ₹1 to ₹10,00,000, 1 to 100 offers).
import { defineGroup, defineSetting, int, paise } from '../settings';
import {
  CAMPAIGN_OFFERS_CEILING,
  DAILY_BUDGET_CEILING_PAISE,
  MAX_BID_PAISE,
  MAX_CAMPAIGN_OFFERS,
  MAX_DAILY_BUDGET_PAISE,
  MIN_BID_PAISE,
} from './rules';

/** ₹1, the least daily budget the database takes. */
const BUDGET_FLOOR_PAISE = 100;

const common = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'ads:manage',
  scopes: ['default'],
  public: true,
  group: 'Sponsored placement › Campaigns',
} as const;

export const ADS_MIN_BID = defineSetting({
  ...common,
  key: 'ads.bids.min_paise',
  // A price sellers pay (D32's ₹2): dated, so a campaign's bids and the clicks agree on it.
  timing: 'dated',
  approval: 'two',
  type: paise({ min: 1, max: Number(MAX_BID_PAISE) }),
  unit: 'paise',
  default: Number(MIN_BID_PAISE),
  label: 'Least bid per click',
  help: 'The least a seller may bid for a click, and the least a campaign must have left in its day to keep serving.',
});

export const ADS_MIN_DAILY_BUDGET = defineSetting({
  ...common,
  key: 'ads.campaigns.min_daily_budget_paise',
  type: paise({ min: BUDGET_FLOOR_PAISE, max: Number(DAILY_BUDGET_CEILING_PAISE) }),
  unit: 'paise',
  default: Number(MIN_BID_PAISE),
  label: 'Least daily budget',
  help: 'The least a campaign may spend a day; it is also never below its highest bid.',
});

export const ADS_MAX_DAILY_BUDGET = defineSetting({
  ...common,
  key: 'ads.campaigns.max_daily_budget_paise',
  type: paise({ min: BUDGET_FLOOR_PAISE, max: Number(DAILY_BUDGET_CEILING_PAISE) }),
  unit: 'paise',
  default: Number(MAX_DAILY_BUDGET_PAISE),
  label: 'Most daily budget',
  help: 'The most a campaign may spend a day; at most ₹10,00,000.',
});

export const ADS_MAX_OFFERS = defineSetting({
  ...common,
  key: 'ads.campaigns.max_offers',
  type: int({ min: 1, max: CAMPAIGN_OFFERS_CEILING }),
  unit: 'count',
  default: MAX_CAMPAIGN_OFFERS,
  label: 'Offers per campaign',
  help: `The most of a seller's offers one campaign advertises; at most ${CAMPAIGN_OFFERS_CEILING}.`,
});

export const adsSettings = [
  ADS_MIN_BID,
  ADS_MIN_DAILY_BUDGET,
  ADS_MAX_DAILY_BUDGET,
  ADS_MAX_OFFERS,
] as const;

/** A campaign's least daily budget is never above its most. */
export const adsSettingGroups = [
  defineGroup({
    keys: [ADS_MIN_DAILY_BUDGET, ADS_MAX_DAILY_BUDGET],
    check: (values) =>
      (values[ADS_MIN_DAILY_BUDGET.key] as number) > (values[ADS_MAX_DAILY_BUDGET.key] as number)
        ? ['the least daily budget is above the most']
        : [],
  }),
];
