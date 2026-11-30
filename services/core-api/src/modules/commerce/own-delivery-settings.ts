// A supplier's own delivery's settings (docs/design/own-delivery.md §7, FG-14): whether the buyer's
// delivery code is asked for, per buying business, and the challan's number prefix, per supplier.
// Each is a shipped default for the owner to confirm; the challan's form is the CA's to confirm.
import { defineSetting, enumOf, text, type SettingDefinition, type SettingType } from '../settings';
import { DELIVERY_CODE_POLICIES } from './delivery-code-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'group' | 'label' | 'help' | 'scopes'
>;
/** A limit Commerce edits alone, in force once saved. */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    ...d,
  });

const GROUP = 'Orders › Proof of handover';

export const DELIVERY_CODE_POLICY = limit({
  key: 'commerce.delivery_code.policy',
  type: enumOf(DELIVERY_CODE_POLICIES),
  unit: 'choice',
  default: 'optional',
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'The buyer’s delivery code on a supplier’s own delivery',
  // Owner to confirm the default.
  help: 'optional (shown to the buyer; a code entered is checked and proves the handover, photos otherwise), required (no delivery or part is recorded without it) or off. Per buying business with the scope party:<org id>.',
});

export const CHALLAN_PREFIX = limit({
  key: 'commerce.challan.prefix',
  type: text(4, '^[A-Z0-9]{1,4}$'),
  unit: 'text',
  default: 'DC',
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Delivery challan number prefix',
  help: 'Letters and digits, at most four: a challan is numbered <prefix>/<financial year>/<serial>, at most sixteen characters (CGST Rules r.55(1)). Per supplier with the scope party:<org id>. CA/lawyer to confirm.',
});

export const ownDeliverySettings = [DELIVERY_CODE_POLICY, CHALLAN_PREFIX] as const;
