// The deployment mode (docs/design/platform-mode.md, TV-01): one environment switch,
// `PLATFORM_MODE`, read once at start by every service that needs it, says whether the operator
// runs a marketplace for many businesses (`saas`) or one construction company owns the deployment
// (`company`). This table is the one place that says which features each mode turns on; services
// refuse what it turns off and the apps hide it. A mode only hides and refuses: it never deletes.
// Browser-safe: the apps read the same table through core-api's public settings.
import { AppError } from './errors';

export const PLATFORM_MODES = ['saas', 'company'] as const;
export type PlatformMode = (typeof PLATFORM_MODES)[number];

/** Unset means `saas`: the deployment this product was built as. */
export const DEFAULT_PLATFORM_MODE: PlatformMode = 'saas';

/**
 * Every feature the mode decides. `on` per mode; `who` says, for the design note and Ops' page,
 * what the feature is in words. A feature a later task builds (TV-03, TV-04) is listed now so it
 * plugs in by checking its row.
 */
export const PLATFORM_FEATURES = {
  /** Vendors and sellers open their own business accounts (Identity's self-serve kinds). */
  partnerSelfOnboarding: { saas: true, company: false },
  /** Vendors buy Pro (trial, subscription); off: every vendor has Pro's features, unbilled. */
  proPlans: { saas: true, company: false },
  /** A vendor pays a monthly fee per active workspace project (TV-03). */
  projectBilling: { saas: true, company: false },
  /** The public, searchable directory of vendors' profiles (TV-04). */
  publicDirectory: { saas: true, company: false },
  /** Ops match a customer's request to vendors who quote (projects.md P2). */
  operatorMatching: { saas: true, company: true },
  /** A vendor (in company mode: the company's own team) runs a project for its own client (TV-02). */
  vendorWorkspaces: { saas: true, company: true },
  /** The materials storefront and Seller Hub (sellers invited in company mode). */
  materialsMarketplace: { saas: true, company: true },
} as const satisfies Record<string, Record<PlatformMode, boolean>>;

export type PlatformFeature = keyof typeof PLATFORM_FEATURES;
export const PLATFORM_FEATURE_NAMES = Object.keys(PLATFORM_FEATURES) as PlatformFeature[];

/** Who runs the deployment: the marketplace's operator, or the company itself. */
export const OPERATOR_OF: Record<PlatformMode, 'marketplace' | 'company'> = {
  saas: 'marketplace',
  company: 'company',
};

const isMode = (value: string): value is PlatformMode =>
  (PLATFORM_MODES as readonly string[]).includes(value);

/**
 * The mode from the environment's value: unset or empty is `saas`; anything else not a mode stops
 * the service at start (never a silent fallback, which would open features a company turned off).
 */
export function parsePlatformMode(value: string | undefined): PlatformMode {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return DEFAULT_PLATFORM_MODE;
  if (!isMode(trimmed)) {
    throw new Error(`PLATFORM_MODE must be one of ${PLATFORM_MODES.join(', ')}`);
  }
  return trimmed;
}

export const featureOn = (mode: PlatformMode, feature: PlatformFeature): boolean =>
  PLATFORM_FEATURES[feature][mode];

/** Each feature's state in this mode, as the apps read it. */
export const featuresOf = (mode: PlatformMode): Record<PlatformFeature, boolean> =>
  Object.fromEntries(PLATFORM_FEATURE_NAMES.map((f) => [f, featureOn(mode, f)])) as Record<
    PlatformFeature,
    boolean
  >;

/** Refuses what the mode turns off: 403 `FEATURE_OFF`, naming the feature. */
export function assertFeatureOn(mode: PlatformMode, feature: PlatformFeature): void {
  if (featureOn(mode, feature)) return;
  throw new AppError('FEATURE_OFF', 403, 'This is not offered on this deployment.', { feature });
}
