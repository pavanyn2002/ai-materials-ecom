'use client';
// The language in client components (docs/design/i18n.md §4): the root layout provides it from
// the request; without a provider (unit tests) it is English. Since R3-34 the provider also brings
// the deployment's language list and the language's translation pack (adaptability.md §9), kept
// before any child translates, so client components overlay the same messages the server did.
import type { Messages, Translator } from '@brand/ui/i18n';
import { DEFAULT_LOCALE, type LanguageEntry } from '@platform/contracts/locales';
import { createContext, useContext, type ReactNode } from 'react';
import {
  keepLanguages,
  keepPack,
  translator,
  type AppPack,
  type Catalogue,
  type Locale,
} from './catalogue';

const LocaleContext = createContext<Locale>(DEFAULT_LOCALE);

export function LocaleProvider({
  locale,
  languages,
  pack,
  children,
}: {
  locale: Locale;
  /** The list in force (server.ts read it); left as held when not given. */
  languages?: readonly LanguageEntry[] | undefined;
  /** The language's pack for this app; none when null, left as held when not given. */
  pack?: AppPack | null | undefined;
  children: ReactNode;
}) {
  // The deployment's data, the same for every reader: kept here, idempotently, while rendering.
  if (languages) keepLanguages(languages);
  if (pack !== undefined) keepPack(locale, pack);
  return <LocaleContext value={locale}>{children}</LocaleContext>;
}

export const useLocale = (): Locale => useContext(LocaleContext);

/** A client component's translator. */
export function useT<E extends Messages>(
  catalogue: Catalogue<E>,
): Translator<Extract<keyof E, string>> {
  return translator(useLocale(), catalogue);
}
