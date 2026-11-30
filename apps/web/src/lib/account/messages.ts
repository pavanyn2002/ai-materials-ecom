// What the customer area says after an action. URLs carry codes, never text, so a crafted link
// cannot make our pages say something we did not write. The words live in the notices and errors
// catalogues, in each language.
import { hasKey, translator, type Locale } from '../../i18n/catalogue';
import { errors } from '../../i18n/messages/errors';
import { notices } from '../../i18n/messages/notices';

export type NoticeCode = Extract<keyof (typeof notices)['en'], string>;

/** A notice's words in the language; undefined for a code we did not write. */
export const noticeText = (code: string | undefined, locale: Locale): string | undefined =>
  hasKey(notices, code) ? translator(locale, notices)(code) : undefined;

/** An error's words in the language; an unknown code gets the generic text, no code nothing. */
export function errorText(code: string | undefined, locale: Locale): string | undefined {
  if (!code) return undefined;
  const t = translator(locale, errors);
  return hasKey(errors, code) ? t(code) : t('GENERIC');
}

/** The API error's code, for the URL; unknown ones show the generic text. */
export function errorCode(error: unknown): string {
  const code = (error as { error?: { code?: unknown } } | undefined)?.error?.code;
  return typeof code === 'string' && /^[A-Z_]{2,60}$/.test(code) ? code : 'GENERIC';
}
