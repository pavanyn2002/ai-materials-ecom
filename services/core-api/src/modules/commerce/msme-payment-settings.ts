// MSME 45-day payments: their settings (docs/design/msme-payments.md §7; FG-03). The days are the
// MSMED Act's (s.15, s.2(b)) as an engineering reading: each is a setting for a CA or lawyer to
// confirm, two people to change, and none is a constant in code. Not statutory-kind keys: those
// have no default to fall back on (C6), and the cap must hold from the first boot.
import {
  boolean,
  defineGroup,
  defineSetting,
  int,
  type SettingDefinition,
  type SettingType,
} from '../settings';

const GROUP = 'Orders › MSME payments';
const CA = 'CA or lawyer to confirm.';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'label' | 'help'
>;

/** A legal limit: two people change it, Ops' configuration owners; one value for every supplier. */
const legal = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'two',
    edit: 'config:manage',
    public: false,
    scopes: ['default'],
    group: GROUP,
    ...d,
  });

export const MSME_ENABLED = legal({
  key: 'commerce.msme_payments.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  label: 'Cap the days to pay a supplier with a Udyam number',
  help: `On: a supplier that gave its Udyam number cannot give a buyer more days to pay than below, an order on its credit falls due within them, and the buyer is warned before the day. ${CA}`,
});

export const MSME_DAYS_WITH_AGREEMENT = legal({
  key: 'commerce.msme_payments.max_days_with_agreement',
  type: int({ min: 1, max: 180 }),
  unit: 'days',
  default: 45,
  label: 'Most days to pay an MSME supplier, agreed in writing',
  help: `MSMED Act 2006 s.15 proviso: a period agreed in writing never exceeds 45 days from the day the goods are accepted. Income-tax Act s.43B(h) follows it. ${CA}`,
});

export const MSME_DAYS_WITHOUT_AGREEMENT = legal({
  key: 'commerce.msme_payments.max_days_without_agreement',
  type: int({ min: 1, max: 180 }),
  unit: 'days',
  default: 15,
  label: 'Days to pay an MSME supplier with nothing agreed in writing',
  help: `MSMED Act 2006 s.2(b) and s.15: with no written agreement, the buyer pays within 15 days of accepting the goods. ${CA}`,
});

export const MSME_WARN_DAYS = legal({
  key: 'commerce.msme_payments.warn_days_before',
  type: int({ min: 0, max: 30 }),
  unit: 'days',
  default: 5,
  label: 'Days before an MSME order’s due day the buyer is warned',
  // Owner to confirm the default.
  help: 'Sent once, beside the supplier’s own reminders and even when the supplier switched those off; 0 sends no extra warning.',
});

export const msmePaymentSettings = [
  MSME_ENABLED,
  MSME_DAYS_WITH_AGREEMENT,
  MSME_DAYS_WITHOUT_AGREEMENT,
  MSME_WARN_DAYS,
] as const;

/** MP1: nothing agreed in writing never gives more days than a written agreement. */
export const msmePaymentSettingGroups = [
  defineGroup({
    keys: [MSME_DAYS_WITH_AGREEMENT, MSME_DAYS_WITHOUT_AGREEMENT],
    check: (values) =>
      (values[MSME_DAYS_WITHOUT_AGREEMENT.key] as number) >
      (values[MSME_DAYS_WITH_AGREEMENT.key] as number)
        ? ['the days without a written agreement must not be more than the days with one']
        : [],
  }),
];
