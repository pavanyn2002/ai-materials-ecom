// Breach settings (docs/design/dpdp-loose-ends.md §7): the DPDP Rules 2025 r.7 clocks. Statutory,
// dated and decided by two people: a breach keeps the hours in force when the platform became
// aware of it (B2). "Without delay" has no number in the Rules: the hours here are a working
// reading. An engineering reading, not legal advice: CA/lawyer to confirm every value.
import { defineSetting, duration, type SettingsReader } from '../settings';
import { INTIMATION_HOURS, PRINCIPAL_HOURS, REPORT_HOURS, type ClockHours } from './rules';

const statutory = {
  kind: 'statutory',
  timing: 'dated',
  approval: 'two',
  edit: 'privacy:breaches:manage',
  scopes: ['default'],
  public: false,
  group: 'Privacy › Personal-data breaches',
} as const;

export const INTIMATION_HOURS_SETTING = defineSetting({
  ...statutory,
  key: 'breaches.clocks.board_intimation_hours',
  type: duration('hours', { min: 1, max: 72 }),
  unit: 'hours',
  default: INTIMATION_HOURS,
  label: 'Intimation to the Data Protection Board within',
  help: 'Hours from becoming aware of a personal-data breach to the intimation to the Board; DPDP Rules 2025 r.7(2)(a) says "without delay", so this is our working reading. CA/lawyer to confirm.',
});

export const REPORT_HOURS_SETTING = defineSetting({
  ...statutory,
  key: 'breaches.clocks.board_report_hours',
  type: duration('hours', { min: 1, max: REPORT_HOURS }),
  unit: 'hours',
  default: REPORT_HOURS,
  label: 'Detailed report to the Board within',
  help: 'Hours from becoming aware to the detailed report to the Board; DPDP Rules 2025 r.7(2)(b) allows 72, or longer when the Board agrees in writing (recorded on the breach). CA/lawyer to confirm.',
});

export const PRINCIPAL_HOURS_SETTING = defineSetting({
  ...statutory,
  key: 'breaches.clocks.principal_notice_hours',
  type: duration('hours', { min: 1, max: 168 }),
  unit: 'hours',
  default: PRINCIPAL_HOURS,
  label: 'Notice to each person affected within',
  help: 'Hours from becoming aware to the notice to each affected data principal; DPDP Act 2023 s.8(6) and Rules 2025 r.7(1) say "without delay", so this is our working reading. CA/lawyer to confirm.',
});

export const breachSettings = [
  INTIMATION_HOURS_SETTING,
  REPORT_HOURS_SETTING,
  PRINCIPAL_HOURS_SETTING,
];

/** B2: the hours each clock allows, as in force at `at` (the moment of awareness). */
export const clockHoursAt = (settings: SettingsReader, at: Date): ClockHours => ({
  intimation: settings.at(INTIMATION_HOURS_SETTING, at),
  report: settings.at(REPORT_HOURS_SETTING, at),
  principals: settings.at(PRINCIPAL_HOURS_SETTING, at),
});
