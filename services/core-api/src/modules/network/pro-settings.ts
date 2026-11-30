// The Pro plan's settings (docs/design/pro-subscription.md §2, D33): the monthly price Ops set (none
// in code: 0 means not on sale), the trial's length, the grace while the aggregator retries a
// charge, and each plan's team seats. Ops save them together on their plan page (S3 wrapper).
import { defineSetting, duration, int, paise } from '../settings';

const PLAN = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'network:manage',
  scopes: ['default'],
  public: false,
  group: 'Network › Pro plan',
} as const;

/** Identity's team cap (pro-team.md T2): no plan gives more seats. */
export const TEAM_CAP = 25;

export const PRO_PRICE = defineSetting({
  ...PLAN,
  key: 'network.pro.monthly_price_paise',
  // Up to ₹1 lakh a month; 0 means Pro is not on sale (the trial stays open).
  type: paise({ min: 0, max: 10_000_000 }),
  unit: 'paise',
  default: 0,
  label: 'Pro: price a month (before GST)',
  help: 'The taxable monthly price of Pro; GST on the platform’s fees is added. 0 means not on sale. A new price applies to subscriptions started after it.',
});

export const PRO_TRIAL_DAYS = defineSetting({
  ...PLAN,
  key: 'network.pro.trial_days',
  type: duration('days', { min: 1, max: 90 }),
  unit: 'days',
  default: 30,
  label: 'Pro: trial',
  help: 'Days of Pro a business may try once, with no payment details.',
});

export const PRO_GRACE_DAYS = defineSetting({
  ...PLAN,
  key: 'network.pro.grace_days',
  type: duration('days', { min: 0, max: 14 }),
  unit: 'days',
  default: 3,
  label: 'Pro: grace after a period',
  help: 'Days Pro stays on after a trial or a paid month ends while the aggregator retries the charge.',
});

export const FREE_SEATS = defineSetting({
  ...PLAN,
  key: 'network.free.team_seats',
  type: int({ min: 1, max: TEAM_CAP }),
  unit: 'count',
  default: 2,
  label: 'Free: team seats',
  help: 'Active members and live invitations together on the Free plan (seats beyond 2 are Pro).',
});

export const PRO_SEATS = defineSetting({
  ...PLAN,
  key: 'network.pro.team_seats',
  type: int({ min: 1, max: TEAM_CAP }),
  unit: 'count',
  default: TEAM_CAP,
  label: 'Pro: team seats',
  help: 'Active members and live invitations together on Pro; never above the team cap.',
});

export const proPlanSettings = [
  PRO_PRICE,
  PRO_TRIAL_DAYS,
  PRO_GRACE_DAYS,
  FREE_SEATS,
  PRO_SEATS,
] as const;
