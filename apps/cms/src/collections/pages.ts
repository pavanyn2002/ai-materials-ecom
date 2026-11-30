// The page collections `web` renders (docs/design/content.md §2). Each has drafts and versions,
// public read of published documents only (C1), redirects when it moves (C2) and cache refresh
// on publish (C4).
import { CONTENT_PREFIXES, contentPath, RESERVED_SLUGS } from '@platform/contracts/content';
import type {
  CollectionAfterReadHook,
  CollectionBeforeChangeHook,
  CollectionConfig,
  Field,
  PayloadRequest,
} from 'payload';
import {
  editors,
  editorsOnlyField,
  publishedOrEditor,
  publishers,
  requirePublisher,
} from '../access';
import { serviceCodeField, slugField, titleField, UNITS } from '../fields';
import {
  hideWithoutConsent,
  redirectOnMove,
  requireGalleryConsent,
  revalidateOnChange,
  type ConsentCheck,
  type Notify,
  type PathOf,
  type PublicConsent,
} from '../hooks/publishing';

export interface PageDeps {
  notify: Notify;
  consent: ConsentCheck;
  publicConsent: PublicConsent;
}

const ROOMS = ['living', 'bedroom', 'kitchen', 'bathroom', 'kids', 'outdoor', 'office'];
const STYLES = ['contemporary', 'minimal', 'traditional', 'industrial', 'scandinavian', 'boho'];

export function page(
  slug: string,
  deps: PageDeps,
  options: {
    fields: Field[];
    pathOf: PathOf;
    useAsTitle?: string;
    beforeChange?: CollectionBeforeChangeHook[];
    afterRead?: CollectionAfterReadHook[];
  },
): CollectionConfig {
  const revalidate = revalidateOnChange(slug, deps.notify);
  return {
    slug,
    admin: { useAsTitle: options.useAsTitle ?? 'title', group: 'Pages' },
    versions: { drafts: true, maxPerDoc: 50 },
    access: {
      read: publishedOrEditor,
      readVersions: editors,
      create: editors,
      update: editors,
      // Deleting takes a live page down at once.
      delete: publishers,
    },
    hooks: {
      beforeChange: [requirePublisher, ...(options.beforeChange ?? [])],
      afterChange: [redirectOnMove(options.pathOf), revalidate.afterChange],
      afterDelete: [revalidate.afterDelete],
      afterRead: options.afterRead ?? [],
    },
    fields: options.fields,
  };
}

const prefixed =
  (collection: keyof typeof CONTENT_PREFIXES): PathOf =>
  async (doc) =>
    typeof doc['slug'] === 'string' ? contentPath.prefixed(collection, doc['slug']) : null;

/** A relationship may arrive as an id or, at depth, as the document. */
async function citySlug(city: unknown, req: PayloadRequest): Promise<string | null> {
  if (city && typeof city === 'object' && 'slug' in city) return String(city.slug);
  if (typeof city !== 'number' && typeof city !== 'string') return null;
  const found = await req.payload.findByID({
    collection: 'cities',
    id: city,
    depth: 0,
    overrideAccess: true,
    req,
  });
  return typeof found?.slug === 'string' ? found.slug : null;
}

const faqs: Field = {
  name: 'faqs',
  type: 'array',
  maxRows: 20,
  fields: [
    { name: 'question', type: 'text', required: true, maxLength: 200 },
    { name: 'answer', type: 'textarea', required: true, maxLength: 2000 },
  ],
};

