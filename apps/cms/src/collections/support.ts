// The collections behind the pages (docs/design/content.md §2): editors (staff, C6), images,
// redirects (C2) and the homepage.
import type { AuthStrategy, CollectionConfig, GlobalConfig } from 'payload';
import { editors, isEditor, publishers, requirePublisher } from '../access';
import { serviceCodeField } from '../fields';
import { contentTag, isSitePath } from '@platform/contracts/content';
import type { Notify } from '../hooks/publishing';

/** Staff who have opened the CMS; who they are and what they may do comes from Identity. */
export function editorsCollection(strategy: AuthStrategy): CollectionConfig {
  return {
    slug: 'editors',
    admin: { useAsTitle: 'displayName', group: 'Admin' },
    auth: { disableLocalStrategy: true, strategies: [strategy] },
    access: {
      read: editors,
      // The sign-in strategy creates editors; nobody else does.
      create: () => false,
      update: () => false,
      delete: () => false,
    },
    fields: [
      { name: 'identityUserId', type: 'text', required: true, unique: true, index: true },
      { name: 'displayName', type: 'text' },
    ],
  };
}

export const media: CollectionConfig = {
  slug: 'media',
  admin: { group: 'Pages' },
  access: { read: () => true, create: editors, update: editors, delete: editors },
  upload: {
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    // sharp writes these without EXIF, so no location leaves a site photo (plan §5.5).
    imageSizes: [
      { name: 'thumb', width: 320 },
      { name: 'card', width: 768 },
      { name: 'hero', width: 1600 },
    ],
    formatOptions: { format: 'webp', options: { quality: 82 } },
  },
  fields: [{ name: 'alt', type: 'text', required: true, maxLength: 200 }],
};

const sitePath = (value: unknown) =>
  isSitePath(value) || 'A path on this site, such as /services/floor-tiling.';

export const redirects: CollectionConfig = {
  slug: 'redirects',
  admin: { useAsTitle: 'from', group: 'Admin' },
  // A redirect is live as soon as it is saved, so it needs publish, and it stays on the site.
  access: { read: () => true, create: publishers, update: publishers, delete: publishers },
  fields: [
    { name: 'from', type: 'text', required: true, unique: true, index: true, validate: sitePath },
    { name: 'to', type: 'text', required: true, validate: sitePath },
  ],
};

export function homepage(notify: Notify): GlobalConfig {
  return {
    slug: 'homepage',
    versions: { drafts: true, max: 50 },
    access: {
      read: (args) => (isEditor(args) ? true : { _status: { equals: 'published' } }),
      update: editors,
    },
    hooks: {
      beforeChange: [requirePublisher],
      afterChange: [
        async ({ doc, previousDoc }) => {
          const wasLive = (previousDoc as { _status?: string } | undefined)?._status;
          if (doc._status === 'published' || wasLive === 'published') {
            await notify({ tags: [contentTag('homepage')] });
          }
          return doc;
        },
      ],
    },
    fields: [
      { name: 'heroTitle', type: 'text', required: true, maxLength: 120 },
      { name: 'heroText', type: 'textarea', maxLength: 400 },
      {
        name: 'featuredServices',
        type: 'array',
        maxRows: 12,
        fields: [serviceCodeField()],
      },
      { name: 'featuredCollections', type: 'text', hasMany: true, maxRows: 6 },
      { name: 'featuredArticles', type: 'relationship', relationTo: 'articles', hasMany: true },
      { name: 'featuredGalleries', type: 'relationship', relationTo: 'galleries', hasMany: true },
    ],
  };
}
