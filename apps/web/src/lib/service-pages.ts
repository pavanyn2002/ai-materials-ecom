// Service groups and pages Ops write in the admin panel (services-and-pages.md §4, §6, §7): read
// from core-api's public routes, cached five minutes like package lists, and merged with R1's CMS
// service pages by slug, the Ops page winning (S4), so nothing that was on the site disappears.
import { CONTENT_SLUG, contentPath } from '@platform/contracts/content';
import { z } from 'zod';
import type { ContentDoc, Lexical, Seo } from './cms';
import type { Image } from './image';

/** A page Ops publish shows within five minutes (§9 Q2), as package lists do (public-site.md Q12). */
export const SERVICE_PAGES_TTL_SECONDS = 300;
export const SERVICE_PAGES_TAG = 'catalogue:service-pages';

type Fetch = (input: string, init: RequestInit & { next?: unknown }) => Promise<Response>;

const ImageDto = z.object({
  id: z.string(),
  url: z.string().nullable(),
  variants: z.record(z.string(), z.string()),
});
type ImageDto = z.infer<typeof ImageDto>;

const Card = z.object({
  slug: z.string(),
  serviceCode: z.string(),
  name: z.string(),
  headline: z.string(),
  summary: z.string(),
  image: ImageDto.nullable(),
});
export type ServiceCardDto = z.infer<typeof Card>;

const Group = z.object({
  slug: z.string(),
  name: z.string(),
  summary: z.string().nullable(),
  image: ImageDto.nullable(),
  pages: z.array(Card),
});
export type ServiceGroup = z.infer<typeof Group>;

const Index = z.object({ groups: z.array(Group), ungrouped: z.array(Card) });
export type ServiceIndex = z.infer<typeof Index>;

const WorkItem = z.object({
  id: z.string(),
  name: z.string(),
  unit: z.string(),
  description: z.string(),
  includesMaterials: z.boolean(),
});
export type WorkItem = z.infer<typeof WorkItem>;

const Page = z.object({
  slug: z.string(),
  headline: z.string(),
  summary: z.string(),
  body: z.string(),
  images: z.array(ImageDto),
  highlights: z.array(z.string()),
  steps: z.array(z.object({ title: z.string(), text: z.string() })),
  faqs: z.array(z.object({ question: z.string(), answer: z.string() })),
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
  publishedAt: z.string().nullable(),
  updatedAt: z.string(),
  service: z.object({ code: z.string(), name: z.string() }),
  group: z.object({ slug: z.string(), name: z.string() }).nullable(),
  workItems: z.array(WorkItem),
});
export type OpsServicePage = z.infer<typeof Page>;

/** What a read found: the thing, a clean "no such page" (404), or core-api not answering. */
export type Lookup<T> =
  { status: 'found'; value: T } | { status: 'missing' } | { status: 'failed' };

async function read<T>(
  coreApiUrl: string,
  path: string,
  schema: z.ZodType<T>,
  tags: string[],
  fetchImpl: Fetch,
): Promise<Lookup<T>> {
  try {
    const res = await fetchImpl(new URL(path, coreApiUrl).toString(), {
      next: { tags, revalidate: SERVICE_PAGES_TTL_SECONDS },
    });
    if (res.status === 404) return { status: 'missing' };
    if (!res.ok) return { status: 'failed' };
    const parsed = schema.safeParse(await res.json());
    return parsed.success ? { status: 'found', value: parsed.data } : { status: 'failed' };
  } catch {
    return { status: 'failed' };
  }
}

/** The active groups in Ops' order with their published pages, then the ungrouped pages. */
export const serviceIndex = (coreApiUrl: string, fetchImpl: Fetch = fetch) =>
  read(coreApiUrl, '/v1/catalogue/service-groups', Index, [SERVICE_PAGES_TAG], fetchImpl);

/** One active group and its published pages; a malformed slug is no page, without a call. */
export async function serviceGroup(
  coreApiUrl: string,
  slug: string,
  fetchImpl: Fetch = fetch,
): Promise<Lookup<ServiceGroup>> {
  if (!CONTENT_SLUG.test(slug)) return { status: 'missing' };
  return read(
    coreApiUrl,
    `/v1/catalogue/service-groups/${slug}`,
    Group,
    [SERVICE_PAGES_TAG, `service-group:${slug}`],
    fetchImpl,
  );
}

/** One published page of an active service, with its group and work items. */
export async function opsServicePage(
  coreApiUrl: string,
  slug: string,
  fetchImpl: Fetch = fetch,
): Promise<Lookup<OpsServicePage>> {
  if (!CONTENT_SLUG.test(slug)) return { status: 'missing' };
  return read(
    coreApiUrl,
    `/v1/catalogue/service-pages/${slug}`,
    Page,
    [SERVICE_PAGES_TAG, `service-page:${slug}`],
    fetchImpl,
  );
}

/** The value of a lookup, or null when it was missing or failed (lists fall back to the CMS). */
export const found = <T>(lookup: Lookup<T>): T | null =>
  lookup.status === 'found' ? lookup.value : null;

