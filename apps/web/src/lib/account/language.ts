// The person's language on web (R3-02, docs/design/i18n.md §5): the `locale` cookie this browser
// reads pages in, and the person's own language in Identity, which follows them to every device
// and to their messages. Never imported by client components.
import 'server-only';
import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  languageTag,
  parseLocale,
} from '@platform/contracts/locales';
import { cookies } from 'next/headers';
import { languages, type Locale } from '../../i18n/catalogue';
import { LOCALE_COOKIE_DAYS } from '../../i18n/routing';
import { identity } from './session';

/** This browser reads pages in `locale` from now on. */
export async function keepLocale(locale: Locale): Promise<void> {
  (await cookies()).set(LOCALE_COOKIE, locale, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: LOCALE_COOKIE_DAYS * 86_400,
  });
}

/** Saves the signed-in person's language; a failure leaves this browser's choice in place. */
export async function savePersonLocale(token: string, locale: Locale): Promise<boolean> {
  try {
    const { response } = await identity(token).PUT('/v1/me/locale', {
      body: { locale: languageTag(locale) },
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * At sign-in, the browser takes the person's language from Identity (they chose it on another
 * device), unless that is English and this browser was set to Hindi or Kannada: then that choice
 * is saved for the person. An unreadable answer changes nothing.
 */
export async function adoptPersonLocale(token: string): Promise<Locale | null> {
  try {
    const { data } = await identity(token).GET('/v1/me');
    const stored = parseLocale(data?.user.locale, languages());
    if (!stored) return null;
    // English is also "never chose": a language picked on this browser before signing in (the
    // sign-in page's switch) is the person's choice, so it is saved rather than undone.
    const here = parseLocale((await cookies()).get(LOCALE_COOKIE)?.value, languages());
    if (stored === DEFAULT_LOCALE && here && here !== DEFAULT_LOCALE) {
      await savePersonLocale(token, here);
      return here;
    }
    await keepLocale(stored);
    return stored;
  } catch {
    return null;
  }
}
