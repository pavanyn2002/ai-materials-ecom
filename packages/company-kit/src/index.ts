// @platform/company-kit (FE-10, docs/design/company-kit.md): checks and applies a company's
// `company-kit/` folder. The adapter contract is its own entry, `@platform/company-kit/adapter-contract`,
// as it needs vitest.
export {
  buildPlan,
  companySetup,
  type BuildPlan,
  type CompanySetup,
  type FileWrite,
} from './apply';
export { BRAND_ASSET_FILES, checkBrand } from './brand-check';
export { BRAND_SOURCE_PATH, brandConfigSource } from './brand-source';
export { EXIT, parseKitArgs, runKitCli, type KitIo, type KitOptions } from './cli';
export { checkCompany, CompanyFile, type KitCity, type KitServiceLine } from './company';
export {
  canonicalJson,
  checkConfiguration,
  checksumOf,
  KIT_PACKAGE_ID,
  kitPackage,
  KitConfiguration,
  PACKAGE_FORMAT,
  type KitPackage,
} from './configuration';
export { findingLines, hasErrors, type CheckOptions, type Finding } from './findings';
export { checkKit, type Kit, type KitFiles } from './kit';
export { KIT_DIR, KIT_FILES, LOGOS_DIR } from './layout';
export { gstinCheckCharacter, legalProblems, placeholderPaths } from './legal';
export { checkLogos, isIco, LOGO_SLOTS, pngSize, type LogoSlot } from './logos';
export { checkProviders, editionOf, parseEnvFile, PROVIDER_VARIABLES } from './providers';
