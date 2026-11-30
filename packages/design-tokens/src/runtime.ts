// The runtime theme an app's root layout carries (configuration.md §6, R2-75): the site colours a
// deployment set in the Settings console, as CSS, or nothing while they are the shipped ones.
// Colours that break the contrast rule (ADR-0025 Q5; core-api refuses them, but a value set
// before the rule existed may stand) are not applied: the shipped colours stay.
import {
  brand as shipped,
  brandColourProblems,
  sameColours,
  type BrandConfig,
} from '@brand/config';
import { buildTheme } from './build';

/** CSS for the brand's colours; null while they are the shipped ones or fail the rule. */
export const themeCssFor = (brand: BrandConfig): string | null =>
  sameColours(brand, shipped) || brandColourProblems(brand).length > 0
    ? null
    : buildTheme(brand.theme);