/** Media's variants as the shop's images take them (media.md: thumb 320, medium 1280). */
export function imageOf(image: ImageDto | null): Image | null {
  if (!image?.url) return null;
  return {
    id: image.id,
    url: image.url,
    thumb: image.variants['thumb'] ?? null,
    medium: image.variants['medium'] ?? null,
  };
}

/** Plain text (§1 S5) in paragraphs: blank lines split them, single line breaks join. */
export function bodyParagraphs(body: string): string[] {
  return body
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .map((paragraph) => paragraph.replace(/\s*\n\s*/g, ' ').trim())
    .filter((paragraph) => paragraph.length > 0);
}

/** Groups and pages share `/services/<slug>` with R1's CMS pages (S4). */
export const servicePath = (slug: string) => contentPath.prefixed('service-pages', slug);

/** A service as the site lists it, whichever side wrote its page. */
export interface ServiceListing {
  source: 'ops' | 'cms';
  slug: string;
  href: string;
  serviceCode: string;
  title: string;
  summary: string;
  image: Image | null;
  /** When the page last changed; Ops cards do not say, so the epoch (as the shop's pages). */
  updatedAt: string;
}

/** The fields of an R1 CMS service page a list needs. */
export interface CmsServiceLike {
  slug: string;
  serviceCode: string;
  title: string;
  summary: string;
  updatedAt: string;
}

const EPOCH = new Date(0).toISOString();

const fromCard = (card: ServiceCardDto): ServiceListing => ({
  source: 'ops',
  slug: card.slug,
  href: servicePath(card.slug),
  serviceCode: card.serviceCode,
  title: card.name,
  summary: card.summary,
  image: imageOf(card.image),
  updatedAt: EPOCH,
});

const fromCmsListing = (page: CmsServiceLike): ServiceListing => ({
  source: 'cms',
  slug: page.slug,
  href: servicePath(page.slug),
  serviceCode: page.serviceCode,
  title: page.title,
  summary: page.summary,
  image: null,
  updatedAt: page.updatedAt,
});

/** A group's published pages as the site lists them. */
export const groupListings = (group: ServiceGroup) => group.pages.map(fromCard);

/** A page's ready photos in Ops' order. */
export const photosOf = (images: readonly ImageDto[]): Image[] =>
  images.map(imageOf).filter((image): image is Image => image !== null);

/** Every published Ops card, groups in order then the ungrouped, each slug once. */
export function opsCards(index: ServiceIndex | null): ServiceCardDto[] {
  if (!index) return [];
  const seen = new Set<string>();
  return [...index.groups.flatMap((g) => g.pages), ...index.ungrouped].filter((card) => {
    if (seen.has(card.slug)) return false;
    seen.add(card.slug);
    return true;
  });
}

/** Slugs at `/services/<slug>` that core-api answers: its pages and its groups (S4). */
const opsSlugs = (index: ServiceIndex | null) =>
  new Set([...opsCards(index).map((c) => c.slug), ...(index?.groups ?? []).map((g) => g.slug)]);

