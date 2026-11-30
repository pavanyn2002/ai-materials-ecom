// {Brand} Certified's policy values (docs/design/certification.md §2, D34): the pass mark, the
// attempt limit and its window, an attempt's time, how long a passed test is good for the check,
// and a badge's life. Settings, so the company running the platform changes them without a
// release; an attempt keeps its pass mark and a badge its expiry from when they were made.
import { bps, defineSetting, duration, int } from '../settings';

const CERTIFICATION = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'growth:manage',
  scopes: ['default'],
  public: false,
  group: 'Growth › Certification',
} as const;

export const PASS_MARK = defineSetting({
  ...CERTIFICATION,
  key: 'growth.certification.pass_mark_bps',
  type: bps({ min: 5_000, max: 10_000 }),
  unit: 'bps',
  default: 8_000,
  label: 'Test pass mark',
  help: 'The share of questions a test needs right to pass; an attempt keeps the mark it started under.',
});

export const ATTEMPTS_MAX = defineSetting({
  ...CERTIFICATION,
  key: 'growth.certification.attempts_max',
  type: int({ min: 1, max: 20 }),
  unit: 'count',
  default: 3,
  label: 'Attempts at a test',
  help: 'How many times a business may start one course’s test in the window below.',
});

export const ATTEMPTS_WINDOW_DAYS = defineSetting({
  ...CERTIFICATION,
  key: 'growth.certification.attempts_window_days',
  type: duration('days', { min: 1, max: 90 }),
  unit: 'days',
  default: 7,
  label: 'Attempts counted over',
  help: 'The days over which a business’s attempts at one test are counted.',
});

export const ATTEMPT_MINUTES = defineSetting({
  ...CERTIFICATION,
  key: 'growth.certification.attempt_minutes',
  type: duration('minutes', { min: 5, max: 240 }),
  unit: 'minutes',
  default: 60,
  label: 'Time to answer a test',
  help: 'Minutes from starting a test to sending the answers; later answers are refused.',
});

export const PASS_VALID_DAYS = defineSetting({
  ...CERTIFICATION,
  key: 'growth.certification.pass_valid_days',
  type: duration('days', { min: 7, max: 730 }),
  unit: 'days',
  default: 180,
  label: 'A passed test is good for',
  help: 'Days after passing in which the business asks for its practical check; later it takes the test again.',
});

export const BADGE_VALID_MONTHS = defineSetting({
  ...CERTIFICATION,
  key: 'growth.certification.badge_valid_months',
  type: int({ min: 1, max: 60 }),
  unit: 'count',
  default: 24,
  label: 'Badges last (months)',
  help: 'A badge’s life from the confirmed practical check (two years); matching stops counting it after.',
});

export const certificationSettings = [
  PASS_MARK,
  ATTEMPTS_MAX,
  ATTEMPTS_WINDOW_DAYS,
  ATTEMPT_MINUTES,
  PASS_VALID_DAYS,
  BADGE_VALID_MONTHS,
] as const;
