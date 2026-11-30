// hreflang (docs/design/i18n.md §6, U6): every indexed public page names itself in each language
// and English as the default; its canonical is the page in the language it is read in. A language
// still in draft (U15) is left out of hreflang and the sitemap, and its pages carry `noindex` (the
// proxy), so search engines list it only once it is live. Since R3-34 the list in force
// (`i18n.languages.list`, adaptability.md §9) says which languages are live; while core-api cannot
// answer, the shipped list stands (Hindi and Kannada by REVIEW_STATUS). Pure.
import {
  indexedLanguages,
  languageTag,
  localePath,
  ogLocale,
  servedLanguages,
  type LanguageEntry,
  type Locale as ShippedLocale,
} from '@platform/contracts/locales';
import type { MetadataRoute } from 'next';
import { languages, type Locale } from './catalogue';

/**
 * English, and each language that is live: from a language list (the one in force by default),
 * or, as before R3-34, from review statuses of the shipped translations.
 */
export function indexedLocales(
  from: readonly LanguageEntry[] | Partial<Record<ShippedLocale, string>> = languages(),
): Locale[] {
  if (Array.isArray(from)) return indexedLanguages(from);
  const status = from as Partial<Record<ShippedLocale, string>>;
  return (['en', 'hi', 'kn'] as const).filter(
    (locale) => locale === 'en' || status[locale] === 'reviewed',
  );
}

/** Whether search engines may index pages in this language. */
export const isIndexedLocale = (
  locale: Locale,
  list: readonly LanguageEntry[] = languages(),
): boolean => indexedLocales(list).includes(locale);

/** A page's canonical address and its address in each language (Next's `alternates`). */
export interface LocaleAlternates {
  canonical: string;
  languages: Record<string, string>;
}

/** The page's address in each language, keyed by hreflang, with English as `x-default`. */
export function languageUrls(
  siteUrl: string,
  path: string,
  locales: readonly Locale[] = indexedLocales(),
): Record<string, string> {
  const url = (locale: Locale) => new URL(localePath(locale, path), siteUrl).toString();
  return {
    ...Object.fromEntries(locales.map((locale) => [languageTag(locale), url(locale)])),
    'x-default': url('en'),
  };
}

/** `alternates` for a public page read in `locale`: its own canonical and its languages. */
export function localeAlternates(
  siteUrl: string,
  path: string,
  locale: Locale,
  locales: readonly Locale[] = indexedLocales(),
): LocaleAlternates {
  return {
    canonical: new URL(localePath(locale, path), siteUrl).toString(),
    languages: languageUrls(siteUrl, path, locales),
  };
}

/** Open Graph's locale and the other languages the page is in. */
export function openGraphLocale(locale: Locale): { locale: string; alternateLocale: string[] } {
  return {
    locale: ogLocale(locale),
    alternateLocale: servedLanguages(languages())
      .filter((other) => other !== locale)
      .map(ogLocale),
  };
}

/** Sitemap entries with each page's languages (Google reads hreflang from the sitemap too). */
export function withLanguages(
  siteUrl: string,
  entries: MetadataRoute.Sitemap,
  locales: readonly Locale[] = indexedLocales(),
): MetadataRoute.Sitemap {
  return entries.map((entry) => {
    const path = new URL(entry.url).pathname;
    return { ...entry, alternates: { languages: languageUrls(siteUrl, path, locales) } };
  });
}
