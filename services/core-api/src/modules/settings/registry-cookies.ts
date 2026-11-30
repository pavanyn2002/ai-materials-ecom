// The cookies the apps set, as the privacy notice states them (docs/design/configuration.md §10
// S3, C7): their lifetimes are public settings `web` and Pro read from `GET /v1/settings/public`.
// Bound to the privacy notice, so a change is dated, needs two people and moves the notice's
// version. Each default is the lifetime the cookie had before it was a setting (C10).
import { defineSetting } from './registry';
import { duration } from './types';

const cookie = {
  kind: 'commercial',
  timing: 'dated',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default'],
  public: true,
  policy: 'privacy',
  unit: 'days',
  group: 'Privacy › Cookies',
} as const;

/** `brand_attr` (`@platform/attribution`): the campaign or page that brought a visitor. */
export const ATTRIBUTION_COOKIE_DAYS = defineSetting({
  ...cookie,
  key: 'privacy.cookies.attribution_days',
  type: duration('days', { min: 1, max: 180 }),
  default: 90,
  label: 'Campaign cookie kept',
  help: 'Days the site remembers which campaign or page brought a visitor (brand_attr), so an enquiry goes to the right team. Stated in the privacy notice.',
});

/** `web_ref` and Pro's `pro_referral`: a referral link's code, until sign-in or set-up uses it. */
export const REFERRAL_COOKIE_DAYS = defineSetting({
  ...cookie,
  key: 'privacy.cookies.referral_days',
  type: duration('days', { min: 1, max: 90 }),
  default: 7,
  label: 'Referral code cookie kept',
  help: 'Days the site (web_ref) and Pro (pro_referral) keep the code a referral link brought, until sign-in or setting up a business uses it. Growth decides whether the code still counts. Stated in the privacy notice.',
});

export const cookieSettings = [ATTRIBUTION_COOKIE_DAYS, REFERRAL_COOKIE_DAYS];
