// brand.json's checks (FE-10, docs/design/company-kit.md §4.1): the brand's own schema, the legal
// identity, the contrast rule for the site's and the console's colours, and placeholders left in.
import { BrandConfig, colourProblems, type SurfaceColourSeeds } from '@brand/config';
import { error, forProduction, type CheckOptions, type Finding } from './findings';
import { KIT_FILES } from './layout';
import { legalProblems, placeholderPaths } from './legal';

/** The asset files the kit writes; brand.json names them as shipped. */
export const BRAND_ASSET_FILES = {
  'logo.primary': 'logo.png',
  'logo.mark': 'logo-mark.png',
  favicon: 'favicon.ico',
  'app.icon.512': 'icon-512.png',
} as const;

const FILE = KIT_FILES.brand;

const contrastFindings = (where: string, seeds: SurfaceColourSeeds): Finding[] =>
  colourProblems(seeds).map((p) => error(FILE, `${where}.${p.seed}: ${p.message}`));

export interface BrandCheck {
  /** The brand when it fits the schema, whatever else was found. */
  brand: BrandConfig | null;
  findings: Finding[];
}

/** What stops brand.json becoming the deployment's brand, and what should not ship. */
export function checkBrand(raw: unknown, options: CheckOptions): BrandCheck {
  const parsed = BrandConfig.safeParse(raw);
  if (!parsed.success) {
    return {
      brand: null,
      findings: parsed.error.issues.map((issue) =>
        error(FILE, `${issue.path.join('.') || '(the file)'}: ${issue.message}`),
      ),
    };
  }
  const brand = parsed.data;
  const findings: Finding[] = [
    ...legalProblems(brand.legal).map((p) => error(FILE, p)),
    ...contrastFindings('theme', brand.theme),
    ...contrastFindings('theme.console', brand.theme.console),
    ...assetFindings(brand),
    ...hostFindings(brand, options),
  ];
  const placeholders = placeholderPaths(brand);
  if (placeholders.length > 0) {
    findings.push(
      forProduction(options, FILE, `still the placeholder's: ${placeholders.join(', ')}`),
    );
  }
  return { brand, findings };
}

function assetFindings(brand: BrandConfig): Finding[] {
  const differs = Object.entries(BRAND_ASSET_FILES).some(
    ([key, file]) => brand.assets[key as keyof typeof BRAND_ASSET_FILES] !== file,
  );
  return differs
    ? [error(FILE, `assets: the kit names the files (${JSON.stringify(BRAND_ASSET_FILES)})`)]
    : [];
}

/** Staging and production are served over https only (the apps' cookies are secure). */
function hostFindings(brand: BrandConfig, options: CheckOptions): Finding[] {
  return (['staging', 'production'] as const).flatMap((env) =>
    Object.entries(brand.domains[env])
      .filter(([, url]) => !url.startsWith('https://'))
      .map(([app]) => forProduction(options, FILE, `domains.${env}.${app}: not an https address`)),
  );
}
