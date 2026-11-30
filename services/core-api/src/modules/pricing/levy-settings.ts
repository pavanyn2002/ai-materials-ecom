// `tax.levies.list` (docs/design/adaptability.md §4.2, A8; R3-15): which levies exist on supplies, as
// a statutory, dated, two-person setting Finance changes from a date (or a rule pack carries),
// and its one reader. The migration seeds GST alone (0135), so nothing is priced differently
// until Finance and a second person put a levy in force with the CA's citation (since R3-16 every
// money path charges it or refuses the sale, `levies.ts`).
import { AppError } from '@platform/kernel';
import {
  bps,
  defineGroup,
  defineSetting,
  enumOf,
  paise,
  recordsOf,
  text,
  type SettingsReader,
} from '../settings';
import {
  LEVY_APPLIES_TO,
  LEVY_COMPUTATIONS,
  LEVY_PATTERNS,
  levyListValueProblems,
  MAX_LEVIES,
  MAX_LEVY_RATE_BPS,
  MAX_LEVY_SPECIFIC_PAISE,
  SHIPPED_LEVIES,
  type LevyDefinition,
} from './levies';

export const TAX_LEVIES = defineSetting({
  key: 'tax.levies.list',
  kind: 'statutory',
  timing: 'dated',
  approval: 'two',
  edit: 'config:tax:manage',
  scopes: ['default'],
  type: recordsOf(
    [
      { name: 'code', type: text(40, LEVY_PATTERNS.code) },
      { name: 'name', type: text(80) },
      { name: 'invoiceLabel', type: text(40) },
      { name: 'computation', type: enumOf(LEVY_COMPUTATIONS) },
      { name: 'base', type: text(80, LEVY_PATTERNS.base) },
      { name: 'appliesTo', type: enumOf(LEVY_APPLIES_TO) },
      { name: 'ledgerKey', type: text(60, LEVY_PATTERNS.ledgerKey) },
      { name: 'returnColumn', type: text(40, LEVY_PATTERNS.returnColumn) },
      // LEVY-1: the most one person's rate for an HSN or SAC may be (absent: none is taken).
      {
        name: 'maxRateBps',
        type: bps({ min: 0, max: MAX_LEVY_RATE_BPS }),
        optional: true,
      },
      {
        name: 'maxSpecificPaise',
        type: paise({ min: 0, max: Number(MAX_LEVY_SPECIFIC_PAISE) }),
        optional: true,
      },
    ],
    { unique: ['code'], maxItems: MAX_LEVIES },
  ),
  unit: 'text',
  default: SHIPPED_LEVIES,
  public: false,
  group: 'Tax and invoices › Levies',
  label: 'Levies on supplies',
  help: 'GST and any cess or levy on a supply besides its price, from a date: its code, name, invoice label, how it is computed (ad valorem, specific per unit, both, or the higher), on what (the taxable value, or it plus another levy), on goods, services or both, the ledger key and the return column, and the highest rate (maxRateBps) and amount per unit (maxSpecificPaise) a rate for an HSN or SAC may give it. Each levy’s rate per HSN or SAC is on the pricing page, within those ceilings; a levy without one takes no rate of that part. GST is always listed. Goods sold online carry a levy on their invoices; the counter, AMC plans, freight, the vendor toolkit and service bookings refuse a sale a levy falls on until they charge it.',
  // §4.2: GST once and as its engine computes it, each base a listed levy, no cycle. On drafts,
  // batches and rule packs' rows.
  valueCheck: levyListValueProblems,
});

/** The same checks again when a draft is activated, on the value as it stands then. */
export const levySettingGroups = [
  defineGroup({
    keys: [TAX_LEVIES],
    check: (values) => levyListValueProblems(values[TAX_LEVIES.key]),
  }),
];

/** The levies in force at `at` and the row they came from (null: the shipped list). */
export interface LeviesInForce {
  levies: readonly LevyDefinition[];
  rowId: string | null;
}

/**
 * The list in force at `at` (default now). A reader without the register (tools, tests built on
 * the shipped defaults) or a date before the seeded row reads the shipped list: GST alone, which
 * is how every price was made before levies were data (C10).
 */
export function leviesAt(settings: SettingsReader, at?: Date): LeviesInForce {
  try {
    const ref = settings.ref(TAX_LEVIES, at);
    return { levies: ref.value as readonly LevyDefinition[], rowId: ref.rowId };
  } catch (error) {
    if (error instanceof AppError && error.code === 'SETTING_MISSING') {
      return { levies: SHIPPED_LEVIES, rowId: null };
    }
    throw error;
  }
}
