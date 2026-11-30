// The languages people read the product in (R3-02, docs/design/i18n.md, D31): English, Hindi and
// Kannada on the website, the store and Pro, and in customer and vendor messages. Seller Hub and
// Ops stay English. One list for apps and services, so a locale from a cookie, a header, a URL or
// a request body is checked against the same three values everywhere and never echoed raw. No
// dependencies: browsers load it.
//
// Languages at runtime (R3-34, docs/design/adaptability.md §9, D-ADAPT-15): a deployment adds a
// language without a release (a translation pack and an entry in `i18n.languages.list`), from the
// fixed list below. `Locale` stays the three shipped languages, the catalogues' own; a
// `LanguageCode` is any language a page may be read in. Every function that takes the language
// list falls back to the shipped three without it, so their behaviour is unchanged.
export const LOCALES = ['en', 'hi', 'kn'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

/** The BCP 47 tag each language is stored and declared as (`<html lang>`, hreflang, Identity). */
export const LOCALE_TAGS: Readonly<Record<Locale, string>> = {
  en: 'en-IN',
  hi: 'hi-IN',
  kn: 'kn-IN',
};

/** Each language in its own script, as a language switch shows it. */
export const LOCALE_NAMES: Readonly<Record<Locale, string>> = {
  en: 'English',
  hi: 'हिन्दी',
  kn: 'ಕನ್ನಡ',
};

/** Open Graph's form (`en_IN`, `ta_IN`). */
export const ogLocale = (locale: LanguageCode) => languageTag(locale).replace('-', '_');

export const isLocale = (value: unknown): value is Locale =>
  typeof value === 'string' && (LOCALES as readonly string[]).includes(value);

/**
 * The language a value names, or null: `hi`, `hi-IN` and `HI-in` are Hindi; anything else,
 * including a longer tag or stray text, is not a language here. Given the language list in force
 * (`languagesFrom`), any language on it that is not hidden is one too (`ta`, `ta-IN`); without it,
 * only the three shipped languages are.
 */
export function parseLocale(value: unknown): Locale | null;
export function parseLocale(
  value: unknown,
  languages: readonly LanguageEntry[],
): LanguageCode | null;
export function parseLocale(
  value: unknown,
  languages?: readonly LanguageEntry[],
): LanguageCode | null {
  if (typeof value !== 'string' || value.length > 10) return null;
  const match = /^([a-z]{2,3})(?:-in)?$/.exec(value.trim().toLowerCase());
  const code = match?.[1];
  if (!languages) return isLocale(code) ? code : null;
  return languages.some((entry) => entry.code === code && entry.status !== 'hidden')
    ? (code as LanguageCode)
    : null;
}

/** A person's stored language (Identity `users.locale`): one of the three tags. */
export const PERSON_LOCALES = ['en-IN', 'hi-IN', 'kn-IN'] as const;
export type PersonLocale = (typeof PERSON_LOCALES)[number];

export const localeTag = (locale: Locale): PersonLocale => LOCALE_TAGS[locale] as PersonLocale;

/** The cookie a browser keeps its chosen language in (web and Pro): the code, `en`, `hi`, `kn`. */
export const LOCALE_COOKIE = 'locale';
/** The request header each app's proxy sets to the language it resolved; never the client's. */
export const LOCALE_HEADER = 'x-locale';

/**
 * A message template's key in a language (communications.md §3, i18n.md §5): English is the base
 * key, Hindi and Kannada are `<key>.hi` and `<key>.kn`, each its own template in Templates with its
 * own versions and provider registrations.
 */
export const localisedTemplateKey = (key: string, locale: LanguageCode): string =>
  locale === DEFAULT_LOCALE ? key : `${key}.${locale}`;

/** The base key of a language's template key (`otp.login.kn` → `otp.login`, `.ta` as well). */
export function baseTemplateKey(key: string): string {
  const suffix = LANGUAGE_CODES.find((code) => code !== DEFAULT_LOCALE && key.endsWith(`.${code}`));
  return suffix ? key.slice(0, -(suffix.length + 1)) : key;
}

/**
 * A public page's path split from its language prefix: `/hi/services` is Hindi `/services`, `/kn`
 * is Kannada `/`. English pages have no prefix (`/en/...` is not a language prefix). Given the
 * language list, each language on it that is not hidden has its prefix too (`/ta/...`).
 */
export function splitLocalePath(pathname: string): { locale: Locale | null; path: string };
export function splitLocalePath(
  pathname: string,
  languages: readonly LanguageEntry[],
): { locale: LanguageCode | null; path: string };
export function splitLocalePath(
  pathname: string,
  languages?: readonly LanguageEntry[],
): { locale: LanguageCode | null; path: string } {
  const match = /^\/([a-z]{2,3})(\/.*)?$/.exec(pathname);
  const code = match?.[1];
  const prefixed = languages
    ? (prefixedLanguages(languages) as string[]).includes(code ?? '')
    : code === 'hi' || code === 'kn';
  if (!match || !prefixed) return { locale: null, path: pathname };
  return { locale: code as LanguageCode, path: match[2] ?? '/' };
}

/** A site path in a language: `/services` in Hindi is `/hi/services`, `/` is `/hi`. */
export function localePath(locale: LanguageCode, path: string): string {
  if (locale === DEFAULT_LOCALE) return path;
  return path === '/' ? `/${locale}` : `/${locale}${path}`;
}

// ---- Languages at runtime (R3-34, adaptability.md §9) -----------------------------------------

/** The writing systems of the languages below: a translation is checked to be in its own. */
export const SCRIPTS = [
  'Latin',
  'Devanagari',
  'Bengali',
  'Gurmukhi',
  'Gujarati',
  'Odia',
  'Tamil',
  'Telugu',
  'Kannada',
  'Malayalam',
  'Arabic',
  'OlChiki',
  'MeeteiMayek',
] as const;
export type Script = (typeof SCRIPTS)[number];

/** A letter of each script (its Unicode block), as the catalogue check tests Hindi and Kannada. */
export const SCRIPT_LETTERS: Readonly<Record<Script, RegExp>> = {
  Latin: /[A-Za-z]/,
  Devanagari: /[ऀ-ॿ]/,
  Bengali: /[ঀ-৿]/,
  Gurmukhi: /[਀-੿]/,
  Gujarati: /[઀-૿]/,
  Odia: /[଀-୿]/,
  Tamil: /[஀-௿]/,
  Telugu: /[ఀ-౿]/,
  Kannada: /[ಀ-೿]/,
  Malayalam: /[ഀ-ൿ]/,
  Arabic: /[؀-ۿ]/,
  OlChiki: /[᱐-᱿]/,
  MeeteiMayek: /[ꯀ-꯿]/,
};

export interface KnownLanguage {
  /** BCP 47, always `-IN` (Identity stores it; `<html lang>` and hreflang declare it). */
  tag: string;
  /** Its own name in its own script, as a language switch shows it. */
  endonym: string;
  script: Script;
  dir: 'ltr' | 'rtl';
}

/**
 * The languages a deployment may read pages in: English and the Constitution's Eighth Schedule.
 * A fixed list, so a code from a URL, a cookie or Identity is always one of a few short values
 * (i18n.md L1), each reserved as a slug (`content.ts`), each with its script for the pack check.
 * Fonts for a new script are the phone's (i18n.md U16).
 */
export const KNOWN_LANGUAGES = {
  en: { tag: 'en-IN', endonym: 'English', script: 'Latin', dir: 'ltr' },
  hi: { tag: 'hi-IN', endonym: 'हिन्दी', script: 'Devanagari', dir: 'ltr' },
  kn: { tag: 'kn-IN', endonym: 'ಕನ್ನಡ', script: 'Kannada', dir: 'ltr' },
  as: { tag: 'as-IN', endonym: 'অসমীয়া', script: 'Bengali', dir: 'ltr' },
  bn: { tag: 'bn-IN', endonym: 'বাংলা', script: 'Bengali', dir: 'ltr' },
  brx: { tag: 'brx-IN', endonym: 'बड़ो', script: 'Devanagari', dir: 'ltr' },
  doi: { tag: 'doi-IN', endonym: 'डोगरी', script: 'Devanagari', dir: 'ltr' },
  gu: { tag: 'gu-IN', endonym: 'ગુજરાતી', script: 'Gujarati', dir: 'ltr' },
  kok: { tag: 'kok-IN', endonym: 'कोंकणी', script: 'Devanagari', dir: 'ltr' },
  ks: { tag: 'ks-IN', endonym: 'کٲشُر', script: 'Arabic', dir: 'rtl' },
  mai: { tag: 'mai-IN', endonym: 'मैथिली', script: 'Devanagari', dir: 'ltr' },
  ml: { tag: 'ml-IN', endonym: 'മലയാളം', script: 'Malayalam', dir: 'ltr' },
  mni: { tag: 'mni-IN', endonym: 'ꯃꯤꯇꯩꯂꯣꯟ', script: 'MeeteiMayek', dir: 'ltr' },
  mr: { tag: 'mr-IN', endonym: 'मराठी', script: 'Devanagari', dir: 'ltr' },
  ne: { tag: 'ne-IN', endonym: 'नेपाली', script: 'Devanagari', dir: 'ltr' },
  or: { tag: 'or-IN', endonym: 'ଓଡ଼ିଆ', script: 'Odia', dir: 'ltr' },
  pa: { tag: 'pa-IN', endonym: 'ਪੰਜਾਬੀ', script: 'Gurmukhi', dir: 'ltr' },
  sa: { tag: 'sa-IN', endonym: 'संस्कृतम्', script: 'Devanagari', dir: 'ltr' },
  sat: { tag: 'sat-IN', endonym: 'ᱥᱟᱱᱛᱟᱲᱤ', script: 'OlChiki', dir: 'ltr' },
  sd: { tag: 'sd-IN', endonym: 'سنڌي', script: 'Arabic', dir: 'rtl' },
  ta: { tag: 'ta-IN', endonym: 'தமிழ்', script: 'Tamil', dir: 'ltr' },
  te: { tag: 'te-IN', endonym: 'తెలుగు', script: 'Telugu', dir: 'ltr' },
  ur: { tag: 'ur-IN', endonym: 'اردو', script: 'Arabic', dir: 'rtl' },
} as const satisfies Record<string, KnownLanguage>;

/** Any language a page may be read in: a shipped `Locale` or one added at runtime. */
export type LanguageCode = keyof typeof KNOWN_LANGUAGES;
export const LANGUAGE_CODES = Object.keys(KNOWN_LANGUAGES) as LanguageCode[];

export const isLanguageCode = (value: unknown): value is LanguageCode =>
  typeof value === 'string' && Object.hasOwn(KNOWN_LANGUAGES, value);

/** The BCP 47 tag of any language (`ta-IN`). */
export const languageTag = (code: LanguageCode): string => KNOWN_LANGUAGES[code].tag;

/**
 * `hidden`: not served (a pack may be prepared for it). `draft`: readable at its prefix, left out
 * of hreflang and the sitemap, its pages `noindex` (i18n.md U15). `live`: indexed like English.
 */
export const LANGUAGE_STATUSES = ['hidden', 'draft', 'live'] as const;
export type LanguageStatus = (typeof LANGUAGE_STATUSES)[number];

/** One language in force, as `GET /v1/i18n/languages` answers it. */
export interface LanguageEntry {
  code: LanguageCode;
  tag: string;
  endonym: string;
  script: Script;
  dir: 'ltr' | 'rtl';
  status: LanguageStatus;
}

/** A language's entry: its fixed facts and a status (and the console's own name for it, if any). */
export const languageEntry = (
  code: LanguageCode,
  status: LanguageStatus,
  endonym?: string,
): LanguageEntry => ({
  code,
  ...KNOWN_LANGUAGES[code],
  ...(endonym ? { endonym } : {}),
  status,
});

/**
 * The shipped list, `i18n.languages.list`'s default: English live, Hindi and Kannada in draft
 * until the owner's translator signs them off (i18n.md U15, the apps' `REVIEW_STATUS`).
 */
export const SHIPPED_LANGUAGES: readonly LanguageEntry[] = [
  languageEntry('en', 'live'),
  languageEntry('hi', 'draft'),
  languageEntry('kn', 'draft'),
];

/**
 * The language list from a setting's or a route's value (`[{code, status, endonym?}]`): known
 * codes only, each once; English always live; Hindi and Kannada always present and never hidden
 * (their catalogues ship), with `shipped`'s status when the value leaves them out; the shipped
 * three first. Anything that is not a list gives `shipped`.
 */
export function languagesFrom(
  value: unknown,
  shipped: readonly LanguageEntry[] = SHIPPED_LANGUAGES,
): LanguageEntry[] {
  const given = new Map<LanguageCode, LanguageEntry>();
  const items: unknown[] = Array.isArray(value) ? value.slice(0, LANGUAGE_CODES.length * 2) : [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const { code, status, endonym } = item as Record<string, unknown>;
    if (!isLanguageCode(code) || given.has(code)) continue;
    if (!(LANGUAGE_STATUSES as readonly unknown[]).includes(status)) continue;
    const name = typeof endonym === 'string' ? endonym.trim().slice(0, 40) : '';
    given.set(code, languageEntry(code, status as LanguageStatus, name || undefined));
  }
  const fixed = LOCALES.map((locale): LanguageEntry => {
    if (locale === DEFAULT_LOCALE) return languageEntry('en', 'live');
    const own = given.get(locale) ?? shipped.find((entry) => entry.code === locale);
    const status: LanguageStatus = own && own.status !== 'hidden' ? own.status : 'draft';
    return { ...(own ?? languageEntry(locale, status)), status };
  });
  return [...fixed, ...[...given.values()].filter((entry) => !isLocale(entry.code))];
}

/** The languages pages are served in (not hidden), English first. */
export const servedLanguages = (languages: readonly LanguageEntry[]): LanguageCode[] =>
  languages.filter((entry) => entry.status !== 'hidden').map((entry) => entry.code);

/** The languages with a URL prefix: every served one but English. */
export const prefixedLanguages = (languages: readonly LanguageEntry[]): LanguageCode[] =>
  servedLanguages(languages).filter((code) => code !== DEFAULT_LOCALE);

/** The languages search engines index (hreflang, the sitemap): English and the live ones. */
export const indexedLanguages = (languages: readonly LanguageEntry[]): LanguageCode[] =>
  languages
    .filter((entry) => entry.code === DEFAULT_LOCALE || entry.status === 'live')
    .map((entry) => entry.code);

/** A person's stored language is any known language's tag (`ta-IN`); Identity checks this. */
export const PERSON_LOCALE_PATTERN = /^[a-z]{2,3}-IN$/;
export const isPersonLocale = (value: unknown): value is string =>
  typeof value === 'string' &&
  PERSON_LOCALE_PATTERN.test(value) &&
  isLanguageCode(value.slice(0, -'-IN'.length));

/**
 * Any known language a value names (`ta`, `ta-IN`), or null: for a service that takes a person's
 * language from Identity without the list in force (Comms picks `<key>.<lang>` when that
 * template is published, else English; publishing is the gate).
 */
export function parseLanguageCode(value: unknown): LanguageCode | null {
  if (typeof value !== 'string' || value.length > 10) return null;
  const code = /^([a-z]{2,3})(?:-in)?$/.exec(value.trim().toLowerCase())?.[1];
  return isLanguageCode(code) ? code : null;
}
