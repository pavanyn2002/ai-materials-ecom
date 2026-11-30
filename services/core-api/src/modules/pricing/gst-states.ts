// GST states and union territories as data (docs/design/adaptability.md §4.1, D-ADAPT-5; R3-14):
// `tax.gst.states`, a statutory, dated setting Finance changes from a date (a new UT, a merger) by
// two people or a rule pack, and its one reader. An address's state (Identity's letters, "KA") and
// a GST state code ("29") are both read through it, so whether a supply is intra- or inter-state
// compares codes of one system. A retired code (25, or a code a later row drops) still resolves,
// so a record made under it keeps its meaning; only new records are checked against the codes in
// use. `@platform/contracts/gst-states` is the shipped snapshot of the seeded row (migration 0133).
import {
  GST_STATE_KINDS,
  GST_STATE_PATTERNS,
  GST_STATES as SHIPPED_GST_STATES,
  gstStateList,
  gstStatesOf,
  type GstStateList,
} from '@platform/contracts/gst-states';
import { AppError } from '@platform/kernel';
import { defineSetting, enumOf, recordsOf, text, type SettingsReader } from '../settings';

export { PLACE_KINDS, type GstState, type GstStateList } from '@platform/contracts/gst-states';

/** The most entries the list holds: today's 39, with room for what Parliament adds. */
const MAX_GST_STATES = 100;

export const GST_STATES = defineSetting({
  key: 'tax.gst.states',
  kind: 'statutory',
  timing: 'dated',
  approval: 'two',
  edit: 'config:tax:manage',
  scopes: ['default'],
  type: recordsOf(
    [
      { name: 'code', type: text(2, GST_STATE_PATTERNS.code) },
      { name: 'name', type: text(80) },
      { name: 'kind', type: enumOf(GST_STATE_KINDS) },
      { name: 'gstinPrefix', type: text(2, GST_STATE_PATTERNS.code), optional: true },
      { name: 'addressCode', type: text(2, GST_STATE_PATTERNS.addressCode), optional: true },
      { name: 'legacyOf', type: text(2, GST_STATE_PATTERNS.code), optional: true },
    ],
    { unique: ['code', 'addressCode'], maxItems: MAX_GST_STATES },
  ),
  unit: 'text',
  default: SHIPPED_GST_STATES,
  // The apps read the list in force from `GET /v1/settings/public`, the snapshot when they cannot.
  public: true,
  group: 'Tax and invoices › GST',
  label: 'GST states and union territories',
  help: 'Each GST state code (a GSTIN’s first two digits and a place of supply), its name, kind and the address code people choose. Add a territory from its date; retire a code by setting "legacyOf" to the code that replaced it, never by removing it: records made under it keep it.',
});

const shipped = gstStateList();

/**
 * The list in force at `at` (default now). A date before the seeded row (or a reader without the
 * register, as tools have) reads the shipped snapshot: it is the same published list (D-ADAPT-5),
 * and a place must never become unknown for want of a row.
 */
export function gstStates(settings: SettingsReader, at?: Date): GstStateList {
  try {
    const entries = gstStatesOf(settings.at(GST_STATES, at));
    return entries ? gstStateList(entries) : shipped;
  } catch (error) {
    if (error instanceof AppError && error.code === 'SETTING_MISSING') return shipped;
    throw error;
  }
}

/** The GST state code for an address's state or a GST code, retired ones included; unknown: undefined. */
export const gstStateCode = (states: GstStateList, stateCode: string): string | undefined =>
  states.gstCode(stateCode);
