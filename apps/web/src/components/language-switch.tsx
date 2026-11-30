// The language switch (R3-02, docs/design/i18n.md §4): a button per language served, each named
// in its own script, in a form that works without scripts. The page returns in the chosen
// language. The languages are the list in force (R3-34): the shipped three, and any added at
// runtime that is not hidden. In the site's look (TF-UI-40): pills, the language shown pressed.
import { servedLanguages } from '@platform/contracts/locales';
import { switchLanguage } from '../app/actions/language';
import { languageOf, languages } from '../i18n/catalogue';
import { site } from '../i18n/messages/site';
import { getLocale, getT, pagePath } from '../i18n/server';

export async function LanguageSwitch() {
  const [locale, t, path] = await Promise.all([getLocale(), getT(site), pagePath()]);
  return (
    <form
      data-ds
      action={switchLanguage}
      className="mb-3 flex flex-wrap gap-2"
      aria-label={t('language')}
    >
      <input type="hidden" name="returnTo" value={path} />
      {servedLanguages(languages()).map((option) => (
        <button
          key={option}
          type="submit"
          name="locale"
          value={option}
          lang={languageOf(option).tag}
          aria-pressed={option === locale}
          className="min-h-11 cursor-pointer rounded-full border border-border px-3 text-sm text-ink outline-none hover:bg-surface-sunken focus-visible:ring-3 focus-visible:ring-focus-ring aria-pressed:border-brand aria-pressed:bg-brand-soft aria-pressed:font-semibold aria-pressed:text-brand-ink"
        >
          {languageOf(option).endonym}
        </button>
      ))}
    </form>
  );
}
