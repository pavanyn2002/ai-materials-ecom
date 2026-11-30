// Supplier fulfilment's settings (docs/design/supplier-fulfilment.md §5; plan TD-09): every
// number of a site's facts, the unloading charge, later extras and the exception workspace. Each
// is a shipped default until someone edits it; each is for the owner to confirm.
import {
  boolean,
  bps,
  defineSetting,
  duration,
  int,
  paise,
  type SettingDefinition,
  type SettingsReader,
  type SettingType,
} from '../settings';
import {
  EXTRA_CEILING_PAISE,
  EXTRA_MAX_PAISE,
  EXTRAS_PER_ORDER,
  EXTRAS_PER_ORDER_CEILING,
  FULFILMENT_CHANGES_DEFAULT,
  RESOLVE_HOURS,
  RESPOND_HOURS,
  REVIEW_THRESHOLD,
  REVIEW_WINDOW_DAYS,
  SITE_FLOOR_CEILING,
  SITE_INSTRUCTIONS_CEILING,
  SITE_INSTRUCTIONS_MAX,
  SITE_MAX_FLOOR,
  UNLOADING_BASE_PAISE,
  UNLOADING_FLOOR_BPS,
  UNLOADING_PER_100KG_PAISE,
  type UnloadingRates,
} from './fulfilment-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'group' | 'label' | 'help'
>;
/** A limit Commerce edits alone, in force once saved (settings.ts's `limit`). */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    scopes: ['default'],
    ...d,
  });

const SITE_GROUP = 'Orders › Site logistics';
const FREIGHT_GROUP = 'Orders › Freight';
const EXCEPTION_GROUP = 'Orders › Exceptions';

export const SITE_FLOORS = limit({
  key: 'commerce.site.max_floor',
  type: int({ min: 0, max: SITE_FLOOR_CEILING }),
  unit: 'count',
  default: SITE_MAX_FLOOR,
  public: false,
  group: SITE_GROUP,
  label: 'Highest floor a site may state',
  // Owner to confirm the default.
  help: 'The highest storey a buyer may give for a site’s deliveries.',
});

export const SITE_INSTRUCTIONS = limit({
  key: 'commerce.site.max_instructions',
  type: int({ min: 50, max: SITE_INSTRUCTIONS_CEILING }),
  unit: 'count',
  default: SITE_INSTRUCTIONS_MAX,
  public: false,
  group: SITE_GROUP,
  label: 'Length of a site’s delivery instructions',
  // Owner to confirm the default.
  help: 'Most characters of a site’s delivery instructions.',
});

export const UNLOADING_ENABLED = limit({
  key: 'commerce.freight.unloading.enabled',
  // Read when a consignment is quoted; a placed order keeps what it was quoted.
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  group: FREIGHT_GROUP,
  label: 'Unloading by the platform’s carrier',
  help: 'On: a platform delivery to a site whose supplier unloads includes an unloading charge in its freight, shown apart. Off: unloading is never included; such a site is told it is not offered.',
});

export const UNLOADING_BASE = limit({
  key: 'commerce.freight.unloading.base_paise',
  type: paise({ min: 0, max: 10_000_000 }),
  unit: 'paise',
  default: UNLOADING_BASE_PAISE,
  public: false,
  group: FREIGHT_GROUP,
  label: 'Unloading: charge per consignment',
  // Owner to confirm the default.
  help: 'Charged once for unloading a consignment, before GST.',
});

export const UNLOADING_PER_100KG = limit({
  key: 'commerce.freight.unloading.per_100kg_paise',
  type: paise({ min: 0, max: 1_000_000 }),
  unit: 'paise',
  default: UNLOADING_PER_100KG_PAISE,
  public: false,
  group: FREIGHT_GROUP,
  label: 'Unloading: charge per 100 kg',
  // Owner to confirm the default.
  help: 'Charged for each started 100 kg of a consignment’s weight, before GST.',
});

export const UNLOADING_FLOOR = limit({
  key: 'commerce.freight.unloading.floor_bps',
  type: bps({ min: 0, max: 10_000 }),
  unit: 'bps',
  default: UNLOADING_FLOOR_BPS,
  public: false,
  group: FREIGHT_GROUP,
  label: 'Unloading: added per floor carried by hand',
  // Owner to confirm the default.
  help: 'For each storey the goods are carried without a goods lift, this share of the ground-level charge is added.',
});

