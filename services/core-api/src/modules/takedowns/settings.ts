// Takedown settings (docs/design/intermediary-takedowns.md §7): the IT Rules 2021's clocks and the
// evidence's retention. Statutory, dated and decided by two people: an order keeps the hours in
// force when it was received (T1). The values are an engineering reading: CA/lawyer to confirm.
import { defineSetting, duration, type SettingsReader } from '../settings';
import { CLOCK_OF, COMPLAINT_HOURS, ORDER_HOURS, RETAIN_DAYS, type TakedownKind } from './rules';

const statutory = {
  kind: 'statutory',
  timing: 'dated',
  approval: 'two',
  edit: 'support:manage',
  scopes: ['default'],
  public: false,
  group: 'Support › Takedown orders',
} as const;

export const ORDER_HOURS_SETTING = defineSetting({
  ...statutory,
  key: 'takedowns.deadlines.order_hours',
  type: duration('hours', { min: 1, max: ORDER_HOURS }),
  unit: 'hours',
  default: ORDER_HOURS,
  label: 'Court and government orders acted on within',
  help: 'Hours from receiving a court order or a government notice to removing or disabling the content; IT Rules 2021 r.3(1)(d) allows at most 36. CA/lawyer to confirm.',
});

export const COMPLAINT_HOURS_SETTING = defineSetting({
  ...statutory,
  key: 'takedowns.deadlines.complaint_hours',
  type: duration('hours', { min: 1, max: COMPLAINT_HOURS }),
  unit: 'hours',
  default: COMPLAINT_HOURS,
  label: 'Complaints about intimate images or impersonation acted on within',
  help: 'Hours from receiving a person’s complaint to removing or disabling the content; IT Rules 2021 r.3(2)(b) allows at most 24. CA/lawyer to confirm.',
});

export const RETAIN_DAYS_SETTING = defineSetting({
  ...statutory,
  key: 'takedowns.evidence.retain_days',
  type: duration('days', { min: RETAIN_DAYS, max: 3650 }),
  unit: 'days',
  default: RETAIN_DAYS,
  label: 'Removed content kept as evidence for',
  help: 'Days after the reply that the removed content, the requester and the order’s details are kept, then erased; IT Rules 2021 r.3(1)(g) asks for at least 180. CA/lawyer to confirm.',
});

export const takedownSettings = [ORDER_HOURS_SETTING, COMPLAINT_HOURS_SETTING, RETAIN_DAYS_SETTING];

/** T1: the hours a kind's clock allows, as in force at `at` (the order's receipt). */
export const hoursFor = (settings: SettingsReader, kind: TakedownKind, at: Date): number =>
  CLOCK_OF[kind] === 'order'
    ? settings.at(ORDER_HOURS_SETTING, at)
    : settings.at(COMPLAINT_HOURS_SETTING, at);
