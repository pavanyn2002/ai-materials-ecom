// A business's site stock, its settings (docs/design/site-inventory.md §5; plan TD-26): whether
// receipts feed it, who keeps a site and who corrects it, whether goods may be used straight from
// the store, how far back a keeper may record, whose surplus is shown, and the hourly limit. Per
// buying business with the scope `party:<org id>` where a business may choose. Each is a shipped
// default until someone edits it; each is for the owner to confirm.
import {
  boolean,
  defineSetting,
  enumOf,
  int,
  type SettingDefinition,
  type SettingType,
} from '../settings';
import { CORRECTORS, CUSTODIAN_SCOPES, SURPLUS_FROM } from './site-stock-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'group' | 'label' | 'help' | 'scopes'
>;
/** A choice Commerce edits alone, in force once saved (settings.ts's `limit`). */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    ...d,
  });

const GROUP = 'Orders › Site stock';

export const SITE_STOCK_ENABLED = limit({
  key: 'commerce.site_stock.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Accepted receipts feed a business’s site stock',
  // Owner to confirm the default.
  help: 'Off: what a site accepts is no longer added to its stock; what was added stays. Per buying business with the scope party:<org id>.',
});

export const CUSTODIAN_SCOPE = limit({
  key: 'commerce.site_stock.custodian_scope',
  type: enumOf(CUSTODIAN_SCOPES),
  unit: 'choice',
  default: 'any_site',
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Which sites a custodian keeps',
  // Owner to confirm the default.
  help: 'any_site: every site of the business; assigned: only the sites an owner named them for. Owners keep every site. Per buying business.',
});

export const CORRECTIONS_BY = limit({
  key: 'commerce.site_stock.corrections_by',
  type: enumOf(CORRECTORS),
  unit: 'choice',
  default: 'custodians',
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Who counts the store and reverses a movement',
  // Owner to confirm the default.
  help: 'custodians: those who keep the site; owners: owners only. Per buying business.',
});

export const DIRECT_CONSUMPTION = limit({
  key: 'commerce.site_stock.direct_consumption',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Goods may be recorded as used straight from the store',
  // Owner to confirm the default.
  help: 'Off: use is recorded against the issue that took the goods to a crew, so an issue is never taken for use. Per buying business.',
});

export const BACKDATE_DAYS = limit({
  key: 'commerce.site_stock.backdate_days',
  type: int({ min: 0, max: 60 }),
  unit: 'days',
  default: 7,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'How far back a keeper may record a movement',
  // Owner to confirm the default.
  help: 'A movement drafted without a connection says when it happened; no earlier than this many days before it reaches the server.',
});

export const SURPLUS_SCOPE = limit({
  key: 'commerce.site_stock.surplus_from',
  type: enumOf(SURPLUS_FROM),
  unit: 'choice',
  default: 'all_sites',
  public: false,
  scopes: ['default', 'party'],
  group: GROUP,
  label: 'Whose stock is shown as usable surplus',
  // Owner to confirm the default.
  help: 'all_sites: what every other site of the business has available; closed_sites: only sites closed as finished. Per buying business.',
});

export const SITE_STOCK_WRITES = limit({
  key: 'commerce.site_stock.writes_per_hour',
  type: int({ min: 10, max: 10_000 }),
  unit: 'count',
  default: 600,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Site stock changes a person may make an hour',
  // Owner to confirm the default.
  help: 'Issues, uses, returns, waste, counts, reversals, transfers and custodians by one person; offline drafts arrive in bursts.',
});

export const siteStockSettings = [
  SITE_STOCK_ENABLED,
  CUSTODIAN_SCOPE,
  CORRECTIONS_BY,
  DIRECT_CONSUMPTION,
  BACKDATE_DAYS,
  SURPLUS_SCOPE,
  SITE_STOCK_WRITES,
] as const;
