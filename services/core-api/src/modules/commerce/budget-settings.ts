// Budgets' settings (docs/design/purchasing.md §10.4; plan TD-14): whether a purchase over a
// budget is refused, how many budgets a site keeps, how many overspend requests wait, and one
// person's budget writes an hour. Each is a shipped default until someone edits it; each is for
// the owner to confirm. A budget's amount and who may spend over it are each business's own, and so
// are the six choices of its budget policy (§10.8): these settings are their defaults for a
// business that never saved one, and `commerce.budgets.enforce` overrides every business.
import {
  boolean,
  defineSetting,
  enumOf,
  int,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import {
  BUDGET_POLICY_DEFAULTS,
  BUDGET_SETTERS,
  OVER_BUDGET,
  OVERSPEND_SCOPES,
  WAITING_REQUESTS,
} from './budget-policy-rules';
import {
  BUDGET_BASES,
  BUDGET_CHANGES_DEFAULT,
  BUDGETS_ENFORCED,
  BUDGETS_PER_SITE,
  BUDGETS_PER_SITE_CEILING,
  OVERSPENDS_WAITING,
  OVERSPENDS_WAITING_CEILING,
} from './budget-rules';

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

const GROUP = 'Trade › Budgets';

export const BUDGETS_ENFORCE = limit({
  key: 'commerce.budgets.enforce',
  // Read at each approval and placement; commitments are written either way.
  type: boolean(),
  unit: 'flag',
  default: BUDGETS_ENFORCED,
  public: false,
  group: GROUP,
  label: 'Refuse purchases over a budget',
  help: 'On: each business’s own choice (refuse or warn) applies. Off, for every business: budgets are shown and counted, a purchase over one goes ahead and is recorded, nothing is refused.',
});

// A business's budget policy's defaults (purchasing.md §10.8), each for the owner to confirm.
export const BUDGET_BASIS = limit({
  key: 'commerce.budgets.basis',
  type: enumOf(BUDGET_BASES),
  unit: 'choice',
  default: BUDGET_POLICY_DEFAULTS.basis,
  public: false,
  group: GROUP,
  label: 'What a budget counts',
  help: 'goods: goods before GST; delivered: with each order’s freight, unloading and approved extras before GST; delivered_with_gst: all of that with GST, for a business that cannot claim input tax credit. A business’s own policy overrides it.',
});

export const BUDGET_WAITING = limit({
  key: 'commerce.budgets.waiting_requests',
  type: enumOf(WAITING_REQUESTS),
  unit: 'choice',
  default: BUDGET_POLICY_DEFAULTS.waitingRequests,
  public: false,
  group: GROUP,
  label: 'Requests waiting for approval',
  help: 'shown: counted as requested and never held, the approver warned when all waiting together would pass the budget; held: each holds budget like an approval, in the order asked. A business’s own policy overrides it.',
});

export const BUDGET_OVERSPEND_SCOPE = limit({
  key: 'commerce.budgets.overspend_scope',
  type: enumOf(OVERSPEND_SCOPES),
  unit: 'choice',
  default: BUDGET_POLICY_DEFAULTS.overspendScope,
  public: false,
  group: GROUP,
  label: 'What an overspend covers',
  help: 'request: one named request for approval, up to its amount; version: anything bought against the budget’s version. A business’s own policy overrides it.',
});

export const BUDGET_SET_BY = limit({
  key: 'commerce.budgets.set_by',
  type: enumOf(BUDGET_SETTERS),
  unit: 'choice',
  default: BUDGET_POLICY_DEFAULTS.setBy,
  public: false,
  group: GROUP,
  label: 'Who sets budgets',
  help: 'owners; or approvers too: the members the approval policy names, for their own sites and within their limit. A business’s own policy overrides it.',
});

export const BUDGET_WHEN_OVER = limit({
  key: 'commerce.budgets.when_over',
  type: enumOf(OVER_BUDGET),
  unit: 'choice',
  default: BUDGET_POLICY_DEFAULTS.overBudget,
  public: false,
  group: GROUP,
  label: 'A purchase over a budget',
  help: 'refuse; or warn: it goes ahead, and the overspend is recorded and shown. A business’s own policy overrides it; commerce.budgets.enforce off makes every business warn.',
});

export const BUDGET_RECEIVERS_DECIDE = limit({
  key: 'commerce.budgets.receivers_decide',
  type: boolean(),
  unit: 'flag',
  default: BUDGET_POLICY_DEFAULTS.receiversDecide,
  public: false,
  group: GROUP,
  label: 'Receivers decide overspends',
  help: 'Whether a member whose role is receiver, named as an approver, may decide an overspend or set a budget. A business’s own policy overrides it.',
});

export const BUDGETS_SITE_LIMIT = limit({
  key: 'commerce.budgets.max_open_per_site',
  type: int({ min: 1, max: BUDGETS_PER_SITE_CEILING }),
  unit: 'count',
  default: BUDGETS_PER_SITE,
  public: false,
  group: GROUP,
  label: 'Open budgets per site',
  help: 'Most open budgets one site of a business keeps at once: the whole site’s and one per category.',
});

export const OVERSPENDS_LIMIT = limit({
  key: 'commerce.budgets.max_waiting_overspends',
  type: int({ min: 1, max: OVERSPENDS_WAITING_CEILING }),
  unit: 'count',
  default: OVERSPENDS_WAITING,
  public: false,
  group: GROUP,
  label: 'Overspend requests waiting per business',
  help: 'Most requests to spend over a budget a business has waiting for a decision at once.',
});

export const BUDGET_CHANGES = limit({
  key: 'commerce.budgets.changes_per_hour',
  // Read at each request by the budgets' rate limit, per person.
  type: int({ min: 1, max: 10_000 }),
  unit: 'count',
  default: BUDGET_CHANGES_DEFAULT,
  public: false,
  group: GROUP,
  label: 'Budget changes per person an hour',
  help: 'Most times one person may set, revise or close a budget, or ask for, decide or withdraw an overspend, in an hour.',
});

export const budgetSettings = [
  BUDGETS_ENFORCE,
  BUDGETS_SITE_LIMIT,
  OVERSPENDS_LIMIT,
  BUDGET_CHANGES,
  BUDGET_BASIS,
  BUDGET_WAITING,
  BUDGET_OVERSPEND_SCOPE,
  BUDGET_SET_BY,
  BUDGET_WHEN_OVER,
  BUDGET_RECEIVERS_DECIDE,
] as const;
