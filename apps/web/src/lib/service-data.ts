// Server-side glue for services (services-and-pages.md §6, §7): this deployment's core-api and CMS
// behind the rules in service-pages.ts. Lists fall back to the CMS's when core-api does not
// answer, so no page that lists services breaks.
import 'server-only';
import { cache } from 'react';
import { env } from './config';
import { cms } from './content';
import {
  found,
  mergeServices,
  opsServicePage,
  resolveService,
  serviceGroup,
  serviceIndex,
  type ServiceIndex,
} from './service-pages';
import type { ServicePage } from './types';

/** Ops' groups and published pages, or null when core-api cannot answer. */
export const opsIndex = cache(async (): Promise<ServiceIndex | null> =>
  found(await serviceIndex(env().CORE_API_URL)),
);

/** R1's published CMS service pages, as every page that lists services has read them. */
export const cmsServices = cache(() => cms().all<ServicePage>('service-pages'));

/** Every service the site offers: Ops pages first, then the CMS's they have not replaced. */
export const offeredServices = cache(async () => {
  const [index, pages] = await Promise.all([opsIndex(), cmsServices()]);
  return mergeServices(index, pages);
});

/** The Ops page with this slug for the composed city pages; `pickSitePage` weighs it with the CMS's. */
export const opsSiteLookup = cache((slug: string) => opsServicePage(env().CORE_API_URL, slug));

/** What `/services/<slug>` is: an Ops page, an Ops group, a CMS page, or nothing. */
export const resolveServiceSlug = cache((slug: string) =>
  resolveService({
    page: () => opsServicePage(env().CORE_API_URL, slug),
    group: () => serviceGroup(env().CORE_API_URL, slug),
    cms: () => cms().bySlug<ServicePage>('service-pages', slug),
  }),
);
