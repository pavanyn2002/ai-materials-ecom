// Builds the Payload config from its dependencies (docs/design/content.md), so tests pass fakes
// for Identity, `web` and the consent check. `payload.config.ts` passes the real ones.
import { brand } from '@brand/config';
import { COMBINED_VIEW, type EditionPart, type EditionView } from '@platform/kernel';
import { postgresAdapter } from '@payloadcms/db-postgres';
import { lexicalEditor } from '@payloadcms/richtext-lexical';
import { seoPlugin } from '@payloadcms/plugin-seo';
import { s3Storage } from '@payloadcms/storage-s3';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, type CollectionConfig, type Plugin } from 'payload';
import sharp from 'sharp';
import { staffStrategy, type FetchStaff } from './auth/staff';
import { coursesCollection } from './collections/courses';
import { eventsCollection } from './collections/events';
import { pageCollections } from './collections/pages';
import { editorsCollection, homepage, media, redirects } from './collections/support';
import { courseSyncUnavailable, type CourseSync } from './hooks/courses';
import type { ConsentCheck, Notify, PublicConsent } from './hooks/publishing';
import type { CmsEnv } from './lib/config';

const dirname = path.dirname(fileURLToPath(import.meta.url));

/** The largest file an editor may upload. */
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

export interface CmsDeps {
  env: Pick<
    CmsEnv,
    | 'DATABASE_URL'
    | 'PAYLOAD_SECRET'
    | 'CMS_URL'
    | 'MEDIA_BUCKET'
    | 'MEDIA_PUBLIC_BASE_URL'
    | 'AWS_REGION'
    | 'AWS_ENDPOINT_URL_S3'
  >;
  fetchStaff: FetchStaff;
  notify: Notify;
  consent: ConsentCheck;
  /** Whether the public may see a gallery's photos now (R1-52). */
  publicConsent: PublicConsent;
  /** Growth, which takes published courses (certification.md §6); none: courses stay drafts. */
  courses?: CourseSync;
  /** The edition in force (editions.md §4.4); none: Combined, every collection shown. */
  edition?: () => EditionView;
}

/** The collections of one product (editions-map.md apps §3); the rest are the shared base. */
export const COLLECTION_PARTS: Readonly<Record<string, EditionPart>> = {
  'service-pages': 'catalogue.services',
  'cost-guides': 'catalogue.services',
  galleries: 'projects',
  courses: 'growth.certification',
  'material-guides': 'catalogue.products',
  events: 'commerce',
};

/**
 * A collection as editors see it in this edition: one of a product the edition leaves out is
 * hidden from the admin (its rows stay, E2, and the site never asks for them).
 */
export function inEdition(
  collection: CollectionConfig,
  edition: () => EditionView,
): CollectionConfig {
  const part = COLLECTION_PARTS[collection.slug];
  if (!part) return collection;
  return { ...collection, admin: { ...collection.admin, hidden: () => !edition().parts[part] } };
}

const PAGES = [
  'service-pages',
  'cities',
  'localities',
  'cost-guides',
  'material-guides',
  'articles',
  'galleries',
  'events',
] as const;

/** CMS images in the media bucket under `public/cms/`, read publicly as catalogue images are. */
export function storage(env: CmsDeps['env']): Plugin[] {
  if (!env.MEDIA_BUCKET || !env.MEDIA_PUBLIC_BASE_URL) return [];
  const base = env.MEDIA_PUBLIC_BASE_URL.replace(/\/$/, '');
  return [
    s3Storage({
      bucket: env.MEDIA_BUCKET,
      collections: {
        media: {
          prefix: 'public/cms',
          disablePayloadAccessControl: true,
          generateFileURL: ({ filename, prefix }) => `${base}/${prefix}/${filename}`,
        },
      },
      config: {
        region: env.AWS_REGION,
        ...(env.AWS_ENDPOINT_URL_S3
          ? { endpoint: env.AWS_ENDPOINT_URL_S3, forcePathStyle: true }
          : {}),
      },
    }),
  ];
}

type TitledDoc = { title?: string | null; name?: string | null; heroTitle?: string | null };

/** The default search-result title: the page's own title, then the product name. */
export const seoTitle = (doc: TitledDoc) => {
  const own = doc.title ?? doc.name ?? doc.heroTitle;
  return own ? `${own} | ${brand.names.product}` : brand.names.product;
};

export function cmsConfig(deps: CmsDeps) {
  const edition = deps.edition ?? (() => COMBINED_VIEW);
  return buildConfig({
    secret: deps.env.PAYLOAD_SECRET,
    serverURL: deps.env.CMS_URL,
    // Cookie-authenticated writes come only from the CMS's own pages (with SameSite=Lax).
    csrf: [deps.env.CMS_URL],
    admin: {
      user: 'editors',
      meta: { titleSuffix: ` | ${brand.names.ops} content` },
      importMap: { baseDir: dirname },
      components: { beforeLogin: ['/components/staff-sign-in#StaffSignIn'] },
    },
    editor: lexicalEditor(),
    db: postgresAdapter({
      pool: { connectionString: deps.env.DATABASE_URL },
      // The cms_rw role owns only `cms` (ADR-0003); migrations, never push (design §2).
      schemaName: 'cms',
      push: false,
      migrationDir: path.resolve(dirname, 'migrations'),
    }),
    collections: [
      editorsCollection(staffStrategy(deps.fetchStaff)),
      media,
      redirects,
      ...pageCollections(deps),
      eventsCollection(deps),
      coursesCollection(deps.courses ?? courseSyncUnavailable),
    ].map((collection) => inEdition(collection, edition)),
    globals: [homepage(deps.notify)],
    sharp,
    // R1-52: a photo for the site is never this big; the cap keeps uploads off the server's memory.
    upload: { limits: { fileSize: MAX_UPLOAD_BYTES } },
    graphQL: { disable: true },
    telemetry: false,
    typescript: { outputFile: path.resolve(dirname, 'payload-types.ts') },
    plugins: [
      seoPlugin({
        collections: [...PAGES],
        globals: ['homepage'],
        uploadsCollection: 'media',
        tabbedUI: true,
        generateTitle: ({ doc }) => seoTitle(doc as TitledDoc),
      }),
      ...storage(deps.env),
    ],
  });
}
