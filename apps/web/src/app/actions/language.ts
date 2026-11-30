'use server';
// The language switch (R3-02, docs/design/i18n.md §4, §5): the chosen language goes in this
// browser's cookie and, for a signed-in person, on the person in Identity; the same page opens
// in it. Only a language served (the list in force, R3-34) is taken, and only a path on this site
// is returned to.
import { DEFAULT_LOCALE, parseLocale } from '@platform/contracts/locales';
import { redirect } from 'next/navigation';
import { languages } from '../../i18n/catalogue';
import { switchTarget } from '../../i18n/routing';
import { keepLocale, savePersonLocale } from '../../lib/account/language';
import { sessionToken } from '../../lib/account/session';

export async function switchLanguage(form: FormData) {
  const locale = parseLocale(form.get('locale'), languages());
  if (!locale) redirect(switchTarget(DEFAULT_LOCALE, form.get('returnTo')));
  await keepLocale(locale);
  const token = await sessionToken();
  if (token) await savePersonLocale(token, locale);
  redirect(switchTarget(locale, form.get('returnTo')));
}