/** CMS pages no Ops page or group has taken, by title. */
function cmsLeft(index: ServiceIndex | null, cms: readonly CmsServiceLike[]): ServiceListing[] {
  const taken = opsSlugs(index);
  return cms
    .filter((page) => !taken.has(page.slug))
    .map(fromCmsListing)
    .sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * The services the site offers: Ops pages first, in Ops' order, then the CMS pages they have not
 * replaced. Without core-api (null) it is the CMS's list, so no page that lists services breaks.
 */
export function mergeServices(
  index: ServiceIndex | null,
  cms: readonly CmsServiceLike[],
): ServiceListing[] {
  return [...opsCards(index).map(fromCard), ...cmsLeft(index, cms)];
}

export interface IndexSection {
  slug: string;
  href: string;
  name: string;
  summary: string | null;
  services: ServiceListing[];
}

/** `/services`: each group with its services, then "More services" (ungrouped and the CMS's). */
export function servicesIndex(index: ServiceIndex | null, cms: readonly CmsServiceLike[]) {
  const groups: IndexSection[] = (index?.groups ?? [])
    .filter((group) => group.pages.length > 0)
    .map((group) => ({
      slug: group.slug,
      href: servicePath(group.slug),
      name: group.name,
      summary: group.summary,
      services: groupListings(group),
    }));
  const grouped = new Set(groups.flatMap((g) => g.services.map((s) => s.slug)));
  const more = [
    ...(index?.ungrouped ?? []).filter((card) => !grouped.has(card.slug)).map(fromCard),
    ...cmsLeft(index, cms),
  ];
  return { groups, more };
}

/** The longest search `/services` takes (the "Search services" box, TF-UI-10). */
export const SERVICE_QUERY_MAX = 80;

/** `?q=` as a search: trimmed, at most SERVICE_QUERY_MAX characters, or none. */
export function serviceQuery(value: string | undefined): string | null {
  const query = value?.trim().slice(0, SERVICE_QUERY_MAX) ?? '';
  return query.length > 0 ? query : null;
}

/**
 * `/services?q=`: the services whose name or summary has every word of the search, with the groups
 * that keep any; a group whose own name matches keeps all its services. Case and accents aside.
 */
export function searchIndex(
  view: { groups: readonly IndexSection[]; more: readonly ServiceListing[] },
  query: string | null,
): { groups: IndexSection[]; more: ServiceListing[] } {
  if (!query) return { groups: [...view.groups], more: [...view.more] };
  const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const words = fold(query).split(/\s+/).filter(Boolean);
  const has = (...texts: (string | null)[]) => {
    const text = fold(texts.filter(Boolean).join(' '));
    return words.every((word) => text.includes(word));
  };
  const matches = (service: ServiceListing) => has(service.title, service.summary);
  const groups = view.groups
    .map((group) =>
      has(group.name, group.summary)
        ? group
        : { ...group, services: group.services.filter(matches) },
    )
    .filter((group) => group.services.length > 0);
  return { groups, more: view.more.filter(matches) };
}

/**
 * The homepage's services: every Ops page (Ops publish what they want shown), then the CMS pages
 * the homepage features by service code (all of them when it names none).
 */
export function homeServices(
  offered: readonly ServiceListing[],
  featuredCodes: ReadonlySet<string>,
): ServiceListing[] {
  return offered.filter(
    (s) => s.source === 'ops' || featuredCodes.size === 0 || featuredCodes.has(s.serviceCode),
  );
}

export type ServiceRoute<C> =
  | { kind: 'ops-page'; page: OpsServicePage }
  | { kind: 'group'; group: ServiceGroup }
  | { kind: 'cms'; page: C }
  | { kind: 'none' };

/**
 * `/services/<slug>`: the Ops page, else the Ops group, else R1's CMS page (§1, §7). With core-api
 * down a CMS page still renders; a slug only core-api could answer throws (the site's error
 * page), never a 404 that would drop a live page from search.
 */
export async function resolveService<C>(sources: {
  page: () => Promise<Lookup<OpsServicePage>>;
  group: () => Promise<Lookup<ServiceGroup>>;
  cms: () => Promise<C | null>;
}): Promise<ServiceRoute<C>> {
  const [page, group, cms] = await Promise.all([sources.page(), sources.group(), sources.cms()]);
  if (page.status === 'found') return { kind: 'ops-page', page: page.value };
  if (group.status === 'found') return { kind: 'group', group: group.value };
  if (cms) return { kind: 'cms', page: cms };
  if (page.status === 'failed' || group.status === 'failed') {
    throw new Error('core-api did not answer for a service page');
  }
  return { kind: 'none' };
}

/** A service page as the composed city and locality pages render it, from either side. */
export interface SiteServicePage {
  source: 'ops' | 'cms';
  slug: string;
  serviceCode: string;
  title: string;
  summary: string;
  body:
    { kind: 'rich'; value: Lexical | null | undefined } | { kind: 'plain'; paragraphs: string[] };
  faqs: { question: string; answer: string }[];
  /** An Ops page carries its work items; a CMS page's come from Catalogue (null). */
  workItems: WorkItem[] | null;
  updatedAt: string;
}

export const fromOps = (page: OpsServicePage): SiteServicePage => ({
  source: 'ops',
  slug: page.slug,
  serviceCode: page.service.code,
  title: page.service.name,
  summary: page.summary,
  body: { kind: 'plain', paragraphs: bodyParagraphs(page.body) },
  faqs: page.faqs,
  workItems: page.workItems,
  updatedAt: page.updatedAt,
});

export const fromCms = (
  page: CmsServiceLike & {
    body?: Lexical | null;
    faqs?: { question: string; answer: string }[] | null;
  },
): SiteServicePage => ({
  source: 'cms',
  slug: page.slug,
  serviceCode: page.serviceCode,
  title: page.title,
  summary: page.summary,
  body: { kind: 'rich', value: page.body },
  faqs: page.faqs ?? [],
  workItems: null,
  updatedAt: page.updatedAt,
});

/** A service page as a content document, for `metadataFor`; SEO fields only when given. */
export const contentDoc = (
  page: Pick<SiteServicePage, 'slug' | 'title' | 'updatedAt'>,
  meta: Seo = {},
): ContentDoc => ({
  id: 0,
  slug: page.slug,
  title: page.title,
  updatedAt: page.updatedAt,
  createdAt: page.updatedAt,
  meta,
});

/** The page's SEO fields as the CMS's (`metadataFor` reads them); the first photo for sharing. */
export function opsPageSeo(page: OpsServicePage) {
  const image = imageOf(page.images[0] ?? null);
  return {
    title: page.seoTitle,
    description: page.seoDescription,
    image: image ? { url: image.medium ?? image.url } : null,
  };
}

/**
 * A composed city page's service: Ops' page, else the CMS's. core-api not answering when the CMS has
 * no page is an error, not a 404, so a live Ops-only page is never reported gone (§7).
 */
export function pickSitePage(
  ops: Lookup<OpsServicePage>,
  cmsPage: SiteServicePage | null,
): SiteServicePage | null {
  if (ops.status === 'found') return fromOps(ops.value);
  if (cmsPage) return cmsPage;
  if (ops.status === 'failed') throw new Error('core-api did not answer for this service page');
  return null;
}