export function pageCollections(deps: PageDeps): CollectionConfig[] {
  return [
    page('service-pages', deps, {
      pathOf: prefixed('service-pages'),
      fields: [
        titleField,
        slugField(),
        serviceCodeField(),
        { name: 'summary', type: 'textarea', required: true, maxLength: 300 },
        { name: 'body', type: 'richText' },
        faqs,
      ],
    }),
    page('cities', deps, {
      useAsTitle: 'name',
      pathOf: async (doc) =>
        typeof doc['slug'] === 'string' ? contentPath.city(doc['slug']) : null,
      fields: [
        { name: 'name', type: 'text', required: true, maxLength: 80 },
        slugField((value) =>
          typeof value !== 'string' || !/^[a-z]+(-[a-z]+)*$/.test(value)
            ? 'Use lowercase words joined by hyphens.'
            : (RESERVED_SLUGS as readonly string[]).includes(value)
              ? 'The site already uses this address.'
              : true,
        ),
        { name: 'state', type: 'text', required: true, maxLength: 80 },
        { name: 'served', type: 'checkbox', defaultValue: false },
        { name: 'intro', type: 'richText' },
      ],
    }),
    page('localities', deps, {
      useAsTitle: 'name',
      pathOf: async (doc, req) => {
        const city = await citySlug(doc['city'], req);
        return city && typeof doc['slug'] === 'string'
          ? contentPath.locality(city, doc['slug'])
          : null;
      },
      fields: [
        { name: 'city', type: 'relationship', relationTo: 'cities', required: true },
        { name: 'name', type: 'text', required: true, maxLength: 80 },
        slugField(),
        {
          name: 'pincodes',
          type: 'text',
          hasMany: true,
          validate: (value: unknown) =>
            Array.isArray(value) && value.every((p) => /^[1-9]\d{5}$/.test(String(p)))
              ? true
              : 'Pincodes have six digits.',
        },
        { name: 'intro', type: 'textarea', maxLength: 2000 },
      ],
    }),
    page('cost-guides', deps, {
      pathOf: prefixed('cost-guides'),
      fields: [
        titleField,
        slugField(),
        serviceCodeField(),
        { name: 'city', type: 'relationship', relationTo: 'cities' },
        {
          name: 'ranges',
          type: 'array',
          minRows: 1,
          maxRows: 20,
          fields: [
            { name: 'label', type: 'text', required: true, maxLength: 120 },
            { name: 'minRupees', type: 'number', required: true, min: 0 },
            {
              name: 'maxRupees',
              type: 'number',
              required: true,
              min: 0,
              validate: (value: unknown, { siblingData }: { siblingData: unknown }) => {
                const min = (siblingData as { minRupees?: number }).minRupees ?? 0;
                return typeof value === 'number' && value >= min ? true : 'At least the minimum.';
              },
            },
            { name: 'unit', type: 'select', required: true, options: [...UNITS] },
          ],
        },
        { name: 'drivers', type: 'textarea', maxLength: 2000 },
        { name: 'reviewedOn', type: 'date', required: true },
        { name: 'body', type: 'richText' },
      ],
    }),
    page('material-guides', deps, {
      pathOf: prefixed('material-guides'),
      fields: [
        titleField,
        slugField(),
        { name: 'categorySlug', type: 'text', required: true, maxLength: 120 },
        { name: 'body', type: 'richText' },
        { name: 'productSlugs', type: 'text', hasMany: true, maxRows: 12 },
      ],
    }),
    page('articles', deps, {
      pathOf: prefixed('articles'),
      fields: [
        titleField,
        slugField(),
        { name: 'cover', type: 'upload', relationTo: 'media' },
        { name: 'excerpt', type: 'textarea', required: true, maxLength: 300 },
        { name: 'body', type: 'richText' },
        { name: 'rooms', type: 'select', hasMany: true, options: ROOMS },
        { name: 'styles', type: 'select', hasMany: true, options: STYLES },
        { name: 'author', type: 'text', maxLength: 120 },
      ],
    }),
    page('galleries', deps, {
      pathOf: prefixed('galleries'),
      beforeChange: [requireGalleryConsent(deps.consent)],
      afterRead: [hideWithoutConsent(deps.publicConsent)],
      fields: [
        titleField,
        slugField(),
        { name: 'city', type: 'relationship', relationTo: 'cities' },
        { name: 'locality', type: 'relationship', relationTo: 'localities' },
        { name: 'serviceCodes', type: 'text', hasMany: true, maxRows: 10 },
        {
          name: 'images',
          type: 'array',
          minRows: 1,
          maxRows: 40,
          fields: [
            { name: 'image', type: 'upload', relationTo: 'media', required: true },
            { name: 'caption', type: 'text', maxLength: 200 },
          ],
        },
        { name: 'story', type: 'richText' },
        // C3: which project (never shown on the site) and which consent. The consent's id is
        // opaque and public: `web` asks Projects whether it is still active before showing the
        // gallery, so a withdrawal takes it off the site (compliance.md K6).
        {
          name: 'projectRef',
          type: 'text',
          maxLength: 64,
          access: { read: editorsOnlyField },
          admin: { position: 'sidebar' },
        },
        {
          name: 'consentRef',
          type: 'text',
          maxLength: 64,
          admin: { position: 'sidebar' },
        },
        {
          name: 'consentCheckedAt',
          type: 'date',
          access: { read: editorsOnlyField },
          admin: { position: 'sidebar', readOnly: true },
        },
      ],
    }),
  ];
}
