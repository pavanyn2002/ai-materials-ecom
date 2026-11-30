// Service groups and service pages (docs/design/services-and-pages.md §4): Ops write and publish
// them in the admin panel; the public site reads published pages of active services.
import { requirePrincipal } from '@platform/authz';
import { CONTENT_SLUG } from '@platform/contracts/content';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import {
  PAGE_FAQS_CEILING,
  PAGE_HIGHLIGHTS_CEILING,
  PAGE_IMAGES_CEILING,
  PAGE_STEPS_CEILING,
} from './rules';
import type { CatalogueService } from './service';
import type { PageCard, ServiceGroup, ServicePage } from './service-pages';

const READ = { auth: { permission: 'catalogue:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'catalogue:manage', kinds: ['staff'] } } as const;
const PUBLIC = { auth: { public: true }, rateLimit: { max: 240, timeWindow: '1 minute' } } as const;

const Code = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'a code');
const Slug = z.string().max(120).regex(CONTENT_SLUG, 'lowercase words joined by hyphens');
const MediaId = z.string().regex(/^med_[0-9A-HJKMNP-TV-Z]{26}$/);
const CodeParams = z.object({ code: Code });
const SlugParams = z.object({ slug: Slug });
const Position = z.number().int().min(0).max(10_000);
const Summary = z.string().trim().max(300).nullable();

const GroupDto = z.object({
  code: z.string(),
  name: z.string(),
  slug: z.string(),
  summary: z.string().nullable(),
  imageId: z.string().nullable(),
  position: z.number().int(),
  status: z.enum(['active', 'archived']),
  updatedAt: z.string(),
});
const Step = z.object({
  title: z.string().trim().min(2).max(80),
  text: z.string().trim().min(2).max(300),
});
const Faq = z.object({
  question: z.string().trim().min(5).max(200),
  answer: z.string().trim().min(2).max(1000),
});
const PageBody = z.object({
  slug: Slug,
  groupCode: Code.nullable(),
  headline: z.string().trim().min(2).max(120),
  summary: z.string().trim().min(2).max(300),
  body: z.string().max(5000).default(''),
  // The database's ceilings; `catalogue.pages.*` are the limits in force (adaptability.md §7).
  imageIds: z.array(MediaId).max(PAGE_IMAGES_CEILING).default([]),
  highlights: z.array(z.string().trim().min(2).max(120)).max(PAGE_HIGHLIGHTS_CEILING).default([]),
  steps: z.array(Step).max(PAGE_STEPS_CEILING).default([]),
  faqs: z.array(Faq).max(PAGE_FAQS_CEILING).default([]),
  seoTitle: z.string().trim().max(70).nullable().default(null),
  seoDescription: z.string().trim().max(160).nullable().default(null),
});
const PageDto = PageBody.extend({
  serviceCode: z.string(),
  status: z.enum(['draft', 'published']),
  publishedAt: z.string().nullable(),
  updatedBy: z.string(),
  updatedAt: z.string(),
});
const Image = z.object({
  id: z.string(),
  url: z.string().nullable(),
  variants: z.record(z.string(), z.string()),
});
const Card = z.object({
  slug: z.string(),
  serviceCode: z.string(),
  name: z.string(),
  headline: z.string(),
  summary: z.string(),
  image: Image.nullable(),
});
const PublicGroup = z.object({
  slug: z.string(),
  name: z.string(),
  summary: z.string().nullable(),
  image: Image.nullable(),
  pages: z.array(Card),
});

const groupOut = (g: ServiceGroup) => ({
  code: g.code,
  name: g.name,
  slug: g.slug,
  summary: g.summary,
  imageId: g.imageId,
  position: g.position,
  status: g.status,
  updatedAt: g.updatedAt.toISOString(),
});
const pageOut = (p: ServicePage) => ({
  serviceCode: p.serviceCode,
  slug: p.slug,
  groupCode: p.groupCode,
  headline: p.headline,
  summary: p.summary,
  body: p.body,
  imageIds: p.imageIds,
  highlights: p.highlights,
  steps: p.steps,
  faqs: p.faqs,
  seoTitle: p.seoTitle,
  seoDescription: p.seoDescription,
  status: p.status,
  publishedAt: p.publishedAt?.toISOString() ?? null,
  updatedBy: p.updatedBy,
  updatedAt: p.updatedAt.toISOString(),
});

type ImageRow = { id: string; url: string | null; variants: Record<string, string> };
const imageOf = (images: readonly ImageRow[], id: string | null) => {
  const found = id ? images.find((image) => image.id === id) : undefined;
  return found ? { id: found.id, url: found.url, variants: found.variants } : null;
};
const cardOut = (images: readonly ImageRow[]) => (c: PageCard) => ({
  slug: c.slug,
  serviceCode: c.serviceCode,
  name: c.name,
  headline: c.headline,
  summary: c.summary,
  image: imageOf(images, c.imageId),
});

const actorOf = (request: FastifyRequest) => ({
  userId: (requirePrincipal(request) as { userId: string }).userId,
  requestId: request.id,
});

export function registerServicePageRoutes(app: ZodApp, catalogue: CatalogueService): void {
  const { servicePages: pages } = catalogue;
  const tags = ['catalogue'];

  app.get(
    '/admin/catalogue/service-groups',
    {
      config: READ,
      schema: {
        operationId: 'listServiceGroups',
        tags,
        response: { 200: z.object({ groups: z.array(GroupDto) }) },
      },
    },
    async () => ({ groups: (await pages.groups()).map(groupOut) }),
  );

  app.post(
    '/admin/catalogue/service-groups',
    {
      config: MANAGE,
      schema: {
        operationId: 'createServiceGroup',
        tags,
        body: z.object({
          code: Code,
          name: z.string().trim().min(2).max(60),
          slug: Slug,
          summary: Summary.optional(),
          imageId: MediaId.nullable().optional(),
          position: Position.optional(),
        }),
        response: { 201: GroupDto },
      },
    },
    async (request, reply) => {
      reply.code(201);
      return groupOut(await pages.createGroup(request.body, actorOf(request)));
    },
  );

  app.patch(
    '/admin/catalogue/service-groups/:code',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateServiceGroup',
        tags,
        params: CodeParams,
        body: z.object({
          name: z.string().trim().min(2).max(60).optional(),
          slug: Slug.optional(),
          summary: Summary.optional(),
          imageId: MediaId.nullable().optional(),
          position: Position.optional(),
          status: z.enum(['active', 'archived']).optional(),
        }),
        response: { 200: GroupDto },
      },
    },
    async (request) =>
      groupOut(await pages.updateGroup(request.params.code, request.body, actorOf(request))),
  );

  app.get(
    '/admin/catalogue/services/:code/page',
    {
      config: READ,
      schema: {
        operationId: 'getServicePage',
        tags,
        params: CodeParams,
        response: { 200: PageDto },
      },
    },
    async (request) => pageOut(await pages.page(request.params.code)),
  );

  app.put(
    '/admin/catalogue/services/:code/page',
    {
      config: MANAGE,
      schema: {
        operationId: 'saveServicePage',
        tags,
        params: CodeParams,
        body: PageBody,
        response: { 200: PageDto },
      },
    },
    async (request) =>
      pageOut(await pages.savePage(request.params.code, request.body, actorOf(request))),
  );

  for (const publish of [true, false]) {
    app.post(
      `/admin/catalogue/services/:code/page/${publish ? 'publish' : 'unpublish'}`,
      {
        config: MANAGE,
        schema: {
          operationId: publish ? 'publishServicePage' : 'unpublishServicePage',
          tags,
          params: CodeParams,
          response: { 200: PageDto },
        },
      },
      async (request) =>
        pageOut(await pages.setPagePublished(request.params.code, publish, actorOf(request))),
    );
  }

  app.get(
    '/v1/catalogue/service-groups',
    {
      config: PUBLIC,
      schema: {
        operationId: 'listServiceGroupsPublic',
        tags,
        response: {
          200: z.object({ groups: z.array(PublicGroup), ungrouped: z.array(Card) }),
        },
      },
    },
    async () => {
      const index = await pages.publicIndex();
      const images = await pages.images([
        ...index.groups.flatMap(({ group, pages: p }) => [
          ...(group.imageId ? [group.imageId] : []),
          ...p.flatMap((c) => (c.imageId ? [c.imageId] : [])),
        ]),
        ...index.ungrouped.flatMap((c) => (c.imageId ? [c.imageId] : [])),
      ]);
      return {
        groups: index.groups.map(({ group, pages: p }) => ({
          slug: group.slug,
          name: group.name,
          summary: group.summary,
          image: imageOf(images, group.imageId),
          pages: p.map(cardOut(images)),
        })),
        ungrouped: index.ungrouped.map(cardOut(images)),
      };
    },
  );

  app.get(
    '/v1/catalogue/service-groups/:slug',
    {
      config: PUBLIC,
      schema: {
        operationId: 'getServiceGroupPublic',
        tags,
        params: SlugParams,
        response: { 200: PublicGroup },
      },
    },
    async (request) => {
      const { group, pages: p } = await pages.publicGroup(request.params.slug);
      const images = await pages.images([
        ...(group.imageId ? [group.imageId] : []),
        ...p.flatMap((c) => (c.imageId ? [c.imageId] : [])),
      ]);
      return {
        slug: group.slug,
        name: group.name,
        summary: group.summary,
        image: imageOf(images, group.imageId),
        pages: p.map(cardOut(images)),
      };
    },
  );

  app.get(
    '/v1/catalogue/service-pages/:slug',
    {
      config: PUBLIC,
      schema: {
        operationId: 'getServicePagePublic',
        tags,
        params: SlugParams,
        response: {
          200: z.object({
            slug: z.string(),
            headline: z.string(),
            summary: z.string(),
            body: z.string(),
            images: z.array(Image),
            highlights: z.array(z.string()),
            steps: z.array(z.object({ title: z.string(), text: z.string() })),
            faqs: z.array(z.object({ question: z.string(), answer: z.string() })),
            seoTitle: z.string().nullable(),
            seoDescription: z.string().nullable(),
            publishedAt: z.string().nullable(),
            updatedAt: z.string(),
            service: z.object({ code: z.string(), name: z.string() }),
            group: z.object({ slug: z.string(), name: z.string() }).nullable(),
            workItems: z.array(
              z.object({
                id: z.string(),
                name: z.string(),
                unit: z.string(),
                description: z.string(),
                includesMaterials: z.boolean(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const { page, service, group, workItems } = await pages.publicPage(request.params.slug);
      const images = await pages.images(page.imageIds);
      return {
        slug: page.slug,
        headline: page.headline,
        summary: page.summary,
        body: page.body,
        // In the page's order, ready ones only.
        images: page.imageIds
          .map((id) => imageOf(images, id))
          .filter((image): image is NonNullable<typeof image> => image !== null),
        highlights: page.highlights,
        steps: page.steps,
        faqs: page.faqs,
        seoTitle: page.seoTitle,
        seoDescription: page.seoDescription,
        publishedAt: page.publishedAt?.toISOString() ?? null,
        updatedAt: page.updatedAt.toISOString(),
        service: { code: service.code, name: service.name },
        group: group ? { slug: group.slug, name: group.name } : null,
        workItems: workItems.map((w) => ({
          id: w.id,
          name: w.name,
          unit: w.unit,
          description: w.description,
          includesMaterials: w.includesMaterials,
        })),
      };
    },
  );
}
