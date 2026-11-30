// Documents & Media routes (docs/design/media.md §4). Clients sign and complete uploads and read
// files; `workers` records variants and rendered PDFs; services request documents.
import { requirePrincipal } from '@platform/authz';
import type { ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { PURPOSES, UPLOADABLE_PURPOSES } from './purposes';
import { MEDIA_STATUSES } from './schema';
import type { MediaObject, MediaService } from './service';

/**
 * Uploads one person may sign a minute (R1-52), counted per person: Ops' server signs for all its
 * staff from one address.
 */
const UPLOADS_PER_MINUTE = 60;

const MediaId = z.string().regex(/^med_[0-9A-HJKMNP-TV-Z]{26}$/);
const Params = z.object({ mediaId: MediaId });
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

const Media = z.object({
  id: z.string(),
  purpose: z.string(),
  status: z.enum(MEDIA_STATUSES),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  sha256: z.string().nullable(),
  expiresAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

/**
 * An image's measurements for the listing checks (listing-extraction.md §6), when the workers send
 * them as `{ quality: { width, height, sharpness } }`. Read by hand rather than declared as the
 * route's body: callers that send no body (earlier workers, fixtures) record the variants alone,
 * and anything else that is not valid measurements is refused.
 */
const Measurements = z.object({
  quality: z
    .object({
      width: z.number().int().min(0).max(100_000),
      height: z.number().int().min(0).max(100_000),
      sharpness: z.number().min(0).max(1_000_000),
    })
    .optional(),
});

function measurementsOf(body: unknown) {
  if (body === undefined || body === null || body === '') return undefined;
  const parsed = Measurements.safeParse(body);
  if (!parsed.success) {
    throw new AppError('VALIDATION_FAILED', 400, 'The measurements are not valid.');
  }
  return parsed.data.quality;
}

const out = (row: MediaObject) => ({
  id: row.id,
  purpose: row.purpose,
  status: row.status,
  contentType: row.contentType,
  sizeBytes: row.sizeBytes,
  sha256: row.sha256,
  expiresAt: row.expiresAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
});

export function registerMediaRoutes(app: ZodApp, media: MediaService): void {
  app.post(
    '/v1/media/uploads',
    {
      config: {
        auth: { authenticated: true, kinds: ['user', 'staff'] },
        rateLimit: {
          max: UPLOADS_PER_MINUTE,
          timeWindow: '1 minute',
          keyGenerator: (request) => {
            const principal = request.principal;
            return principal && principal.kind !== 'service' ? principal.userId : request.ip;
          },
        },
      },
      schema: {
        operationId: 'requestUpload',
        tags: ['media'],
        body: z.object({
          purpose: z.enum(UPLOADABLE_PURPOSES as [string, ...string[]]),
          contentType: z.string().max(100),
          sizeBytes: z.number().int().positive(),
          orgId: z.string().startsWith('org_').max(64).optional(),
        }),
        response: {
          201: z.object({
            id: z.string(),
            upload: z.object({
              url: z.url(),
              method: z.literal('PUT'),
              headers: z.record(z.string(), z.string()),
              expiresAt: z.iso.datetime(),
            }),
          }),
        },
      },
    },
    async (request, reply) => {
      const created = await media.requestUpload(requirePrincipal(request), {
        ...request.body,
        purpose: request.body.purpose as keyof typeof PURPOSES,
      });
      return reply.code(201).send({
        id: created.id,
        upload: {
          url: created.upload.url,
          method: 'PUT' as const,
          headers: created.upload.headers,
          expiresAt: created.upload.expiresAt.toISOString(),
        },
      });
    },
  );

  app.post(
    '/v1/media/:mediaId/complete',
    {
      config: { auth: { authenticated: true, kinds: ['user', 'staff'] } },
      schema: {
        operationId: 'completeUpload',
        tags: ['media'],
        params: Params,
        response: { 200: Media },
      },
    },
    async (request) =>
      out(await media.complete(requirePrincipal(request), request.params.mediaId, request.id)),
  );

  app.get(
    '/v1/media/:mediaId',
    {
      config: { auth: { authenticated: true } },
      schema: {
        operationId: 'getMedia',
        tags: ['media'],
        params: Params,
        response: {
          200: Media.extend({
            /** Short-lived for private files; null until the file is ready. */
            url: z.string().nullable(),
            variants: z.record(z.string(), z.string()),
          }),
        },
      },
    },
    async (request) => {
      const read = await media.read(requirePrincipal(request), request.params.mediaId, request.id);
      return { ...out(read.media), url: read.url, variants: read.variants };
    },
  );

  app.post(
    '/internal/media/:mediaId/variants',
    {
      config: { auth: { permission: 'media:process', kinds: ['service'] } },
      schema: {
        operationId: 'recordMediaVariants',
        tags: ['internal'],
        params: Params,
        response: { 200: Media },
      },
    },
    async (request) =>
      out(await media.recordVariants(request.params.mediaId, measurementsOf(request.body))),
  );

  app.post(
    '/internal/documents',
    {
      config: { auth: { permission: 'media:render', kinds: ['service'] } },
      schema: {
        operationId: 'requestDocument',
        tags: ['internal'],
        body: z.object({
          ownerKind: z.enum(['user', 'org', 'platform']),
          ownerId: z.string().max(64),
          /** Self-contained HTML: rendering blocks network requests (design §6). */
          html: z.string().min(1).max(2_000_000),
        }),
        response: { 201: Media },
      },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request) as { clientId: string };
      const row = await media.requestDocument(
        { ...request.body, requestedBy: principal.clientId },
        request.id,
      );
      return reply.code(201).send(out(row));
    },
  );

  app.post(
    '/internal/documents/:mediaId/rendered',
    {
      config: { auth: { permission: 'media:process', kinds: ['service'] } },
      schema: {
        operationId: 'recordRenderedDocument',
        tags: ['internal'],
        params: Params,
        body: z.object({ sha256: Sha256 }),
        response: { 200: Media },
      },
    },
    async (request) => out(await media.recordRendered(request.params.mediaId, request.body)),
  );
}
