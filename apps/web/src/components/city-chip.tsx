// The header's city (docs/design/cities.md §4.4): the visitor's chosen city, linking to the
// chooser. Read from the place cookie alone (no call), shown only when it is spelled like a city;
// the chooser and the buy box check it against the registry when they use it. In the site's look
// (TF-UI-40): on a narrow phone it is the pin alone, still a 44 px target named by its label.
import { CITY_PATTERN } from '@platform/contracts/cities';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { unstable_rethrow } from 'next/navigation';
import { site } from '../i18n/messages/site';
import { localeHref } from '../i18n/routing';
import { getLocale, getT } from '../i18n/server';
import { PLACE_COOKIE } from '../lib/storefront/place';

const NAME = new RegExp(CITY_PATTERN);

/** The city in a place cookie's value (`<city>|<pincode>`), or null. */
export function cityInCookie(value: string | undefined): string | null {
  const city = (value ?? '').split('|')[0] ?? '';
  return NAME.test(city) ? city : null;
}

/**
 * The place cookie's value; none where the frame renders outside a request (unit tests of pages
 * that include the header). Next's own signals (dynamic rendering, redirects) are rethrown.
 */
async function placeCookie(): Promise<string | undefined> {
  try {
    return (await cookies()).get(PLACE_COOKIE)?.value;
  } catch (error) {
    unstable_rethrow(error);
    return undefined;
  }
}

export async function CityChip() {
  const [city, t, locale] = await Promise.all([
    placeCookie().then(cityInCookie),
    getT(site),
    getLocale(),
  ]);
  return (
    <Link
      data-ds
      href={localeHref(locale, '/cities')}
      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full px-3 text-sm font-semibold whitespace-nowrap text-ink outline-none hover:bg-signal-soft focus-visible:ring-3 focus-visible:ring-focus-ring max-[30rem]:px-0"
      aria-label={city ? t('cityYours', { city }) : t('cityChooseLabel')}
    >
      {/* A pin: a clay tile turned on its corner. */}
      <span className="size-2 shrink-0 rotate-45 rounded-[1px] bg-clay" aria-hidden="true" />
      <span className="max-[30rem]:sr-only">{city ?? t('cityChoose')}</span>
    </Link>
  );
}
