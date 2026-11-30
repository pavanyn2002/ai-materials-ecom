// Reply routes (docs/design/reviews.md §11; TF-10): the business's own published reviews and its
// reply to each, and Ops' moderation of replies. While `reviews.replies.enabled` is off a reply is
// refused (REVIEW_REPLIES_OFF) and the business's page says replies are not offered.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { ReviewReplies } from './replies';
import { MAX_REPLY, MIN_REPLY, REJECT_REASONS, REPLY_STATUSES, SUBJECT_KINDS } from './rules';
import type { ReviewReply } from './schema';
import type { Actor } from './service';

const OWNER_READ = {
  auth: { permission: 'org:network:read', kinds: ['user'], orgScoped: true },
} as const;
/** Anti-automation (R1-52): reply writes a business may make in an hour, far beyond real edits. */
const OWNER_MANAGE = {
  auth: { permission: 'org:network:manage', kinds: ['user'], orgScoped: true },
  rateLimit: {
    max: 60,
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) =>
      request.principal && 'userId' in request.principal ? request.principal.userId : request.ip,
  },
} as const;
const READ = { auth: { permission: 'reviews:read', kinds: ['staff'] } } as const;
const MODERATE = { auth: { permission: 'reviews:moderate', kinds: ['staff'] } } as const;
const tags = ['reviews'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const REVIEW_ID = z.string().regex(new RegExp(`^rev_${ULID}$`));
const OrgParams = z.object({ orgId: z.string().regex(new RegExp(`^org_${ULID}$`)) });
const OrgReviewParams = OrgParams.extend({ id: REVIEW_ID });
const ReviewParams = z.object({ id: REVIEW_ID });

const ReplyDto = z.object({
  body: z.string(),
  status: z.enum(REPLY_STATUSES),
  rejectReason: z.enum(REJECT_REASONS).nullable(),
  rejectNote: z.string().nullable(),
  /** Name it when deciding (R4). */
  version: z.number().int(),
  updatedAt: z.iso.datetime(),
  publishedAt: z.iso.datetime().nullable(),
});

const OwnReviewDto = z.object({
  id: z.string(),
  subjectKind: z.enum(SUBJECT_KINDS),
  rating: z.number().int(),
  body: z.string().nullable(),
  displayName: z.string(),
  publishedAt: z.iso.datetime(),
  reply: ReplyDto.nullable(),
});

const OpsReplyDto = ReplyDto.extend({
  reviewId: z.string(),
  orgId: z.string(),
  orgName: z.string().nullable(),
  /** The review it answers, as Ops read it. */
  review: z.object({
    subjectKind: z.enum(SUBJECT_KINDS),
    rating: z.number().int(),
    body: z.string().nullable(),
    displayName: z.string(),
    status: z.enum(['pending', 'published', 'rejected']),
  }),
});

const Version = z.object({ version: z.number().int().min(1) });

function replyOut(r: ReviewReply): z.infer<typeof ReplyDto> {
  return {
    body: r.body,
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

export function registerReviewReplyRoutes(app: ZodApp, replies: ReviewReplies): void {
  app.get(
    '/v1/orgs/:orgId/reviews',
    {
      config: OWNER_READ,
      schema: {
        operationId: 'ownReviews',
        tags,
        params: OrgParams,
        response: {
          200: z.object({
            /** Whether the business may reply now (`reviews.replies.enabled`). */
            repliesEnabled: z.boolean(),
            reviews: z.array(OwnReviewDto),
          }),
        },
      },
    },
    async (request) => ({
      repliesEnabled: replies.enabled(),
      reviews: (await replies.ofOrg(request.params.orgId)).map(({ review, reply }) => ({
        id: review.id,
        subjectKind: review.subjectKind,
        rating: review.rating,
        body: review.body,
        displayName: review.displayName,
        publishedAt: review.publishedAt!.toISOString(),
        reply: reply ? replyOut(reply) : null,
      })),
    }),
  );

  app.put(
    '/v1/orgs/:orgId/reviews/:id/reply',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'writeReviewReply',
        tags,
        params: OrgReviewParams,
        body: z.object({ body: z.string().trim().min(MIN_REPLY).max(MAX_REPLY) }),
        response: { 200: ReplyDto },
      },
    },
    async (request) => {
      const { orgId, id } = request.params;
      return replyOut(await replies.write(orgId, id, request.body.body, actorOf(request)));
    },
  );

  app.delete(
    '/v1/orgs/:orgId/reviews/:id/reply',
    {
      config: OWNER_MANAGE,
      schema: {
        operationId: 'withdrawReviewReply',
        tags,
        params: OrgReviewParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const { orgId, id } = request.params;
      await replies.withdraw(orgId, id, actorOf(request));
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/admin/reviews/replies',
    {
      config: READ,
      schema: {
        operationId: 'reviewReplyQueue',
        tags,
        querystring: z.object({ status: z.enum(REPLY_STATUSES).default('pending') }),
        response: { 200: z.object({ replies: z.array(OpsReplyDto) }) },
      },
    },
    async (request) => ({
      replies: (await replies.queue(request.query.status)).map(({ reply, review, orgName }) => ({
        ...replyOut(reply),
        reviewId: reply.reviewId,
        orgId: reply.orgId,
        orgName,
        review: {
          subjectKind: review.subjectKind,
          rating: review.rating,
          body: review.body,
          displayName: review.displayName,
          status: review.status,
        },
      })),
    }),
  );

  app.post(
    '/admin/reviews/:id/reply/publish',
    {
      config: MODERATE,
      schema: {
        operationId: 'publishReviewReply',
        tags,
        params: ReviewParams,
        body: Version,
        response: { 200: ReplyDto },
      },
    },
    async (request) =>
      replyOut(await replies.publish(request.params.id, request.body.version, actorOf(request))),
  );

  app.post(
    '/admin/reviews/:id/reply/reject',
    {
      config: MODERATE,
      schema: {
        operationId: 'rejectReviewReply',
        tags,
        params: ReviewParams,
        body: Version.extend({
          reason: z.enum(REJECT_REASONS),
          /** Shown to the business with the reason. */
          note: z.string().trim().min(3).max(500).optional(),
        }),
        response: { 200: ReplyDto },
      },
    },
    async (request) => {
      const { version, reason, note } = request.body;
      return replyOut(
        await replies.reject(request.params.id, version, reason, note, actorOf(request)),
      );
    },
  );
}
