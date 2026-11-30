// Catalogue values in words (docs/design/storefront.md §4): numbers with their unit in Indian
// grouping, options as words, the declared net quantity. No schema library here, so the browser's
// compare button can use it without carrying one.
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { libShopValues } from '../../i18n/messages/lib-shop-values';

/** A catalogue slug, as Catalogue takes it; anything else is not asked for. */
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const isSlug = (value: string | undefined): value is string =>
  !!value && value.length <= 120 && SLUG.test(value);

/** What `valueText` needs of an attribute definition. */
export interface ValueDef {
  type: 'text' | 'number' | 'boolean' | 'enum' | 'multi_enum';
  unit?: string | undefined;
}

/** A unit in words (`sqft` is "sq ft"), or the unit as Catalogue holds it. */
export const unitWord = (unit: string, locale: Locale) =>
  hasKey(libShopValues, unit) && unit !== 'yes' && unit !== 'no'
    ? translator(locale, libShopValues)(unit)
    : unit;

/** "natural_stone" as "Natural stone". */
export const optionWord = (value: string) =>
  value.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** A number as Catalogue holds it, in Indian grouping, without trailing zeros. */
export const decimalText = (value: number) =>
  new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(value);

/** An attribute's value in words, or null when there is none to show. */
export function valueText(def: ValueDef, value: unknown, locale: Locale): string | null {
  if (value === undefined || value === null || value === '') return null;
  switch (def.type) {
    case 'number': {
      const n = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(n)) return null;
      return def.unit ? `${decimalText(n)} ${unitWord(def.unit, locale)}` : decimalText(n);
    }
    case 'boolean':
      return translator(locale, libShopValues)(value === true || value === 'true' ? 'yes' : 'no');
    case 'enum':
      return optionWord(String(value));
    case 'multi_enum':
      return Array.isArray(value) && value.length > 0
        ? value.map(String).map(optionWord).join(', ')
        : null;
    default:
      return String(value);
  }
}

/** "1.44 m²", "20 kg": the declared net quantity of a variant (Legal Metrology), if any. */
export function netQuantityText(
  variant: {
    netQuantity: string | null;
    netQuantityUnit: string | null;
  },
  locale: Locale,
): string | null {
  if (!variant.netQuantity || !variant.netQuantityUnit) return null;
  return `${decimalText(Number(variant.netQuantity))} ${unitWord(variant.netQuantityUnit, locale)}`;
}
