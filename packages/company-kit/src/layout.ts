// The kit's files (FE-10, docs/design/company-kit.md §2): what a company fills in, by name, under
// `company-kit/` at the repository's root (or the folder `--kit` names).

export const KIT_DIR = 'company-kit';

export const KIT_FILES = {
  brand: 'brand.json',
  configuration: 'configuration.json',
  company: 'company.json',
  providers: 'providers.env',
} as const;

export const LOGOS_DIR = 'logos';
