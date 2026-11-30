// Cities and localities for the place pages (docs/design/content.md §2): a locality belongs to
// the city in its URL, or the page does not exist. `/<city>/<slug>` is a locality or a service set
// in the city (public-site.md §9 Q1): an Ops page (services-and-pages.md) or else the CMS's, so a
// service Ops add gets its city pages too.
import 'server-only';
import { contentPath } from '@platform/contracts/content';
import { notFound, permanentRedirect } from 'next/navigation';
import { registryCities } from './cities';
import { cityPageOf } from './city-registry';
import { cms, pageOr404 } from './content';
import { offeredServices, opsSiteLookup } from './service-data';
import { fromCms, pickSitePage, type SiteServicePage } from './service-pages';
import { choosePlace } from './site';
import { populated, type City, type Locality, type ServicePage } from './types';

/**
 * A city page's city (cities.md §4.4): generated from the registry, with the CMS page of the same
 * slug adding its intro and localities; a CMS city the registry does not know as before; else the
 * CMS's redirect or a 404.
 */
export async function loadCity(slug: string): Promise<City> {
  const [doc, registry] = await Promise.all([
    cms()
      .bySlug<City>('cities', slug)
      .catch(() => null),
    registryCities(),
  ]);
  const known = registry?.find((c) => c.slug === slug);
  if (known) return cityPageOf(known, doc);
  if (doc) return doc;
  return pageOr404<City>('cities', slug, contentPath.city(slug));
}

export async function loadLocality(citySlug: string, slug: string) {
  const city = await loadCity(citySlug);
  const locality = await pageOr404<Locality>(
    'localities',
    slug,
    contentPath.locality(citySlug, slug),
  );
  const owner = populated<City>(locality.city)?.id ?? locality.city;
  if (owner !== city.id) notFound();
  return { city, locality };
}

/** The service page with this slug, Ops' before the CMS's; null when neither has one. */
export async function sitePage(slug: string): Promise<SiteServicePage | null> {
  const [ops, page] = await Promise.all([
    opsSiteLookup(slug),
    cms().bySlug<ServicePage>('service-pages', slug),
  ]);
  return pickSitePage(ops, page ? fromCms(page) : null);
}

/** The locality with this slug in the city, else the service page set in the city, else 404. */
export async function loadPlace(citySlug: string, slug: string) {
  const city = await loadCity(citySlug);
  const [locality, page] = await Promise.all([
    cms().bySlug<Locality>('localities', slug),
    sitePage(slug),
  ]);
  const choice = choosePlace(city.id, locality, page);
  if (choice.kind === 'none') {
    const movedTo = await cms().redirectFor('localities', contentPath.locality(citySlug, slug));
    if (movedTo) permanentRedirect(movedTo);
    notFound();
  }
  return { city, choice };
}

export async function localitiesOf(city: City) {
  const all = await cms().all<Locality>('localities');
  return all
    .filter((l) => (populated<City>(l.city)?.id ?? l.city) === city.id)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The services the site offers (lead forms, city lists): Ops pages first, then the CMS's. */
export const services = offeredServices;
