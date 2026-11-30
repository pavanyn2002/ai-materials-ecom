// Review routes (docs/design/reviews.md §4): the customer's own review of a finished subject, and
// Ops' moderation queue. The public page reads reviews through Network's profile route.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  MAX_BODY,
  REVIEW_PHOTOS_CEILING,
  REJECT_REASONS,
  REVIEW_STATUSES,
  SUBJECT_KINDS,
  SUBJECT_PREFIX,
} from './rules';
import type { Review } from './schema';
import type { Actor, PhotoLink, Reviews } from './service';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
/**
 * Anti-automation (R1-52): review writes a person may make in an hour, far beyond real edits.
 * Per person, not per address: customers on mobile networks share addresses.
 */
const WRITE_LIMIT = {
  max: 60,
  timeWindow: '1 hour',
  keyGenerator: (request: FastifyRequest) =>
    request.principal && 'userId' in request.principal ? request.principal.userId : request.ip,
};
const READ = { auth: { permission: 'reviews:read', kinds: ['staff'] } } as const;
const MODERATE = { auth: { permission: 'reviews:moderate', kinds: ['staff'] } } as const;
const tags = ['reviews'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const SubjectParams = z
  .object({ subjectKind: z.enum(SUBJECT_KINDS), subjectId: z.string().max(40) })
  .refine((p) => new RegExp(`^${SUBJECT_PREFIX[p.subjectKind]}_${ULID}$`).test(p.subjectId), {
    message: 'an id of that kind',
    path: ['subjectId'],
  });
const ReviewParams = z.object({ id: z.string().regex(new RegExp(`^rev_${ULID}$`)) });

const PhotoDto = z.object({
  id: z.string(),
  thumbUrl: z.string().nullable(),
  mediumUrl: z.string().nullable(),
});

const ReviewDto = z.object({
  id: z.string(),
  subjectKind: z.enum(SUBJECT_KINDS),
  subjectId: z.string(),
  rating: z.number().int(),
  body: z.string().nullable(),
  displayName: z.string(),
  photos: z.array(PhotoDto),
  status: z.enum(REVIEW_STATUSES),
  rejectReason: z.enum(REJECT_REASONS).nullable(),
  rejectNote: z.string().nullable(),
  /** Name it when deciding (R4). */
  version: z.number().int(),
  updatedAt: z.iso.datetime(),
  publishedAt: z.iso.datetime().nullable(),
});

const OpsReviewDto = ReviewDto.extend({
  reviewerId: z.string(),
  orgId: z.string(),
  orgName: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

const WriteBody = z.object({
  rating: z.number().int().min(1).max(5),
  body: z.string().trim().max(MAX_BODY).optional(),
  displayName: z.string().trim().min(2).max(40),
  photoIds: z
    .array(z.string().regex(new RegExp(`^med_${ULID}$`)))
    .max(REVIEW_PHOTOS_CEILING)
    .default([]),
});

const Version = z.object({ version: z.number().int().min(1) });

function reviewOut(r: Review, photos: PhotoLink[]): z.infer<typeof ReviewDto> {
  return {
    id: r.id,
    subjectKind: r.subjectKind,
    subjectId: r.subjectId,
    rating: r.rating,
    body: r.body,
    displayName: r.displayName,
    photos,
    status: r.status,
    rejectReason: r.rejectReason,
    rejectNote: r.rejectNote,
    version: r.version,
    updatedAt: r.updatedAt.toISOString(),
    publishedAt: r.publishedAt?.toISOString() ?? null,
  };
}

const actorOf = (request: FastifyRequest): Actor => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return {
    type: principal.kind === 'staff' ? 'staff' : 'user',
    id: principal.userId,
    requestId: request.id,
  };
};

export function registerReviewRoutes(app: ZodApp, reviews: Reviews): void {
  const out = async (r: Review) => reviewOut(r, (await reviews.photos([r])).get(r.id) ?? []);

  app.get(
    '/v1/reviews/:subjectKind/:subjectId',
    {
      config: USER,
      schema: {
        operationId: 'myReview',
        tags,
        params: SubjectParams,
        response: { 200: z.object({ eligible: z.boolean(), review: ReviewDto.nullable() }) },
      },
    },
    async (request) => {
      const { subjectKind, subjectId } = request.params;
      const { eligible, review } = await reviews.mine(actorOf(request).id, subjectKind, subjectId);
      return { eligible, review: review ? await out(review) : null };
    },
  );

  app.put(
    '/v1/reviews/:subjectKind/:subjectId',
    {
      config: { ...USER, rateLimit: WRITE_LIMIT },
      schema: {
        operationId: 'writeReview',
        tags,
        params: SubjectParams,
        body: WriteBody,
        response: { 200: ReviewDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const { subjectKind, subjectId } = request.params;
      return out(await reviews.write(actor.id, subjectKind, subjectId, request.body, actor));
    },
  );

  app.delete(
    '/v1/reviews/:subjectKind/:subjectId',
    {
      config: USER,
      schema: {
        operationId: 'withdrawReview',
        tags,
        params: SubjectParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const { subjectKind, subjectId } = request.params;
      await reviews.withdraw(actor.id, subjectKind, subjectId, actor);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/admin/reviews',
    {
      config: READ,
      schema: {
        operationId: 'reviewQueue',
        tags,
        querystring: z.object({ status: z.enum(REVIEW_STATUSES).default('pending') }),
        response: { 200: z.object({ reviews: z.array(OpsReviewDto) }) },
      },
    },
    async (request) => ({
      reviews: (await reviews.queue(request.query.status)).map(({ review, orgName, photos }) => ({
        ...reviewOut(review, photos),
        reviewerId: review.reviewerId,
        orgId: review.orgId,
        orgName,
        createdAt: review.createdAt.toISOString(),
      })),
    }),
  );

  app.post(
    '/admin/reviews/:id/publish',
    {
      config: MODERATE,
      schema: {
        operationId: 'publishReview',
        tags,
        params: ReviewParams,
        body: Version,
        response: { 200: ReviewDto },
      },
    },
    async (request) =>
      out(await reviews.publish(request.params.id, request.body.version, actorOf(request))),
  );

  app.post(
    '/admin/reviews/:id/reject',
    {
      config: MODERATE,
      schema: {
        operationId: 'rejectReview',
        tags,
        params: ReviewParams,
        body: Version.extend({
          reason: z.enum(REJECT_REASONS),
          /** Shown to the customer with the reason. */
          note: z.string().trim().min(3).max(500).optional(),
        }),
        response: { 200: ReviewDto },
      },
    },
    async (request) => {
      const { version, reason, note } = request.body;
      return out(await reviews.reject(request.params.id, version, reason, note, actorOf(request)));
    },
  );
}
