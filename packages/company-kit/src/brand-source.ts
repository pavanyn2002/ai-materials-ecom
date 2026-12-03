// The build-time brand file `kit:apply` writes (FE-10, docs/design/company-kit.md §5.1): brand.json
// as `packages/brand-config/src/brand.config.ts`. Its values become the `brand.*` settings'
// defaults, so a fresh deployment starts with the company's names, legal identity and colours with
// nothing to activate; what a deployment later sets in the Settings console is laid over them.
import type { BrandConfig } from '@brand/config';

export const BRAND_SOURCE_PATH = 'packages/brand-config/src/brand.config.ts';

const HEADER = [
  '// The deployment’s brand, written by `pnpm kit:apply` from company-kit/brand.json (FE-10): edit',
  '// that file and apply again rather than this one. Its values are the `brand.*` settings’',
  '// defaults; what a deployment sets in the Settings console is laid over them (R2-75).',
  "import type { BrandConfig } from './schema';",
  '',
].join('\n');

/** The file's text; Prettier formats it after writing, so the repository's format check holds. */
export const brandConfigSource = (brand: BrandConfig): string =>
  `${HEADER}\nexport const brandConfig: BrandConfig = ${JSON.stringify(brand, null, 2)};\n`;
