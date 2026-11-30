// Server-side glue for content pages: the CMS reader for this deployment, a page or its
// redirect or a 404 (C2), and page metadata from the CMS's SEO fields.
import 'server-only';
import { brand as shipped, type BrandConfig } from '@brand/config';
import type { Metadata } from 'next';
import { isSitePath } from '@platform/contracts/content';
import { notFound, permanentRedirect } from 'next/navigation';
import { cmsReader, type ContentDoc } from './cms';
import { env } from './config';
import { runtimeBrand } from './brand';
import { getLocale } from '../i18n/server';
import { localeAlternates, openGraphLocale } from '../i18n/seo';

export const cms = () => cmsReader(env().CMS_URL);
export const siteUrl = () => env().WEB_URL;
export const absolute = (path: string) => new URL(path, siteUrl()).toString();

/** The published page, else where it moved on this site (301), else 404. */
export async function pageOr404<T extends ContentDoc>(
  collection: string,
  slug: string,
  path: string,
): Promise<T> {
  const page = await cms().bySlug<T>(collection, slug);
  if (page) return page;
  const movedTo = await cms().redirectFor(collection, path);
  if (isSitePath(movedTo)) permanentRedirect(movedTo);
  notFound();
}

export async function metadataFor(
  doc: ContentDoc,
  path: string,
  description: string,
): Promise<Metadata> {
  // The brand in force (R2-75), else the shipped one.
  const brand: BrandConfig = await runtimeBrand().catch(() => shipped);
  const title = doc.meta?.title ?? `${doc.title ?? doc.name ?? ''} | ${brand.names.product}`;
  const summary = doc.meta?.description ?? description;
  const image = typeof doc.meta?.image === 'object' ? doc.meta?.image?.url : undefined;
  // The page in the language it is read in, and in the other two (R3-02, i18n.md §6).
  const locale = await getLocale();
  const alternates = localeAlternates(siteUrl(), path, locale);
  return {
    title: { absolute: title },
    description: summary,
    alternates,
    openGraph: {
      title,
      description: summary,
      url: alternates.canonical,
      siteName: brand.names.product,
      ...openGraphLocale(locale),
      type: 'article',
      ...(image ? { images: [image] } : {}),
    },
  };
}
