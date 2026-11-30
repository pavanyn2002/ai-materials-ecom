// A business's own suppliers, rate agreements and call-offs: their settings (docs/design/
// rate-agreements.md §5; plan TD-27). Each is a shipped default until someone edits it; each
// is for the owner to confirm. The prices, quantities, minimums and validity themselves are each
// agreement's own, in its versions.
import { boolean, defineSetting, int, type SettingDefinition, type SettingType } from '../settings';
import { RATE_LINES_CEILING } from './rate-agreement-rules';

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

const GROUP = 'Trade › Suppliers and rate agreements';

export const SUPPLIER_INVITES_OPEN = limit({
  key: 'commerce.suppliers.open_invites',
  // Read under the business's lock when it invites a supplier.
  type: int({ min: 1, max: 500 }),
  unit: 'count',
  default: 20,
  public: false,
  group: GROUP,
  label: 'Supplier invites waiting per business',
  // Owner to confirm the default.
  help: 'Most invites a business has waiting for its suppliers to join at once; withdrawing one makes room.',
});

export const RATE_AGREEMENTS_ENABLED = limit({
  key: 'commerce.rate_agreements.enabled',
  // Read at each proposal and each call-off; agreements already made stay readable when off.
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  group: GROUP,
  label: 'Rate agreements and call-offs',
  help: 'On: businesses agree rates with their own suppliers and call goods off at them. Off: no agreement is proposed or confirmed and nothing is called off; those made stay readable and their orders stand.',
});

export const RATE_AGREEMENTS_LIVE = limit({
  key: 'commerce.rate_agreements.live_per_business',
  type: int({ min: 1, max: 1000 }),
  unit: 'count',
  default: 100,
  public: false,
  group: GROUP,
  label: 'Live rate agreements per business',
  // Owner to confirm the default.
  help: 'Most agreements a business has proposed or in force at once; ending one makes room.',
});

export const RATE_AGREEMENT_LINES = limit({
  key: 'commerce.rate_agreements.lines_per_agreement',
  type: int({ min: 1, max: RATE_LINES_CEILING }),
  unit: 'count',
  default: 100,
  public: false,
  group: GROUP,
  label: 'Lines per rate agreement',
  // Owner to confirm the default.
  help: 'Most products and categories one version of an agreement names.',
});

export const RATE_AGREEMENT_DAYS = limit({
  key: 'commerce.rate_agreements.longest_days',
  type: int({ min: 1, max: 1100 }),
  unit: 'days',
  default: 366,
  public: false,
  group: GROUP,
  label: 'Longest a rate agreement’s version runs',
  // Owner to confirm the default.
  help: 'Days from a version’s first day to its last, both included; a longer arrangement is agreed again in a new version.',
});

export const RATE_AGREEMENT_VERSIONS = limit({
  key: 'commerce.rate_agreements.versions_per_agreement',
  type: int({ min: 2, max: 500 }),
  unit: 'count',
  default: 50,
  public: false,
  group: GROUP,
  label: 'Versions per rate agreement',
  // Owner to confirm the default.
  help: 'Most versions one agreement is proposed in; a new agreement starts again.',
});

export const CALL_OFF_DRAFTS = limit({
  key: 'commerce.rate_agreements.draft_call_offs',
  type: int({ min: 1, max: 1000 }),
  unit: 'count',
  default: 50,
  public: false,
  group: GROUP,
  label: 'Call-off drafts per business',
  // Owner to confirm the default.
  help: 'Most call-offs a business keeps drafted and not yet placed at once; placing or cancelling one makes room.',
});

export const RATE_AGREEMENT_WRITES = limit({
  key: 'commerce.rate_agreements.writes_per_hour',
  // Read at each request by the routes' rate limit, per person.
  type: int({ min: 1, max: 10_000 }),
  unit: 'count',
  default: 60,
  public: false,
  group: GROUP,
  label: 'Supplier and rate agreement changes per person an hour',
  help: 'Most times one person may invite or join a supplier, ask a supplier for a quote, propose, confirm or end an agreement, or draft, place or cancel a call-off in an hour.',
});

export const rateAgreementSettings = [
  SUPPLIER_INVITES_OPEN,
  RATE_AGREEMENTS_ENABLED,
  RATE_AGREEMENTS_LIVE,
  RATE_AGREEMENT_LINES,
  RATE_AGREEMENT_DAYS,
  RATE_AGREEMENT_VERSIONS,
  CALL_OFF_DRAFTS,
  RATE_AGREEMENT_WRITES,
] as const;
