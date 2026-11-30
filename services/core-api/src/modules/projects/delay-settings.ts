// Delay visibility's and delay terms' settings (docs/design/delay-terms.md §7): the alerts' switch
// and threshold per business (on: they move no money), and the delay term's switch and bounds,
// off until the owner's lawyer and CA review it (a money and contract term, two people).
import {
  boolean,
  bps,
  defineSetting,
  int,
  type SettingDefinition,
  type SettingsReader,
  type SettingType,
} from '../settings';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'label' | 'help'
>;

const ALERTS = 'Projects › Delay alerts';
const TERMS = 'Projects › Delay terms';
const PER_BUSINESS = ['default', 'party'] as const;

/** A behaviour Ops change alone, in force once saved, for all or per business. */
const behaviour = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'config:manage',
    public: false,
    scopes: PER_BUSINESS,
    group: ALERTS,
    ...d,
  });

/** A money or contract term: two people decide it (Phase FN). */
const term = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'two',
    edit: 'config:manage',
    public: false,
    scopes: PER_BUSINESS,
    group: TERMS,
    ...d,
  });

export const DELAY_ALERTS_ENABLED = behaviour({
  key: 'projects.delay_alerts.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  label: 'The customer and the business are told when a schedule slips',
  // Owner to confirm the default.
  help: 'On: once a day a contracted project with a baseline is checked; when its forecast slips past the threshold (and each further threshold) the customer and the business are told and Ops list it. Needs the business’s schedule on. Per business, scope party:<vendor org id>.',
});

export const DELAY_ALERTS_SLIP_DAYS = behaviour({
  key: 'projects.delay_alerts.slip_days',
  type: int({ min: 1, max: 60 }),
  unit: 'days',
  default: 5,
  label: 'Working days of slip before an alert',
  // Owner to confirm the default.
  help: 'The forecast finish this many working days or more behind the baseline is alerted, and again at each further multiple.',
});

export const DELAY_TERMS_ENABLED = term({
  key: 'projects.delay_terms.enabled',
  type: boolean(),
  unit: 'flag',
  default: false,
  label: 'A business may agree a completion date with a delay credit',
  help: 'On: the business proposes an agreed completion date and a credit a week late, the customer agrees, accepted hold-ups move the date, and the credit is refunded from the handover’s hold when it is completed late. Off until the owner’s lawyer and CA review the term. Per business, scope party:<vendor org id>. Two people decide it.',
});

export const DELAY_TERMS_MAX_WEEKLY_BPS = term({
  key: 'projects.delay_terms.max_weekly_bps',
  type: bps({ min: 1, max: 500 }),
  unit: 'bps',
  default: 50,
  label: 'Largest delay credit a week',
  help: 'The most a term may credit for each full week late, as a share of the contract value (50 = 0.5%). Lawyer and CA to confirm.',
});

export const DELAY_TERMS_MAX_CAP_BPS = term({
  key: 'projects.delay_terms.max_cap_bps',
  type: bps({ min: 1, max: 2_000 }),
  unit: 'bps',
  default: 500,
  label: 'Largest total delay credit',
  help: 'The most a term may credit in all, as a share of the contract value (500 = 5%); never more than the handover’s hold. Lawyer and CA to confirm.',
});

export const delaySettings = [
  DELAY_ALERTS_ENABLED,
  DELAY_ALERTS_SLIP_DAYS,
  DELAY_TERMS_ENABLED,
  DELAY_TERMS_MAX_WEEKLY_BPS,
  DELAY_TERMS_MAX_CAP_BPS,
] as const;

/** A business's delay settings now. */
export interface DelaySettings {
  alerts: boolean;
  slipDays: number;
  terms: boolean;
  maxWeeklyBps: number;
  maxCapBps: number;
}

export function delaySettingsOf(settings: SettingsReader, orgId: string, at: Date): DelaySettings {
  const party = `party:${orgId}`;
  return {
    alerts: settings.at(DELAY_ALERTS_ENABLED, at, party),
    slipDays: settings.at(DELAY_ALERTS_SLIP_DAYS, at, party),
    terms: settings.at(DELAY_TERMS_ENABLED, at, party),
    maxWeeklyBps: settings.at(DELAY_TERMS_MAX_WEEKLY_BPS, at, party),
    maxCapBps: settings.at(DELAY_TERMS_MAX_CAP_BPS, at, party),
  };
}
