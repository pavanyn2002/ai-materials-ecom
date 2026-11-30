import { z } from 'zod';
import { CITY_STATUSES } from '../cities';
import { defineEvent } from './define-event';

/**
 * A setting's value changes from `validFrom` (docs/design/configuration.md C8): readers in other
 * services drop their caches. Never carries the value.
 */
const SettingChange = z.object({
  key: z.string(),
  rowId: z.string().startsWith('cfv_'),
  scope: z.string(),
  validFrom: z.iso.datetime(),
});

/** A value became active (configuration.md §3). */
export const ConfigSettingActivatedV1 = defineEvent('config.setting.activated.v1', SettingChange);

/** An active value that had not started yet was withdrawn (configuration.md §3). */
export const ConfigSettingWithdrawnV1 = defineEvent('config.setting.withdrawn.v1', SettingChange);

/** What happened to a definition item (docs/design/adaptability.md §3). */
export const CONFIG_ITEM_ACTIONS = ['activated', 'rolled_back', 'disabled', 'retired'] as const;

/**
 * A definition item's revision came into force, was rolled back to, retired, or disabled because
 * the release no longer offers what it names (docs/design/adaptability.md §3, A5): readers in
 * other services drop their caches. The shape of the suite's `config.changed` (SCR-0042); never
 * carries the body.
 */
export const ConfigItemActivatedV1 = defineEvent(
  'config.item.activated.v1',
  z.object({
    kind: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    key: z.string().min(2).max(80),
    itemId: z.string().startsWith('cfi_'),
    revision: z.number().int().min(1),
    action: z.enum(CONFIG_ITEM_ACTIONS),
    /** When the revision is in force from; null when it was retired or disabled. */
    validFrom: z.iso.datetime().nullable(),
  }),
);

/**
 * In March, statutory settings marked yearly have no value from the coming 1 April (configuration.md
 * §10 S5): Finance is reminded to import the year's rule pack or confirm each value.
 */
export const ConfigRulesDueV1 = defineEvent(
  'config.rules.due.v1',
  z.object({
    /** E.g. `2027-28`. */
    financialYear: z.string().regex(/^\d{4}-\d{2}$/),
    startsAt: z.iso.datetime(),
    keys: z.array(z.string()).min(1),
  }),
);

/**
 * A city in the registry was added, changed, launched, paused or resumed (docs/design/cities.md §5):
 * the site's city pages and chooser, and the KPIs per city, follow it. Never carries a GSTIN.
 */
export const CityChangedV1 = defineEvent(
  'cities.city.changed.v1',
  z.object({
    slug: z.string(),
    stateCode: z.string().regex(/^\d{2}$/),
    status: z.enum(CITY_STATUSES),
    change: z.enum(['created', 'updated', 'launched', 'paused', 'resumed']),
    version: z.number().int().min(1),
  }),
);
