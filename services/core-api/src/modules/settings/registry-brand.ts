// The brand as settings (docs/design/configuration.md §10 S4, R2-75): names, words, the legal
// entity on {Brand}'s own invoices, contacts, the grievance officer and the theme's colours. Every
// app, document and message reads them, so they are declared here rather than by one module; the
// keys and the shipped values come from `@brand/config` (C10). The legal entity is dated and needs
// two people (C5): a document reads it at its own date (C3), so an invoice issued before a change
// of name keeps the old issuer. Domains, fonts (Q6) and asset files stay deployment config. The
// site's colours are checked together (ADR-0025 Q5): a colour text would not reach AA on or in,
// as the apps derive their roles, is refused with the reason.
import {
  brand,
  BRAND_PATTERNS,
  BRAND_THEME_KEYS,
  brandColourProblems,
  brandValue,
  brandWith,
  type BrandSettingKey,
} from '@brand/config';
import type { BrandConfig } from '@brand/config';
import { defineGroup, defineSetting, type SettingDefinition } from './registry';
import type { SettingsReader } from './service';
import { colour, recordsOf, text } from './types';

/** One line people read, as `@brand/config` keeps it: no markup characters. */
const LINE = '^[^<>\\n]+$';

const common = {
  kind: 'brand',
  edit: 'config:brand:manage',
  scopes: ['default'],
} as const;
const immediate = { ...common, timing: 'immediate', approval: 'one' } as const;
/** C5: `brand.legal.*` is dated and two people decide, whatever else changes with it. */
const legal = { ...common, timing: 'dated', approval: 'two', public: true } as const;

const line = (
  key: BrandSettingKey,
  maxLength: number,
  meta: { group: string; label: string; help: string; public: boolean },
) =>
  defineSetting({
    ...immediate,
    ...meta,
    key,
    type: text(maxLength, LINE),
    unit: 'text',
    default: brandValue(brand, key),
  });

const formatted = (
  key: BrandSettingKey,
  maxLength: number,
  pattern: string,
  meta: { group: string; label: string; help: string; public: boolean },
) =>
  defineSetting({
    ...immediate,
    ...meta,
    key,
    type: text(maxLength, pattern),
    unit: 'text',
    default: brandValue(brand, key),
  });

const legalText = (
  key: BrandSettingKey,
  maxLength: number,
  pattern: string,
  meta: { label: string; help: string },
  /** `state` for a registration's own values: the GSTIN and address in each state (R3-01). */
  scopes: readonly ('default' | 'state')[] = ['default'],
) =>
  defineSetting({
    ...legal,
    scopes,
    ...meta,
    key,
    type: text(maxLength, pattern),
    unit: 'text',
    default: brandValue(brand, key),
    group: 'Brand › Legal entity',
  });

const theme = (key: BrandSettingKey, label: string, help: string) =>
  defineSetting({
    ...immediate,
    key,
    type: colour(),
    unit: 'colour',
    default: brandValue(brand, key),
    public: true,
    group: 'Brand › Colours',
    label,
    help,
  });

const NAMES = 'Brand › Names';
const CONTACT = 'Brand › Contact';
const GRIEVANCE = 'Brand › Grievance officer';

