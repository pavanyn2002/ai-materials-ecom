// Scheduling's settings (docs/design/configuration.md §10 S3): each booking type's buffer, notice,
// horizon, cancellation cutoff and video, and the consultation cap. `TYPES` stays the shipped
// default (C10); the lengths and who serves each type stay code. The cutoffs are published in the
// terms (C7), so they are dated, and a booking keeps the cutoff in force when it was made (C3).
import { boolean, defineSetting, duration, int, type SettingsReader } from '../settings';
import { BOOKING_TYPES, TYPES, type BookingType, type TypeRules } from './rules';

const NAMES: Record<BookingType, string> = {
  consult: 'Consultations',
  site_visit: 'Site visits',
  quick_job: 'Quick jobs',
  viewing: 'Viewings',
};

const common = (type: BookingType) =>
  ({
    kind: 'commercial',
    edit: 'config:manage',
    scopes: ['default'],
    public: true,
    group: `Bookings › ${NAMES[type]}`,
  }) as const;

const settingsOf = (type: BookingType) => ({
  buffer: defineSetting({
    ...common(type),
    key: `scheduling.types.${type}.buffer_minutes`,
    type: duration('minutes', { min: 0, max: 240 }),
    unit: 'minutes',
    default: TYPES[type].bufferMinutes,
    timing: 'immediate',
    approval: 'one',
    label: 'Travel buffer',
    help: 'Minutes kept free before and after each booking.',
  }),
  notice: defineSetting({
    ...common(type),
    key: `scheduling.types.${type}.notice_minutes`,
    type: duration('minutes', { min: 0, max: 7 * 24 * 60 }),
    unit: 'minutes',
    default: TYPES[type].noticeMinutes,
    timing: 'immediate',
    approval: 'one',
    label: 'Booked at least this far ahead',
    help: 'Minutes from now before the first slot offered.',
  }),
  horizon: defineSetting({
    ...common(type),
    key: `scheduling.types.${type}.horizon_days`,
    type: duration('days', { min: 1, max: 90 }),
    unit: 'days',
    default: TYPES[type].horizonDays,
    timing: 'immediate',
    approval: 'one',
    label: 'Booked at most this far ahead',
    help: 'Days ahead within which slots are offered.',
  }),
  cutoff: defineSetting({
    ...common(type),
    key: `scheduling.types.${type}.cutoff_minutes`,
    type: duration('minutes', { min: 0, max: 7 * 24 * 60 }),
    unit: 'minutes',
    default: TYPES[type].cutoffMinutes,
    timing: 'dated',
    approval: 'two',
    policy: 'terms',
    label: 'Changes close before the start',
    help: 'Minutes before the start after which a customer or vendor can no longer cancel or move it. A booking keeps the cutoff in force when it was made. Published in the terms.',
  }),
  video: defineSetting({
    ...common(type),
    key: `scheduling.types.${type}.video`,
    type: boolean(),
    unit: 'flag',
    default: TYPES[type].video,
    timing: 'immediate',
    approval: 'one',
    label: 'Held as a video call',
    help: 'Whether the booking gets a Google Meet link and calendar invites.',
  }),
});

export const TYPE_SETTINGS = Object.fromEntries(
  BOOKING_TYPES.map((type) => [type, settingsOf(type)]),
) as Record<BookingType, ReturnType<typeof settingsOf>>;

export const UPCOMING_CONSULTS = defineSetting({
  key: 'scheduling.consult.max_upcoming',
  type: int({ min: 1, max: 20 }),
  unit: 'count',
  // The abuse limit of scheduling.md.
  default: 3,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'config:manage',
  scopes: ['default'],
  public: true,
  group: 'Bookings › Consultations',
  label: 'Upcoming consultations per customer',
  help: 'How many consultations one customer may hold booked at once.',
});

export const schedulingSettings = [
  ...BOOKING_TYPES.flatMap((type) => Object.values(TYPE_SETTINGS[type])),
  UPCOMING_CONSULTS,
];

/** A type's rules with its settings: the cutoff as at `at` (a booking's creation), else now. */
export const typeRulesOf =
  (settings: SettingsReader) =>
  (type: BookingType, at?: Date): TypeRules => {
    const s = TYPE_SETTINGS[type];
    return {
      ...TYPES[type],
      bufferMinutes: settings.at(s.buffer),
      noticeMinutes: settings.at(s.notice),
      horizonDays: settings.at(s.horizon),
      cutoffMinutes: settings.at(s.cutoff, at),
      video: settings.at(s.video),
    };
  };
