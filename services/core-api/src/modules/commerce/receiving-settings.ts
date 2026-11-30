// Goods receiving's settings (docs/design/goods-receiving.md §5; plan TD-10): each feature's
// switch (per supplier or per buying business with the scope `party:<org id>`), how a category is
// received (`category:<id>`), its tolerance, and the limits. Each is a shipped default until
// someone edits it; each is for the owner to confirm.
import {
  boolean,
  bps,
  defineSetting,
  enumOf,
  int,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import { RECEIVING_PROFILES } from './receiving-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'group' | 'label' | 'help' | 'scopes'
>;
/** A limit Commerce edits alone, in force once saved (settings.ts's `limit`). */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    ...d,
  });

const GROUP = 'Orders › Receiving';
const SPEC_GROUP = 'Orders › Sample and specification approval';

export const PARTS_ENABLED = limit({
  key: 'commerce.receiving.parts_enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Suppliers may send an order in parts',
  // Owner to confirm the default.
  help: 'Off: a supplier sends its own delivery whole, as before. Per supplier with the scope party:<seller org id>.',
});

export const PARTS_MAX = limit({
  key: 'commerce.receiving.max_parts',
  type: int({ min: 1, max: 99 }),
  unit: 'count',
  default: 20,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Parts an order may be sent in',
  // Owner to confirm the default.
  help: 'Most deliveries one order is split into.',
});

export const RECEIVING_PROFILE = limit({
  key: 'commerce.receiving.profile',
  type: enumOf(RECEIVING_PROFILES),
  unit: 'choice',
  default: 'count',
  public: false,
  scopes: ['default', 'category'],
  group: GROUP,
  label: 'How goods are received',
  // Owner to confirm the default.
  help: 'count, or measured by weight (weighbridge or scale, gross/tare/net), length (tape) or volume; per category with the scope category:<id>.',
});

export const RECEIVING_TOLERANCE = limit({
  key: 'commerce.receiving.tolerance_bps',
  type: bps({ min: 0, max: 1000 }),
  unit: 'bps',
  default: 0,
  public: false,
  scopes: ['default', 'category'],
  group: GROUP,
  label: 'Tolerance on a measured quantity',
  // Owner to confirm the default.
  help: 'How far, as a share of what was sent, a weighed or measured line may fall below what is counted as received; per category.',
});

export const HOLDS_MONEY = limit({
  key: 'commerce.receiving.holds_money',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Held goods and shortages keep the supplier’s money',
  // Owner to confirm the default.
  help: 'While goods are held for inspection or a shortage is open, the order’s money stays disputed at Payments. Per buying business with the scope party:<org id>.',
});

export const RELEASE_ACCEPTED_PARTS = limit({
  key: 'commerce.receiving.release_accepted_parts',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Pay the supplier for accepted goods while a shortage is open',
  // Owner to confirm the default.
  help: 'On: at the order’s release time, the goods the buyer accepted are paid out to the supplier and only the held or short part stays disputed. Off: the whole order’s money waits, as before. Per buying business with the scope party:<org id>.',
});

export const SET_OFF_AFTER_PAYOUT = limit({
  key: 'commerce.returns.set_off_after_payout',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: 'Orders › Returns and credits',
  label: 'Refund a return after the supplier was paid, and recover it from its next payouts',
  // Owner to confirm the default.
  help: 'On: a return’s refund the supplier was already paid for is refunded to the buyer from the platform’s money and set off against the supplier’s next payouts. Off: Ops decide case by case, as before. Per supplier with the scope party:<seller org id>. CA to confirm (set-off against TDS and TCS already reported).',
});

export const RECEIPT_VERSIONS = limit({
  key: 'commerce.receiving.versions_limit',
  type: int({ min: 2, max: 50 }),
  unit: 'count',
  default: 10,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Versions of one receipt',
  // Owner to confirm the default.
  help: 'A receipt and its corrections together.',
});

export const RECEIVING_WRITES = limit({
  key: 'commerce.receiving.writes_per_hour',
  type: int({ min: 10, max: 10_000 }),
  unit: 'count',
  default: 120,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Receiving changes a person may make an hour',
  // Owner to confirm the default.
  help: 'Parts, receipts, corrections, inspections and specification requests by one person.',
});

export const SPECS_ENABLED = limit({
  key: 'commerce.specs.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: SPEC_GROUP,
  label: 'A business’s specification approvals hold back the bulk',
  // Owner to confirm the default.
  help: 'A line whose variant waits for approval (or was substituted) is not sent, and goods that differ from the approved batch are not accepted. Per buying business with the scope party:<org id>.',
});

export const SPECS_SUBSTITUTION_VOIDS = limit({
  key: 'commerce.specs.substitution_voids',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: SPEC_GROUP,
  label: 'A substitute needs its own approval',
  // Owner to confirm the default.
  help: 'A line buying another variant than the one approved for its BOQ row waits for its own approval.',
});

export const SPECS_SELF_DECIDE = limit({
  key: 'commerce.specs.self_decide',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: ['default', 'party'],
  group: SPEC_GROUP,
  label: 'The requester may decide their own request',
  // Owner to confirm the default.
  help: 'Off: a second person who approves decides it.',
});

export const SPECS_PENDING = limit({
  key: 'commerce.specs.pending_limit',
  type: int({ min: 1, max: 1000 }),
  unit: 'count',
  default: 100,
  public: false,
  scopes: ['default'],
  group: SPEC_GROUP,
  label: 'Undecided specification requests a business may have',
  // Owner to confirm the default.
  help: '',
});

export const receivingSettings = [
  PARTS_ENABLED,
  PARTS_MAX,
  RECEIVING_PROFILE,
  RECEIVING_TOLERANCE,
  HOLDS_MONEY,
  RELEASE_ACCEPTED_PARTS,
  SET_OFF_AFTER_PAYOUT,
  RECEIPT_VERSIONS,
  RECEIVING_WRITES,
  SPECS_ENABLED,
  SPECS_SUBSTITUTION_VOIDS,
  SPECS_SELF_DECIDE,
  SPECS_PENDING,
] as const;
