// The CMS documents `web` renders (docs/design/content.md §2), as the content API returns them
// at depth 1: relationships arrive as documents, uploads as media with their URLs.
import type { CityStatus } from '@platform/contracts/cities';
import type { ContentDoc, Lexical } from './cms';

export interface Media {
  url?: string | null;
  alt?: string | null;
  width?: number | null;
  height?: number | null;
  sizes?: Record<string, { url?: string | null; width?: number | null; height?: number | null }>;
}

export interface ServicePage extends ContentDoc {
  title: string;
  serviceCode: string;
  summary: string;
  body?: Lexical | null;
  faqs?: { question: string; answer: string }[] | null;
}

export interface City extends ContentDoc {
  name: string;
  state: string;
  served?: boolean | null;
  /** The registry's launch status (cities.md C4), when core-api knows the city. */
  status?: CityStatus | null;
  intro?: Lexical | null;
}

export interface Locality extends ContentDoc {
  name: string;
  city: City | number;
  pincodes?: string[] | null;
  intro?: string | null;
}

export interface CostGuide extends ContentDoc {
  title: string;
  serviceCode: string;
  city?: City | number | null;
  ranges: { label: string; minRupees: number; maxRupees: number; unit: string }[];
  drivers?: string | null;
  reviewedOn: string;
  body?: Lexical | null;
}

export interface MaterialGuide extends ContentDoc {
  title: string;
  categorySlug: string;
  body?: Lexical | null;
}

export interface Article extends ContentDoc {
  title: string;
  excerpt: string;
  cover?: Media | number | null;
  body?: Lexical | null;
  author?: string | null;
}

export interface Gallery extends ContentDoc {
  title: string;
  /** The customer's consent (compliance.md K6): opaque, checked before the gallery shows. */
  consentRef?: string | null;
  city?: City | number | null;
  locality?: Locality | number | null;
  images: { image: Media | number; caption?: string | null }[];
  story?: Lexical | null;
}

export interface Homepage {
  heroTitle: string;
  heroText?: string | null;
  featuredServices?: { serviceCode: string }[] | null;
  /** Catalogue collections by slug, in the order shown, at most 6 (marketplace-operations Q1). */
  featuredCollections?: string[] | null;
  featuredArticles?: (Article | number)[] | null;
  featuredGalleries?: (Gallery | number)[] | null;
}

/** A relationship at depth 1 is the document; an id means it was not populated (or unpublished). */
export const populated = <T extends object>(value: T | number | null | undefined): T | null =>
  value && typeof value === 'object' ? value : null;
