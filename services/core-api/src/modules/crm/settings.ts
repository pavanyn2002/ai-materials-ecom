// CRM's settings (docs/design/configuration.md §10 S3): the lead SLA clock (business hours and the
// first response) and how far ahead a follow-up may be set. The constants stay the shipped
// defaults (C10); the picklists stay code, as their codes are stored on leads.
import { defineSetting, duration, hourOfDay, type SettingsReader } from '../settings';
import {
  BUSINESS_HOURS,
  FIRST_RESPONSE_MINUTES,
  FOLLOW_UP_MAX_DAYS,
  type BusinessHours,
} from './rules';

const common = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'crm:admin',
  scopes: ['default'],
  public: false,
} as const;

export const OPEN_HOUR = defineSetting({
  ...common,
  key: 'crm.business_hours.open_hour_ist',
  // Public: web's lead form promises the call within these (R2-74).
  public: true,
  type: hourOfDay(),
  unit: 'hourOfDay',
  default: BUSINESS_HOURS.open / 60,
  tags: ['sla'],
  group: 'CRM › Lead response',
  label: 'Business hours open',
  help: 'The hour (IST) the lead response clock starts each day.',
});

export const CLOSE_HOUR = defineSetting({
  ...common,
  key: 'crm.business_hours.close_hour_ist',
  // Public: web's lead form promises the call within these (R2-74).
  public: true,
  type: hourOfDay(),
  unit: 'hourOfDay',
  default: BUSINESS_HOURS.close / 60,
  tags: ['sla'],
  group: 'CRM › Lead response',
  label: 'Business hours close',
  help: 'The hour (IST) the lead response clock stops; after the opening hour, or the shipped hours apply.',
});

export const FIRST_RESPONSE = defineSetting({
  ...common,
  key: 'crm.leads.first_response_minutes',
  // Public: web's lead form promises the call within these (R2-74).
  public: true,
  type: duration('minutes', { min: 1, max: 24 * 60 }),
  unit: 'minutes',
  default: FIRST_RESPONSE_MINUTES,
  tags: ['sla'],
  group: 'CRM › Lead response',
  label: 'First response within',
  help: 'Business minutes from a new lead to its first response.',
});

export const FOLLOW_UP_DAYS = defineSetting({
  ...common,
  key: 'crm.follow_ups.max_days',
  type: duration('days', { min: 1, max: 365 }),
  unit: 'days',
  default: FOLLOW_UP_MAX_DAYS,
  group: 'CRM › Follow-ups',
  label: 'Follow-ups set up to',
  help: 'How far ahead a follow-up may be set.',
});

export const crmSettings = [OPEN_HOUR, CLOSE_HOUR, FIRST_RESPONSE, FOLLOW_UP_DAYS];

/** The business hours in force; the shipped ones while the two hours do not make a day. */
export function businessHoursOf(settings: SettingsReader): BusinessHours {
  const open = settings.at(OPEN_HOUR) * 60;
  const close = settings.at(CLOSE_HOUR) * 60;
  return open < close ? { open, close } : BUSINESS_HOURS;
}
