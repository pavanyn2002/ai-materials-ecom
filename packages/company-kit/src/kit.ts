// Reading and checking a kit folder (FE-10, docs/design/company-kit.md §3, §4): every file is
// read through the `KitFiles` port, so tests run on an in-memory folder and the CLI on disk.
import type { BrandConfig } from '@brand/config';
import { checkBrand } from './brand-check';
import { checkCompany, type CompanyFile } from './company';
import { checkConfiguration, type KitConfiguration } from './configuration';
import { error, type CheckOptions, type Finding } from './findings';
import { KIT_FILES, LOGOS_DIR } from './layout';
import { checkLogos, LOGO_SLOTS } from './logos';
import { checkProviders, editionOf } from './providers';

/** The kit folder, read: text files by name, logo slots by file name. */
export interface KitFiles {
  /** A text file's content, or null when the file is missing. */
  text(file: string): string | null;
  /** A file's bytes, or null when the file is missing. */
  bytes(file: string): Uint8Array | null;
}

export interface Kit {
  brand: BrandConfig;
  configuration: KitConfiguration;
  company: CompanyFile;
  providers: Readonly<Record<string, string>>;
  logos: Readonly<Record<string, Uint8Array | null>>;
}

export interface KitCheck {
  /** The kit when nothing stops it applying; null when an error was found. */
  kit: Kit | null;
  findings: Finding[];
}

function json(files: KitFiles, file: string): { value: unknown; findings: Finding[] } {
  const text = files.text(file);
  if (text === null) return { value: undefined, findings: [error(file, 'missing')] };
  try {
    return { value: JSON.parse(text) as unknown, findings: [] };
  } catch {
    return { value: undefined, findings: [error(file, 'not valid JSON')] };
  }
}

/** Checks every file of the kit; the kit itself only when there is no error. */
export function checkKit(files: KitFiles, options: CheckOptions): KitCheck {
  const brandFile = json(files, KIT_FILES.brand);
  const brand = brandFile.findings.length
    ? { brand: null, findings: brandFile.findings }
    : checkBrand(brandFile.value, options);

  const providersText = files.text(KIT_FILES.providers);
  const providers =
    providersText === null
      ? { values: {}, findings: [error(KIT_FILES.providers, 'missing')] }
      : checkProviders(providersText, options);

  const configurationFile = json(files, KIT_FILES.configuration);
  const configuration = configurationFile.findings.length
    ? { configuration: null, findings: configurationFile.findings }
    : checkConfiguration(configurationFile.value);

  const companyFile = json(files, KIT_FILES.company);
  const gstinState = brand.brand ? brand.brand.legal.gstin.slice(0, 2) : null;
  const company = companyFile.findings.length
    ? { company: null, findings: companyFile.findings }
    : checkCompany(companyFile.value, editionOf(providers.values), gstinState);

  const logos = Object.fromEntries(
    LOGO_SLOTS.map((slot) => [slot.file, files.bytes(`${LOGOS_DIR}/${slot.file}`)]),
  );

  const findings = [
    ...brand.findings,
    ...checkLogos(logos, options),
    ...configuration.findings,
    ...company.findings,
    ...providers.findings,
  ];
  if (
    findings.some((f) => f.level === 'error') ||
    !brand.brand ||
    !configuration.configuration ||
    !company.company
  ) {
    return { kit: null, findings };
  }
  return {
    kit: {
      brand: brand.brand,
      configuration: configuration.configuration,
      company: company.company,
      providers: providers.values,
      logos,
    },
    findings,
  };
}
