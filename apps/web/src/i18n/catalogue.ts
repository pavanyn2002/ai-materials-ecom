// Catalogues (R3-02, docs/design/i18n.md §3): each namespace in `messages/` holds its English
// source and its Hindi and Kannada translations side by side, typed so that a missing or extra key
// fails the typecheck; test/i18n-catalogues.test.ts checks values, tags and scripts. Pure: usable
// from server and client components alike, given the language.
//
// Languages at runtime (R3-34, docs/design/adaptability.md §9): a page may be read in any language
// on the list in force (`i18n.languages.list`, served by core-api), and a translation pack overlays
// a namespace's messages, key by key: the pack's message, else the language's own catalogue (Hindi,
// Kannada), else English. Each catalogue names its namespace, the pack's and the manifest's key
// (`@platform/contracts/i18n-manifest`). The list and the packs are the deployment's, the same for
// every request, so this module holds them; server.ts and the client provider keep them current.
import { createTranslator, overlaid, type Messages, type Translator } from '@brand/ui/i18n';
import {
  DEFAULT_LOCALE,
  isLocale,
  languageEntry,
  languagesFrom,
  languageTag,
  type LanguageCode,
  type LanguageEntry,
  type Locale as ShippedLocale,
} from '@platform/contracts/locales';

/** Any language a page may be read in: the three shipped, or one added at runtime (R3-34). */
export type Locale = LanguageCode;
export type { Locale as ShippedLocale } from '@platform/contracts/locales';
export type { Translator } from '@brand/ui/i18n';

/**
 * The Hindi and Kannada catalogues are machine drafts until the owner's translator signs them off
 * (PRD §13.1; R3 plan W2). Change a language to `reviewed` only with that sign-off. Since R3-34
 * this is the fallback list's status, used while core-api's language list cannot be read.
 */
export const REVIEW_STATUS: Readonly<
  Record<Exclude<ShippedLocale, 'en'>, 'draft-machine' | 'reviewed'>
> = {
  hi: 'draft-machine',
  kn: 'draft-machine',
};

/** A translation: exactly the English keys, each a string. */
export type Translation<E extends Messages> = { readonly [K in keyof E]: string };

export interface Catalogue<E extends Messages> {
  /** The namespace a translation pack and the manifest name it by (its export's name). */
  readonly namespace: string;
  readonly en: E;
  readonly hi: Translation<E>;
  readonly kn: Translation<E>;
}

/** A namespace's catalogue; the Hindi and Kannada objects must have exactly the English keys. */
export function defineCatalogue<E extends Messages>(
  namespace: string,
  catalogue: {
    en: E;
    hi: Translation<NoInfer<E>>;
    kn: Translation<NoInfer<E>>;
  },
): Catalogue<E> {
  return { namespace, ...catalogue };
}

/** The translator type of a catalogue, for props and helpers that take a `t`. */
export type TranslatorOf<C> =
  C extends Catalogue<infer E> ? Translator<Extract<keyof E, string>> : never;

// ---- The deployment's languages and packs (R3-34) ---------------------------------------------

/** The list this build ships: English live, Hindi and Kannada as REVIEW_STATUS marks them. */
export const shippedLanguages = (): LanguageEntry[] =>
  languagesFrom(
    (['hi', 'kn'] as const).map((code) => ({
      code,
      status: REVIEW_STATUS[code] === 'reviewed' ? 'live' : 'draft',
    })),
  );

let languagesInForce: readonly LanguageEntry[] | null = null;

/** The language list in force: core-api's when read, else the shipped one. */
export const languages = (): readonly LanguageEntry[] => languagesInForce ?? shippedLanguages();

/** Keeps the list core-api answered (null: back to the shipped one). */
export function keepLanguages(list: readonly LanguageEntry[] | null): void {
  languagesInForce = list;
}

/** A language's entry in force (its tag, name, script, direction and status). */
export const languageOf = (locale: Locale): LanguageEntry =>
  languages().find((entry) => entry.code === locale) ?? languageEntry(locale, 'draft');

/** A translation pack's messages for this app, by namespace and key. */
export type AppPack = Readonly<Record<string, Messages>>;

const packs = new Map<Locale, AppPack>();

/** Keeps a language's pack (null or empty: none, the catalogues alone). */
export function keepPack(locale: Locale, pack: AppPack | null): void {
  if (pack && Object.keys(pack).length > 0) packs.set(locale, pack);
  else packs.delete(locale);
}

/** The pack held for a language, or null. */
export const packOf = (locale: Locale): AppPack | null => packs.get(locale) ?? null;

/** The catalogue a language reads: its own when shipped, else English (the per-key fallback). */
export const baseLocale = (locale: Locale): ShippedLocale =>
  isLocale(locale) ? locale : DEFAULT_LOCALE;

/**
 * A namespace's messages in a language, the pack over its catalogue: for components that take
 * their words as text (`text={messagesIn(locale, uiInstall)}`).
 */
export function messagesIn<E extends Messages>(
  locale: Locale,
  catalogue: Catalogue<E>,
): Translation<E> {
  const base = catalogue[baseLocale(locale)] as Translation<E>;
  return overlaid(base, packOf(locale)?.[catalogue.namespace]);
}

const made = new WeakMap<object, Map<Locale, { pack: AppPack | null; t: unknown }>>();

/** A catalogue's translator in a language (one per catalogue, language and pack, kept). */
export function translator<E extends Messages>(
  locale: Locale,
  catalogue: Catalogue<E>,
): Translator<Extract<keyof E, string>> {
  const pack = packOf(locale);
  const byLocale = made.get(catalogue) ?? new Map<Locale, { pack: AppPack | null; t: unknown }>();
  const held = byLocale.get(locale);
  if (held && held.pack === pack) return held.t as Translator<Extract<keyof E, string>>;
  const messages: Messages = catalogue[baseLocale(locale)];
  const t = createTranslator(
    languageTag(locale),
    messages,
    pack?.[catalogue.namespace] ?? null,
  ) as Translator<Extract<keyof E, string>>;
  made.set(catalogue, new Map(byLocale).set(locale, { pack, t }));
  return t;
}

/**
 * Whether a code from data or a URL is one of the catalogue's keys, for code → text lookups
 * (`hasKey(notices, code) ? t(code) : undefined`); inherited names (`toString`) are not keys.
 */
export const hasKey = <E extends Messages>(
  catalogue: Catalogue<E>,
  code: string | null | undefined,
): code is Extract<keyof E, string> =>
  typeof code === 'string' && Object.hasOwn(catalogue.en, code);
