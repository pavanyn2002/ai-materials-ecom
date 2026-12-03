// configuration.json (FE-10, docs/design/company-kit.md §4.4): the company's settings (feature
// switches and other choices) as a plain map, which `kit:apply` turns into a configuration package
// (`brand:config-package/1`) and imports as drafts for a second person to activate. The server's
// import is the full check (each key registered, each value in bounds); this one stops what can
// never travel before anything is sent.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { error, type Finding } from './findings';
import { KIT_FILES } from './layout';

const FILE = KIT_FILES.configuration;

export const PACKAGE_FORMAT = 'brand:config-package/1';
export const KIT_PACKAGE_ID = 'cpk_company_kit';

/** A setting's key, optionally with its scope (`key@scope`); `@default` when none is given. */
const SETTING_KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+(@[a-z0-9_.:-]{1,80})?$/;

/**
 * Keys a package never carries (core-api's `NOT_CARRIED`, adaptability.md §10.1), and where they
 * belong instead. The brand's own keys come from brand.json, which the build makes their defaults.
 */
const NOT_HERE: readonly (readonly [string, string])[] = [
  ['brand.', 'the brand is brand.json'],
  ['compliance.dark_patterns.certificates', 'a certificate names its signatory'],
  ['automations.webhooks.allowed_hosts', 'the hosts webhooks may call are each deployment’s own'],
];

export const KitConfiguration = z.strictObject({
  settings: z.record(z.string(), z.unknown()),
});
export type KitConfiguration = z.output<typeof KitConfiguration>;

export interface ConfigurationCheck {
  configuration: KitConfiguration | null;
  findings: Finding[];
}

function keyFinding(key: string): Finding | null {
  if (!SETTING_KEY.test(key)) return error(FILE, `settings.${key}: not a setting key`);
  const refused = NOT_HERE.find(([prefix]) => key.startsWith(prefix));
  return refused ? error(FILE, `settings.${key}: not in a package: ${refused[1]}`) : null;
}

/** What stops configuration.json becoming a package. */
export function checkConfiguration(raw: unknown): ConfigurationCheck {
  const parsed = KitConfiguration.safeParse(raw);
  if (!parsed.success) {
    return {
      configuration: null,
      findings: parsed.error.issues.map((issue) =>
        error(FILE, `${issue.path.join('.') || '(the file)'}: ${issue.message}`),
      ),
    };
  }
  const findings = Object.keys(parsed.data.settings)
    .map(keyFinding)
    .filter((f): f is Finding => f !== null);
  const undefinedValues = Object.entries(parsed.data.settings)
    .filter(([, value]) => value === null || value === undefined)
    .map(([key]) => error(FILE, `settings.${key}: no value`));
  return { configuration: parsed.data, findings: [...findings, ...undefinedValues] };
}

/** JSON with object keys sorted, as core-api hashes a body (customise/kinds.ts `canonicalJson`). */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v ?? null)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export const checksumOf = (body: unknown): string =>
  createHash('sha256').update(canonicalJson(body)).digest('hex');

export interface PackageItem {
  kind: 'setting';
  key: string;
  revision: 0;
  body: { value: unknown };
  checksum: string;
  requires: never[];
  twoPerson: boolean;
  environmentSpecific: false;
}

export interface KitPackage {
  format: typeof PACKAGE_FORMAT;
  manifest: {
    packageId: string;
    packageVersion: number;
    producedAt: string;
    producedBy: string;
    release: string;
    environment: string;
    kinds: ['setting'];
    includesEnvironment: false;
  };
  items: PackageItem[];
}

const scoped = (key: string) => (key.includes('@') ? key : `${key}@default`);

/**
 * The package `kit:apply` imports: one setting item per key, in key order. Each is marked as
 * needing two people; the import decides by the setting's own rule and a second person activates
 * the whole import in Ops either way (§10.1).
 */
export function kitPackage(configuration: KitConfiguration, producedAt: Date): KitPackage {
  const items = Object.entries(configuration.settings)
    .map(([key, value]): PackageItem => {
      const body = { value };
      return {
        kind: 'setting',
        key: scoped(key),
        revision: 0,
        body,
        checksum: checksumOf(body),
        requires: [],
        twoPerson: true,
        environmentSpecific: false,
      };
    })
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return {
    format: PACKAGE_FORMAT,
    manifest: {
      packageId: KIT_PACKAGE_ID,
      packageVersion: 1,
      producedAt: producedAt.toISOString(),
      producedBy: 'company-kit',
      release: 'company-kit-1',
      environment: 'repository',
      kinds: ['setting'],
      includesEnvironment: false,
    },
    items,
  };
}
