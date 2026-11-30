// The request's language on the server (docs/design/i18n.md §4). The proxy decides it (the URL's
// prefix on public pages, else the `locale` cookie) and passes it in `x-locale`, always set by the
// proxy and validated again here. Every page and layout awaits `getLocale()` (or `getT()`) before
// it renders, which keeps the language for the request (React's per-request cache); synchronous
// server components below them read it with `serverT()`. Outside a request (tests) it is English.
//
// R3-34 (adaptability.md §9): the language may be one added at runtime (`ta`); reading it also
// brings the list in force and that language's translation pack from core-api, held and read
// again in the background (remote.ts `createLanguageSource`), which the catalogues' translators
// overlay key by key.
import 'server-only';
import type { Messages, Translator } from '@brand/ui/i18n';
import { DEFAULT_LOCALE, isLanguageCode, LOCALE_HEADER } from '@platform/contracts/locales';
import { headers } from 'next/headers';
import { cache } from 'react';
import { env } from '../lib/config';
import { keepLanguages, keepPack, translator, type Catalogue, type Locale } from './catalogue';
import { createLanguageSource, type LanguageSource } from './remote';
import { localeHref, PATH_HEADER } from './routing';
import { localeAlternates } from './seo';

/**
 * Next's control signals (dynamic rendering, redirects) carry a `digest` and must go on. Read here
 * rather than with `unstable_rethrow`, so tests that mock `next/navigation` still run.
 */
function rethrowNextSignal(error: unknown): void {
  if (typeof (error as { digest?: unknown } | null)?.digest === 'string') throw error;
}

/** This request's language once a page or layout has read it. */
const requestStore = cache((): { locale: Locale | null } => ({ locale: null }));

/** core-api's languages and packs for this process, made on the first request. */
let source: LanguageSource | null = null;

/**
 * The list in force and the language's pack, kept for the translators (R3-34): what is held, at
 * once, read again in the background (only a language's first page waits for its pack, once).
 * Whatever core-api cannot answer stays as held; English pages need no pack.
 */
async function refreshLanguages(locale: Locale): Promise<void> {
  let coreApiUrl: string;
  try {
    coreApiUrl = env().CORE_API_URL;
  } catch {
    return; // Not configured (unit tests): the shipped list, no pack.
  }
  source ??= createLanguageSource(coreApiUrl);
  keepLanguages(source.languages());
  if (locale !== DEFAULT_LOCALE) keepPack(locale, await source.pack(locale));
}

/** This request's language, kept for the synchronous components the page renders. */
export async function getLocale(): Promise<Locale> {
  const store = requestStore();
  if (store.locale) return store.locale;
  let locale: Locale = DEFAULT_LOCALE;
  let inRequest = false;
  try {
    // The proxy's own value, one of the known languages' codes (it checked the list in force).
    const header = (await headers()).get(LOCALE_HEADER)?.trim().toLowerCase();
    inRequest = true;
    if (isLanguageCode(header)) locale = header;
  } catch (error) {
    // Outside a request (unit tests) the page is English.
    rethrowNextSignal(error);
  }
  if (inRequest) await refreshLanguages(locale);
  store.locale = locale;
  return locale;
}

/** The language a page or layout read for this request; English before any has. */
export const requestLocale = (): Locale => requestStore().locale ?? DEFAULT_LOCALE;

/** A translator for this request, in pages, layouts, metadata and server actions. */
export async function getT<E extends Messages>(
  catalogue: Catalogue<E>,
): Promise<Translator<Extract<keyof E, string>>> {
  return translator(await getLocale(), catalogue);
}

/** A translator in synchronous server components rendered by a page that awaited `getLocale()`. */
export const serverT = <E extends Messages>(
  catalogue: Catalogue<E>,
): Translator<Extract<keyof E, string>> => translator(requestLocale(), catalogue);

/** An internal link in this request's language (for synchronous server components). */
export const serverHref = (href: string): string => localeHref(requestLocale(), href);

/**
 * The page's own path and query without its language prefix (the proxy's `x-page-path`), for the
 * language switch to return to; the switch checks it again. `/` outside a request.
 */
export async function pagePath(): Promise<string> {
  try {
    const path = (await headers()).get(PATH_HEADER);
    if (path && path.startsWith('/') && !path.startsWith('//')) return path;
  } catch (error) {
    rethrowNextSignal(error);
  }
  return '/';
}

/** A public page's `alternates` for this request: its canonical in this language and hreflang. */
export async function pageAlternates(path: string) {
  return localeAlternates(env().WEB_URL, path, await getLocale());
}
