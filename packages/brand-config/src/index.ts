// @brand/config: validated brand configuration (PRD §13.3), and what its colours mean: the roles
// they give and the contrast rule for them (ADR-0025 D3, D4).
import { brandConfig } from './brand.config';
import { BrandConfig, type AssetKey, type BrandEnvironment } from './schema';

export {
  ASSET_KEYS,
  BRAND_PATTERNS,
  BrandConfig,
  SHADOW_PATTERN,
  SHADOW_STEPS,
  type AssetKey,
  type BrandEnvironment,
} from './schema';
export {
  AA_LARGE,
  AA_TEXT,
  anchorStep,
  BLACK,
  contrast,
  hexToOklch,
  luminance,
  mix,
  normalHex,
  oklchToHex,
  rgbOf,
  SCALE_STEPS,
  scaleFor,
  shadeFor,
  tone,
  WHITE,
  type Shade,
  type Step,
} from './colour';
export {
  COLOUR_SEEDS,
  colourProblems,
  colourRoles,
  CONTRAST_PAIRS,
  darkColourRoles,
  MAX_SHADE,
  pairProblems,
  ROLES,
  type ColourProblem,
  type ColourRoles,
  type ColourSeed,
  type ContrastPair,
  type DerivedRoles,
  type Role,
  type RoleShade,
  type SurfaceColourSeeds,
} from './roles';
export {
  BRAND_LEGAL_KEYS,
  BRAND_SETTING_KEYS,
  BRAND_SETTINGS,
  BRAND_THEME_KEYS,
  brandColourProblems,
  brandValue,
  brandWith,
  fitsBrandField,
  type BrandSettingKey,
} from './settings';
export {
  BRAND_TTL_SECONDS,
  fetchBrand,
  fetchPublicValues,
  sameColours,
  type BrandFetch,
} from './runtime';

/**
 * The shipped brand, validated. Parsing at import means a bad edit fails every build and boot at
 * once. What a deployment set in the Settings console is laid over it with `brandWith` (R2-75).
 */
export const brand: BrandConfig = BrandConfig.parse(brandConfig);

export const domainsFor = (environment: BrandEnvironment) => brand.domains[environment];

/** One environment's addresses: each app's, the API's and the assets'. */
export type BrandDomains = BrandConfig['domains'][BrandEnvironment];

/**
 * An environment's addresses with a deployment's own laid over them (FI-13): an install on other
 * addresses (behind a reverse proxy, on a customer's domains) names them in its services'
 * settings, and every link it sends then opens there. An address left unset or empty stays the
 * brand's. Pure: the caller reads its own settings and passes them in.
 */
export function domainsWith(
  environment: BrandEnvironment,
  overrides: Partial<Record<keyof BrandDomains, string | undefined>>,
): BrandDomains {
  const set = Object.entries(overrides).filter(([, value]) => Boolean(value));
  return { ...brand.domains[environment], ...Object.fromEntries(set) };
}

/** Where a brand asset lives in an environment: `<assets domain>/brand/<file>`. */
export const assetUrl = (key: AssetKey, environment: BrandEnvironment) =>
  `${brand.domains[environment].assets}/brand/${brand.assets[key]}`;