export const brandSettings: readonly SettingDefinition[] = [
  line('brand.names.product', 60, {
    group: NAMES,
    label: 'Product name',
    help: 'The name customers see: the site, messages, documents and invoices.',
    public: true,
  }),
  line('brand.names.pro', 60, {
    group: NAMES,
    label: 'Vendor app name',
    help: 'The app vendors use to quote, run their jobs and get paid.',
    public: true,
  }),
  line('brand.names.seller', 60, {
    group: NAMES,
    label: 'Seller app name',
    help: 'The app sellers use for offers, orders and payouts.',
    public: true,
  }),
  line('brand.names.ops', 60, {
    group: NAMES,
    label: 'Ops console name',
    help: 'The staff console, this one.',
    public: true,
  }),
  line('brand.copy.tagline', 160, {
    group: 'Brand › Words',
    label: 'Tagline',
    help: "The line under the name in the site's footer.",
    public: true,
  }),
  line('brand.copy.description', 200, {
    group: 'Brand › Words',
    label: 'Description',
    help: 'What the installable app says it is, and the site where a page has no summary of its own.',
    public: true,
  }),
  legalText('brand.legal.entity_name', 160, LINE, {
    label: 'Legal name',
    help: "The company on the platform's own invoices, contracts and policies. Invoices keep the name in force on their date.",
  }),
  // Multi-city (R3-01, docs/design/cities.md C5): the default value is the head office's
  // registration; a value scoped to a state (`state:36`) is the registration there, which issues
  // the platform's invoices for supplies in that state and files its GSTR-8.
  legalText(
    'brand.legal.gstin',
    15,
    BRAND_PATTERNS.gstin,
    {
      label: 'GSTIN',
      help: "On the platform's own invoices. The default is the head office's registration; add one per state the platform is registered in (scope state:<code>), which then issues the invoices for work and orders in that state. Its first two digits are the state's code.",
    },
    ['default', 'state'],
  ),
  legalText(
    'brand.legal.address',
    300,
    LINE,
    {
      label: 'Registered address',
      help: "The address on invoices and in the policies (Rule 46). Per state, the place of business of that state's registration.",
    },
    ['default', 'state'],
  ),
  legalText('brand.legal.pan', 10, BRAND_PATTERNS.pan, {
    label: 'PAN',
    help: 'The company’s income-tax PAN, printed on invoices.',
  }),
  legalText('brand.legal.cin', 21, BRAND_PATTERNS.cin, {
    label: 'CIN',
    help: 'The corporate identity number, printed on invoices and letters (Companies Act s.12(3)(c)).',
  }),
  line('brand.email.from_name', 60, {
    group: CONTACT,
    label: 'Email sender name',
    help: 'The name emails come from.',
    public: false,
  }),
  // Two people: core-api does not know the mail domain (deployment config), and an address
  // outside the verified sending identity stops every email, so a second person confirms it.
  defineSetting({
    ...common,
    timing: 'immediate',
    approval: 'two',
    key: 'brand.email.from_address',
    type: text(120, BRAND_PATTERNS.email),
    unit: 'text',
    default: brandValue(brand, 'brand.email.from_address'),
    group: CONTACT,
    label: 'Email sender address',
    help: 'The address emails come from. It must be a verified sending identity in the mail domain, or every email fails; a second person confirms it.',
    public: false,
  }),
  formatted('brand.email.support_address', 120, BRAND_PATTERNS.email, {
    group: CONTACT,
    label: 'Support email',
    help: 'Where customers write for help; shown on the site and in messages.',
    public: true,
  }),
  formatted('brand.support.phone', 16, BRAND_PATTERNS.phone, {
    group: CONTACT,
    label: 'Support phone',
    help: 'With the country code, e.g. +918000000000. Shown on the site.',
    public: true,
  }),
  formatted('brand.grievance_officer.name', 120, BRAND_PATTERNS.name, {
    group: GRIEVANCE,
    label: 'Name',
    help: 'The grievance officer the E-Commerce Rules r.4(4) require on the site.',
    public: true,
  }),
  formatted('brand.grievance_officer.designation', 120, BRAND_PATTERNS.name, {
    group: GRIEVANCE,
    label: 'Designation',
    // Owner to confirm the default.
    help: "The officer's designation, shown with the name (E-Commerce Rules r.4(4)).",
    public: true,
  }),
  formatted('brand.grievance_officer.email', 120, BRAND_PATTERNS.email, {
    group: GRIEVANCE,
    label: 'Email',
    help: "The grievance officer's email, shown on the site and in the policies.",
    public: true,
  }),
  formatted('brand.grievance_officer.phone', 16, BRAND_PATTERNS.phone, {
    group: GRIEVANCE,
    label: 'Phone',
    // Owner to confirm the default.
    help: "The grievance officer's phone with the country code, shown with the email.",
    public: true,
  }),
  theme(
    'brand.theme.colors.primary',
    'Primary',
    'Buttons, links and the money that is safe. Each app builds its shades from it.',
  ),
  theme(
    'brand.theme.colors.secondary',
    'Secondary',
    'Calls to act and signals. Where white text on it would be hard to read, the apps darken it slightly.',
  ),
  theme('brand.theme.colors.tertiary', 'Tertiary', 'Highlights, ratings and badges.'),
  theme('brand.theme.colors.neutral', 'Neutral', 'Borders and sunken greys.'),
  theme('brand.theme.colors.success', 'Success', 'Done and paid.'),
  theme('brand.theme.colors.warning', 'Warning', 'Waiting for you.'),
  theme('brand.theme.colors.danger', 'Danger', 'A problem or a refusal.'),
  theme('brand.theme.colors.clay', 'Clay', 'Materials, the portfolio and the current place.'),
  theme('brand.theme.colors.paper', 'Paper', 'The page, the splash screen and the browser chrome.'),
  theme('brand.theme.colors.surface', 'Surface', 'Panels and wells that sit on the page.'),
];

/**
 * {Brand}'s own RERA registration as a real estate agent, one per state it is registered in
 * (docs/design/service-licences.md SL7, TC-06): the property-sales pages show it (RERA Act 2016
 * s.9, s.10). Not part of `@brand/config`'s brand: none ships, and an empty list shows nothing.
 * Two people decide a change, as for every legal value.
 */
export const RERA_AGENT_REGISTRATIONS = defineSetting({
  ...common,
  timing: 'immediate',
  approval: 'two',
  key: 'brand.rera.agent_registrations',
  type: recordsOf(
    [
      // A two-digit GST state code (29 is Karnataka): each state's RERA registers its agents.
      { name: 'state', type: text(2, '^[0-9]{2}$') },
      { name: 'number', type: text(60, '^[A-Za-z0-9][A-Za-z0-9/. -]{0,59}$') },
    ],
    { unique: ['state'], maxItems: 40 },
  ),
  unit: 'text',
  default: [],
  public: true,
  group: 'Brand › RERA',
  label: 'RERA agent registrations',
  help: "The platform's registration as a real estate agent with each state's RERA (the state's two-digit GST code and the number as the certificate prints it). Shown on the property-sales pages; none shows nothing. Lawyer to confirm.",
});

/** Brand settings outside `@brand/config`'s brand (TC-06). */
export const reraSettings: readonly SettingDefinition[] = [RERA_AGENT_REGISTRATIONS];

const BY_KEY = new Map(brandSettings.map((d) => [d.key, d]));

/** A brand setting's definition by key. */
export const brandSetting = (key: BrandSettingKey): SettingDefinition => BY_KEY.get(key)!;

/**
 * The site's colours fit together (ADR-0025 D3, Q5): each keeps its text at WCAG AA with at most a
 * slight shade (`brandColourProblems`). Ops' console colours are not settings, so they never change.
 */
export const brandSettingGroups = [
  defineGroup({
    keys: BRAND_THEME_KEYS.map((key) => brandSetting(key)),
    check: (values) => brandColourProblems(brandWith(brand, values)),
  }),
];

/** The brand in force at `at` (a document's own instant, C3), over the shipped one. */
export function brandAt(settings: Pick<SettingsReader, 'at'>, at?: Date): BrandConfig {
  return brandWith(
    brand,
    Object.fromEntries(brandSettings.map((d) => [d.key, settings.at(d, at)])),
  );
}
