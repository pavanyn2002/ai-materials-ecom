'use server';
// The city chooser (docs/design/cities.md §4.4): a live city from the registry becomes the
// visitor's place (the buy box's and the estimator's city), and its page opens. A PIN code kept
// from before stays only when it is in the chosen city's service area. The pages it returns to keep
// the language the chooser was read in. Without the services catalogue (the Materials edition,
// editions.md) there are no city pages: the place is still kept for the buy box, and the store opens.
import { CITY_SLUG } from '@platform/contracts/cities';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { localeHref } from '../../i18n/routing';
import { getLocale } from '../../i18n/server';
import { registryCities } from '../../lib/cities';
import { partOn } from '../../lib/edition';
import { decodePlace, encodePlace, PLACE_COOKIE, PLACE_DAYS } from '../../lib/storefront/place';

export async function chooseCity(form: FormData) {
  const slug = String(form.get('city') ?? '');
  const locale = await getLocale();
  const unknown = localeHref(locale, '/cities?choice=unknown');
  if (!CITY_SLUG.test(slug)) redirect(unknown);
  const city = (await registryCities())?.find((c) => c.slug === slug);
  if (!city) redirect(unknown);
  const cityPages = await partOn('catalogue.services');
  if (city.status !== 'live') redirect(localeHref(locale, cityPages ? `/${city.slug}` : '/cities'));
  const jar = await cookies();
  const before = decodePlace(jar.get(PLACE_COOKIE)?.value, [city.name], city.name);
  const pincode =
    before.pincode && city.pincodePrefixes.some((p) => before.pincode!.startsWith(p))
      ? before.pincode
      : null;
  jar.set(PLACE_COOKIE, encodePlace({ city: city.name, pincode }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: PLACE_DAYS * 86_400,
  });
  redirect(localeHref(locale, cityPages ? `/${city.slug}` : '/'));
}