export const EXTRA_MAX = limit({
  key: 'commerce.extras.max_paise',
  type: paise({ min: 1, max: EXTRA_CEILING_PAISE }),
  unit: 'paise',
  default: EXTRA_MAX_PAISE,
  public: false,
  group: FREIGHT_GROUP,
  label: 'Largest extra charge a supplier may ask for',
  // Owner to confirm the default.
  help: 'The most one later extra charge on an order may be, before GST; the buyer approves each before it is owed.',
});

export const EXTRAS_MAX = limit({
  key: 'commerce.extras.per_order_limit',
  type: int({ min: 1, max: EXTRAS_PER_ORDER_CEILING }),
  unit: 'count',
  default: EXTRAS_PER_ORDER,
  public: false,
  group: FREIGHT_GROUP,
  label: 'Extra charges per order',
  // Owner to confirm the default.
  help: 'Most extra charges asked for on one order, whatever became of them.',
});

export const EXCEPTION_RESPOND_HOURS = limit({
  key: 'ops.exceptions.respond_hours',
  // Read when an exception opens; an open one keeps its deadlines.
  type: duration('hours', { min: 1, max: 168 }),
  unit: 'hours',
  default: RESPOND_HOURS,
  public: false,
  group: EXCEPTION_GROUP,
  label: 'An exception’s owner answers within',
  // Owner to confirm the default.
  help: 'Hours from an order exception’s opening by which its owner must have answered; past it the exception is escalated.',
});

export const EXCEPTION_RESOLVE_HOURS = limit({
  key: 'ops.exceptions.resolve_hours',
  type: duration('hours', { min: 1, max: 720 }),
  unit: 'hours',
  default: RESOLVE_HOURS,
  public: false,
  group: EXCEPTION_GROUP,
  label: 'An exception is closed within',
  // Owner to confirm the default.
  help: 'Hours from an order exception’s opening by which it must be closed; past it the exception is escalated again.',
});

export const EXCEPTION_REVIEW_DAYS = limit({
  key: 'ops.exceptions.review_window_days',
  type: duration('days', { min: 1, max: 365 }),
  unit: 'days',
  default: REVIEW_WINDOW_DAYS,
  public: false,
  group: EXCEPTION_GROUP,
  label: 'A supplier’s failings counted over',
  // Owner to confirm the default.
  help: 'Days over which a supplier’s own failings (late, delayed, cancelled, acceptance missed) are counted for Ops’ review.',
});

export const EXCEPTION_REVIEW_THRESHOLD = limit({
  key: 'ops.exceptions.review_threshold',
  type: int({ min: 1, max: 1000 }),
  unit: 'count',
  default: REVIEW_THRESHOLD,
  public: false,
  group: EXCEPTION_GROUP,
  label: 'Failings that put a supplier to review',
  // Owner to confirm the default.
  help: 'A supplier with this many of its own failings in the window is marked for Ops’ review; nothing is restricted without a person’s decision.',
});

export const FULFILMENT_CHANGES = limit({
  key: 'commerce.fulfilment.changes_per_hour',
  // Read at each request by the fulfilment routes' rate limit, per person.
  type: int({ min: 1, max: 10_000 }),
  unit: 'count',
  default: FULFILMENT_CHANGES_DEFAULT,
  public: false,
  group: SITE_GROUP,
  label: 'Fulfilment changes per person an hour',
  // Owner to confirm the default.
  help: 'Most times one person may set a site’s facts, report packing, a delay or a failed attempt, or ask for or decide an extra charge in an hour.',
});

/** The unloading charge's rates in force now. */
export const unloadingRates = (settings: SettingsReader): UnloadingRates => ({
  enabled: settings.at(UNLOADING_ENABLED),
  basePaise: BigInt(settings.at(UNLOADING_BASE)),
  per100KgPaise: BigInt(settings.at(UNLOADING_PER_100KG)),
  floorBps: BigInt(settings.at(UNLOADING_FLOOR)),
});

export const fulfilmentSettings = [
  SITE_FLOORS,
  SITE_INSTRUCTIONS,
  UNLOADING_ENABLED,
  UNLOADING_BASE,
  UNLOADING_PER_100KG,
  UNLOADING_FLOOR,
  EXTRA_MAX,
  EXTRAS_MAX,
  EXCEPTION_RESPOND_HOURS,
  EXCEPTION_RESOLVE_HOURS,
  EXCEPTION_REVIEW_DAYS,
  EXCEPTION_REVIEW_THRESHOLD,
  FULFILMENT_CHANGES,
] as const;
