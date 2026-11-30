// A settings reader at the shipped defaults, for pure tests that price without the register
// (configuration.md C10: each default is the constant it replaced).
import { taxParamsAt, type TaxParams } from '../src/modules/pricing';
import type {
  SettingDefinition,
  SettingsReader,
  SettingType,
  ValueOf,
} from '../src/modules/settings';

export const shippedSettings: SettingsReader = {
  at: <T extends SettingType>(d: SettingDefinition<T>) => d.default as ValueOf<T>,
  ref: (d) => ({ key: d.key, rowId: null, value: d.default }),
};

/** The statutory rates as shipped: 18% on fees, TDS 0.1% (5% without PAN), TCS 0.5%, ₹5 lakh. */
export const SHIPPED_TAX: TaxParams = taxParamsAt(shippedSettings, new Date(0));
