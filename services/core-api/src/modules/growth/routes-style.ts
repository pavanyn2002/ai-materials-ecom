// The style quiz's routes (docs/design/style-quiz.md §4): the deck and a signed-out preview
// (public), a person's profile with the signed-out quiz moved in at sign-in (ST4), and Ops' styles,
// rooms and tagged photos, under the permission that runs collections and catalogue images.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import type { StyleImage, StyleTerm } from './schema';
import type { StyleProfiles } from './style';
import {
  IMAGE_ALT_MAX,
  QUIZ_MAX_ANSWERS,
  QUIZ_MIN_ANSWERS,
  STYLE_IMAGE_STATUSES,
  STYLE_TERM_CODE,
  STYLE_TERM_KINDS,
  STYLE_TERM_STATUSES,
} from './style-rules';

const PUBLIC = { auth: { public: true }, rateLimit: { max: 240, timeWindow: '1 minute' } } as const;
const PUBLIC_WRITE = {
  auth: { public: true },
  rateLimit: { max: 30, timeWindow: '1 minute' },
} as const;
const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
const READ = { auth: { permission: 'catalogue:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'catalogue:manage', kinds: ['staff'] } } as const;
const tags = ['growth'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const Id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_${ULID}$`));
const When = z.iso.datetime();
const Code = z.string().regex(STYLE_TERM_CODE, 'lowercase snake_case');

/** ST2: 12–30 answers, each on a different image. */
const Answers = z
  .array(z.object({ imageId: Id('sti'), liked: z.boolean() }))
  .min(QUIZ_MIN_ANSWERS)
  .max(QUIZ_MAX_ANSWERS)
  .refine((list) => new Set(list.map((a) => a.imageId)).size === list.length, 'each image once');

const Term = z.object({ code: z.string(), label: z.string() });
const ResultDto = z.object({ styles: z.array(Term), rooms: z.array(Term) });
const ProfileDto = ResultDto.extend({
  quizTakenAt: When.nullable(),
  /** Boards and orders count (ST3): the person consents to personalisation. */
  learning: z.boolean(),
  /** ST6: an interiors request's `answers.style` and `answers.rooms`, for the customer to edit. */
  prefill: z.object({ style: z.string().nullable(), rooms: z.string().nullable() }),
});
const TermDto = z.object({
  kind: z.enum(STYLE_TERM_KINDS),
  code: z.string(),
  label: z.string(),
  status: z.enum(STYLE_TERM_STATUSES),
  position: z.number().int(),
});
const ImageBody = z.object({
  style: Code,
  room: Code,
  alt: z.string().trim().min(1).max(IMAGE_ALT_MAX),
});
const ImageDto = ImageBody.extend({
  id: z.string(),
  mediaId: z.string(),
  url: z.string().nullable(),
  status: z.enum(STYLE_IMAGE_STATUSES),
  updatedAt: When,
});

const termOut = (t: StyleTerm): z.infer<typeof TermDto> => ({
  kind: t.kind,
  code: t.code,
  label: t.label,
  status: t.status,
  position: t.position,
});
const imageOut = (i: StyleImage & { url: string | null }): z.infer<typeof ImageDto> => ({
  id: i.id,
  mediaId: i.mediaId,
  url: i.url,
  style: i.style,
  room: i.room,
  alt: i.alt,
  status: i.status,
  updatedAt: i.updatedAt.toISOString(),
});
const profileOut = (
  p: Awaited<ReturnType<StyleProfiles['profile']>>,
): z.infer<typeof ProfileDto> => ({ ...p, quizTakenAt: p.quizTakenAt?.toISOString() ?? null });

const actorOf = (request: FastifyRequest) => ({
  userId: (requirePrincipal(request) as { userId: string }).userId,
  requestId: request.id,
});

export function registerStyleRoutes(app: ZodApp, style: StyleProfiles): void {
  app.get(
    '/v1/style/deck',
    {
      config: PUBLIC,
      schema: {
        operationId: 'styleDeck',
        tags,
        response: {
          200: z.object({
            images: z.array(z.object({ id: z.string(), url: z.string(), alt: z.string() })),
          }),
        },
      },
    },
    async () => ({ images: await style.deck() }),
  );

  app.post(
    '/v1/style/preview',
    {
      config: PUBLIC_WRITE,
      schema: {
        operationId: 'previewStyle',
        tags,
        body: z.object({ answers: Answers }),
        response: { 200: ResultDto },
      },
    },
    async (request) => style.preview(request.body.answers),
  );

  app.get(
    '/v1/me/style',
    { config: USER, schema: { operationId: 'myStyle', tags, response: { 200: ProfileDto } } },
    async (request) => profileOut(await style.profile(actorOf(request).userId)),
  );

  app.put(
    '/v1/me/style/quiz',
    {
      config: USER,
      schema: {
        operationId: 'saveMyStyleQuiz',
        tags,
        body: z.object({
          answers: Answers,
          takenAt: When,
          /** The guest cookie's reference, when the quiz moves in at sign-in (ST4). */
          clientRef: z.string().min(1).max(64).optional(),
        }),
        response: { 200: ProfileDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const { answers, takenAt, clientRef } = request.body;
      return profileOut(
        await style.saveQuiz(
          actor.userId,
          { answers, takenAt: new Date(takenAt), clientRef: clientRef ?? null },
          actor,
        ),
      );
    },
  );

  app.delete(
    '/v1/me/style',
    {
      config: USER,
      schema: { operationId: 'deleteMyStyle', tags, response: { 204: z.null() } },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      await style.remove(actor.userId, actor);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/admin/growth/style-terms',
    {
      config: READ,
      schema: {
        operationId: 'listStyleTerms',
        tags,
        response: { 200: z.object({ terms: z.array(TermDto) }) },
      },
    },
    async () => ({ terms: (await style.allTerms()).map(termOut) }),
  );

  app.put(
    '/admin/growth/style-terms/:kind/:code',
    {
      config: MANAGE,
      schema: {
        operationId: 'putStyleTerm',
        tags,
        params: z.object({ kind: z.enum(STYLE_TERM_KINDS), code: Code }),
        body: z.object({
          label: z.string().trim().min(2).max(60),
          status: z.enum(STYLE_TERM_STATUSES).default('active'),
          position: z.number().int().min(0).max(10_000).default(0),
        }),
        response: { 200: TermDto },
      },
    },
    async (request) =>
      termOut(
        await style.putTerm(
          request.params.kind,
          request.params.code,
          request.body,
          actorOf(request),
        ),
      ),
  );

  app.get(
    '/admin/growth/style-images',
    {
      config: READ,
      schema: {
        operationId: 'listStyleImages',
        tags,
        response: { 200: z.object({ images: z.array(ImageDto) }) },
      },
    },
    async () => ({ images: (await style.images()).map(imageOut) }),
  );

  app.post(
    '/admin/growth/style-images',
    {
      config: MANAGE,
      schema: {
        operationId: 'addStyleImage',
        tags,
        body: ImageBody.extend({ mediaId: Id('med') }),
        response: { 201: ImageDto },
      },
    },
    async (request, reply) =>
      reply.code(201).send(imageOut(await style.addImage(request.body, actorOf(request)))),
  );

  app.put(
    '/admin/growth/style-images/:id',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateStyleImage',
        tags,
        params: z.object({ id: Id('sti') }),
        body: ImageBody.extend({ status: z.enum(STYLE_IMAGE_STATUSES) }),
        response: { 200: ImageDto },
      },
    },
    async (request) =>
      imageOut(await style.updateImage(request.params.id, request.body, actorOf(request))),
  );
}
