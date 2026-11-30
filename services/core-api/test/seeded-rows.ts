// The statutory rows the migrations seed (configuration.md C6), as the pure pack tests model them:
// each key's shipped value (its registry default) from the GST appointed day, except where a later
// migration dated a change. TC-02 (migration 0159) made the Income-tax Act 2025's mapping the
// shipped one from 1 April 2026, so those keys carry the 1961 Act's value before that date.
import { SETTING_DEFINITIONS } from '../src/app';
import type { ActiveRow, SettingDefinition } from '../src/modules/settings';

const GST_APPOINTED_DAY = new Date('2017-07-01T00:00:00+05:30');
export const INCOME_TAX_ACT_2025_FROM = new Date('2026-04-01T00:00:00+05:30');

/** The 1961 Act's mapping, in force until the 2025 Act (0095, 0134 and 0159's earlier rows). */
export const MAPPING_1961: Readonly<Record<string, string>> = {
  'tax.tds.ecommerce.section_label': '194-O',
  'tax.tds.ecommerce.return_form_label': 'Form 26Q',
  'tax.tds.ecommerce.certificate_form_label': 'Form 16A',
  'tax.withholding.act': 'Income-tax Act, 1961',
  'tax.withholding.return_form': 'TDS_26Q',
  'tax.cash_receipts.section_label': '269ST',
};

/** Every statutory key's seeded rows at scope `default`. */
export function seededRows(): ActiveRow[] {
  return SETTING_DEFINITIONS.filter((d: SettingDefinition) => d.kind === 'statutory').flatMap(
    (d: SettingDefinition, i: number): ActiveRow[] => {
      const shipped = { id: `cfv_seed_${i}`, key: d.key, scope: 'default', value: d.default };
      const before = MAPPING_1961[d.key];
      if (before === undefined) return [{ ...shipped, validFrom: GST_APPOINTED_DAY }];
      return [
        { ...shipped, id: `cfv_seed_${i}_1961`, value: before, validFrom: GST_APPOINTED_DAY },
        { ...shipped, validFrom: INCOME_TAX_ACT_2025_FROM },
      ];
    },
  );
}
