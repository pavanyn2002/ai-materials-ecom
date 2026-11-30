// The brand at runtime (docs/design/configuration.md §6, §10 S4): each `brand.*` setting, where its
// value sits in the brand, and the brand with the values a deployment set laid over the shipped
// one. core-api declares the settings from this table (their defaults are the shipped values,
// C10); the apps, Comms and Payments lay the values they read over the shipped brand. A value that
// does not fit its field is ignored, so a bad answer never breaks a page or a message. Pure.
import type { z } from 'zod';
import { colourProblems, type ColourProblem } from './roles';
import { BrandConfig } from './schema';

/**
 * Each brand setting and its place in the brand. Domains, fonts, the text greys, the shape, the
 * console surface (Ops' colours are fixed, ADR-0025 Q5) and asset files stay config.
 */
export const BRAND_SETTINGS = {
  'brand.names.product': ['names', 'product'],
  'brand.names.pro': ['names', 'pro'],
  'brand.names.seller': ['names', 'seller'],
  'brand.names.ops': ['names', 'ops'],
  'brand.copy.tagline': ['copy', 'tagline'],
  'brand.copy.description': ['copy', 'description'],
  'brand.legal.entity_name': ['legal', 'entityName'],
  'brand.legal.gstin': ['legal', 'gstin'],
  'brand.legal.address': ['legal', 'address'],
  'brand.legal.pan': ['legal', 'pan'],
  'brand.legal.cin': ['legal', 'cin'],
  'brand.email.from_name': ['email', 'fromName'],
  'brand.email.from_address': ['email', 'fromAddress'],
  'brand.email.support_address': ['email', 'supportAddress'],
  'brand.support.phone': ['support', 'phone'],
  'brand.grievance_officer.name': ['support', 'grievanceOfficer', 'name'],
  'brand.grievance_officer.designation': ['support', 'grievanceOfficer', 'designation'],
  'brand.grievance_officer.email': ['support', 'grievanceOfficer', 'email'],
  'brand.grievance_officer.phone': ['support', 'grievanceOfficer', 'phone'],
  'brand.theme.colors.primary': ['theme', 'colors', 'primary'],
  'brand.theme.colors.secondary': ['theme', 'colors', 'secondary'],
  'brand.theme.colors.tertiary': ['theme', 'colors', 'tertiary'],
  'brand.theme.colors.neutral': ['theme', 'colors', 'neutral'],
  'brand.theme.colors.success': ['theme', 'colors', 'success'],
  'brand.theme.colors.warning': ['theme', 'colors', 'warning'],
  'brand.theme.colors.danger': ['theme', 'colors', 'danger'],
  'brand.theme.colors.clay': ['theme', 'colors', 'clay'],
  'brand.theme.colors.paper': ['theme', 'paper'],
  'brand.theme.colors.surface': ['theme', 'surface'],
} as const satisfies Record<string, readonly string[]>;

export type BrandSettingKey = keyof typeof BRAND_SETTINGS;
export const BRAND_SETTING_KEYS = Object.keys(BRAND_SETTINGS) as BrandSettingKey[];

/** The invoice issuer's keys (Payments reads them at the invoice's date). */
export const BRAND_LEGAL_KEYS = BRAND_SETTING_KEYS.filter((key) => key.startsWith('brand.legal.'));

type Node = { shape?: Record<string, Node> } & z.ZodType;

/** The schema of the field at `path`, from the brand's own schema. */
function fieldSchema(path: readonly string[]): z.ZodType {
  let node = BrandConfig as unknown as Node;
  for (const part of path) {
    const next = node.shape?.[part];
    if (!next) throw new Error(`No brand field at ${path.join('.')}`);
    node = next;
  }
  return node;
}

const FIELDS = Object.fromEntries(
  BRAND_SETTING_KEYS.map((key) => [key, fieldSchema(BRAND_SETTINGS[key])]),
) as Record<BrandSettingKey, z.ZodType>;

/** The shipped value of a brand setting: its default in the registry. */
export function brandValue(base: BrandConfig, key: BrandSettingKey): string {
  let node: unknown = base;
  for (const part of BRAND_SETTINGS[key]) node = (node as Record<string, unknown>)[part];
  return node as string;
}

/** Whether `value` fits the brand field `key` stands for. */
export const fitsBrandField = (key: BrandSettingKey, value: unknown): value is string =>
  FIELDS[key].safeParse(value).success;

/**
 * The brand with each value that fits its field laid over `base`; anything else keeps the shipped
 * value. `values` is a settings answer keyed by setting key (other keys are ignored).
 */
export function brandWith(
  base: BrandConfig,
  values: Readonly<Record<string, unknown>>,
): BrandConfig {
  // The brand is plain data, so a JSON copy is a deep one.
  const next = JSON.parse(JSON.stringify(base)) as Record<string, Record<string, unknown>>;
  for (const key of BRAND_SETTING_KEYS) {
    const value = values[key];
    if (value === undefined || !fitsBrandField(key, value)) continue;
    const path = BRAND_SETTINGS[key];
    let node: Record<string, unknown> = next;
    for (const part of path.slice(0, -1)) node = node[part] as Record<string, unknown>;
    node[path[path.length - 1]!] = FIELDS[key].parse(value);
  }
  return next as unknown as BrandConfig;
}

/** The site's theme settings: the colours a deployment sets for web, Pro and Seller Hub (Q5). */
export const BRAND_THEME_KEYS = BRAND_SETTING_KEYS.filter((key) => key.startsWith('brand.theme.'));

/** The setting a refused seed is set by. */
const settingOf = (seed: ColourProblem['seed']): BrandSettingKey =>
  seed === 'paper' || seed === 'surface' ? `brand.theme.colors.${seed}` : `brand.theme.${seed}`;

/**
 * The contrast rule for runtime colours (ADR-0025 D3, Q5): why the brand's site colours would not
 * keep text at WCAG AA, each as `<setting key>: <reason>`; empty when they do. core-api refuses a
 * value that adds one (the console shows the reason), and the apps keep the shipped colours while
 * any stands.
 */
export const brandColourProblems = (brand: BrandConfig): string[] =>
  colourProblems(brand.theme).map(({ seed, message }) => `${settingOf(seed)}: ${message}`);
