// The own-photo visualiser's routes (docs/design/own-photo-visualiser.md §4): the signed-in
// customer's own rooms only (R1): anyone else's room answers 404. Workers records what the
// segmentation provider found through the internal route.
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { idSchema } from '@platform/kernel';
import { z } from 'zod';
import {
  MATERIALS,
  MAX_SURFACES,
  SKU,
  SLUG,
  SURFACE_KEY,
  SURFACE_KINDS,
  SURFACE_LABEL_MAX,
  SURFACE_MM,
} from '../catalogue';
import { SEGMENTATIONS } from './rules';
import type { RoomView, OwnRooms } from './service';

const USER = { auth: { authenticated: true, kinds: ['user'] } } as const;
/** Anti-automation (R1-52): room writes a person may make in an hour, far beyond real use. */
const WRITE = {
  ...USER,
  rateLimit: {
    max: 120,
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) =>
      request.principal && 'userId' in request.principal ? request.principal.userId : request.ip,
  },
};
const tags = ['rooms'];

const RoomParams = z.object({ roomId: idSchema('orm') });
const MediaId = idSchema('med');

const Corner = z.array(z.number().min(0).max(1)).length(2);
const SurfaceMm = z.number().int().min(SURFACE_MM.min).max(SURFACE_MM.max);
/** A marked surface: a preset scene's (room-visualiser.md V2). */
const Surface = z.object({
  key: z.string().regex(SURFACE_KEY, 'lowercase letters, digits and _'),
  label: z.string().trim().min(1).max(SURFACE_LABEL_MAX),
  kind: z.enum(SURFACE_KINDS),
  materials: z.array(z.enum(MATERIALS)).min(1).max(MATERIALS.length),
  /** Top-left, top-right, bottom-right, bottom-left of the real surface (far side first). */
  corners: z.array(Corner).length(4),
  widthMm: SurfaceMm,
  heightMm: SurfaceMm,
});
/** A surface the provider found: no size. */
const Found = z.object({ kind: z.enum(SURFACE_KINDS), corners: z.array(Corner).length(4) });
const LayoutEntry = z.object({
  surfaceKey: z.string().regex(SURFACE_KEY),
  productSlug: z.string().min(2).max(120).regex(SLUG, 'a product slug'),
  sku: z.string().regex(SKU, 'a SKU').nullable().default(null),
});

const RoomDto = z.object({
  id: z.string(),
  mediaId: z.string(),
  /** Links to the photo's EXIF-free variants, for the owner only, valid five minutes. */
  photo: z.object({
    ready: z.boolean(),
    thumbUrl: z.string().nullable(),
    mediumUrl: z.string().nullable(),
  }),
  segmentation: z.enum(SEGMENTATIONS),
  found: z.array(Found),
  surfaces: z.array(Surface),
  layout: z.array(
    z.object({ surfaceKey: z.string(), productSlug: z.string(), sku: z.string().nullable() }),
  ),
  boardId: z.string().nullable(),
  savedAt: z.iso.datetime().nullable(),
  /** When the room and its photo are deleted; null while saved to a board. */
  expiresAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

const roomOut = ({ room, photo }: RoomView): z.infer<typeof RoomDto> => ({
  id: room.id,
  mediaId: room.mediaId,
  photo,
  segmentation: room.segmentation,
  found: room.found.map((f) => ({ kind: f.kind, corners: f.corners.map(([x, y]) => [x, y]) })),
  surfaces: room.surfaces.map((s) => ({
    key: s.key,
    label: s.label,
    kind: s.kind,
    materials: s.materials,
    corners: s.corners.map(([x, y]) => [x, y]),
    widthMm: s.widthMm,
    heightMm: s.heightMm,
  })),
  layout: room.layout.map((l) => ({
    surfaceKey: l.surfaceKey,
    productSlug: l.productSlug,
    sku: l.sku,
  })),
  boardId: room.boardId,
  savedAt: room.savedAt?.toISOString() ?? null,
  expiresAt: room.boardId ? null : room.retainUntil.toISOString(),
  createdAt: room.createdAt.toISOString(),
});

const actorOf = (request: FastifyRequest) => ({
  id: (requirePrincipal(request) as { userId: string }).userId,
  requestId: request.id,
});

export function registerOwnRoomRoutes(app: ZodApp, rooms: OwnRooms): void {
  app.post(
    '/v1/me/rooms',
    {
      config: WRITE,
      schema: {
        operationId: 'createOwnRoom',
        tags,
        body: z.object({ mediaId: MediaId }),
        response: { 200: RoomDto, 201: RoomDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      const made = await rooms.create(actor.id, request.body.mediaId, actor);
      return reply.code(made.created ? 201 : 200).send(roomOut(made.view));
    },
  );

  app.get(
    '/v1/me/rooms',
    {
      config: USER,
      schema: {
        operationId: 'listOwnRooms',
        tags,
        querystring: z.object({ boardId: idSchema('brd').optional() }),
        response: { 200: z.object({ rooms: z.array(RoomDto) }) },
      },
    },
    async (request) => {
      const { id } = actorOf(request);
      return { rooms: (await rooms.list(id, request.query.boardId)).map(roomOut) };
    },
  );

  app.get(
    '/v1/me/rooms/:roomId',
    {
      config: USER,
      schema: { operationId: 'getOwnRoom', tags, params: RoomParams, response: { 200: RoomDto } },
    },
    async (request) => roomOut(await rooms.get(actorOf(request).id, request.params.roomId)),
  );

  app.put(
    '/v1/me/rooms/:roomId/surfaces',
    {
      config: WRITE,
      schema: {
        operationId: 'markOwnRoom',
        tags,
        params: RoomParams,
        body: z.object({ surfaces: z.array(Surface).min(1).max(MAX_SURFACES) }),
        response: { 200: RoomDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      return roomOut(
        await rooms.mark(
          actor.id,
          request.params.roomId,
          request.body.surfaces.map((s) => ({
            ...s,
            corners: s.corners.map(([x, y]) => [x!, y!] as [number, number]),
          })),
          actor,
        ),
      );
    },
  );

  app.post(
    '/v1/me/rooms/:roomId/save',
    {
      config: WRITE,
      schema: {
        operationId: 'saveOwnRoom',
        tags,
        params: RoomParams,
        body: z.object({
          boardId: idSchema('brd'),
          layout: z.array(LayoutEntry).min(1).max(MAX_SURFACES),
        }),
        response: {
          200: z.object({
            room: RoomDto,
            /** Laid products saved on the board (or already there). */
            added: z.number().int(),
            /** Laid products the board refused, with the board's code. */
            skipped: z.array(
              z.object({ productSlug: z.string(), sku: z.string().nullable(), code: z.string() }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      const saved = await rooms.save(actor.id, request.params.roomId, request.body, actor);
      return { room: roomOut(saved.view), added: saved.added, skipped: saved.skipped };
    },
  );

  app.delete(
    '/v1/me/rooms/:roomId',
    {
      config: WRITE,
      schema: {
        operationId: 'deleteOwnRoom',
        tags,
        params: RoomParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      await rooms.remove(actor.id, request.params.roomId, actor);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/internal/rooms/:roomId/surfaces',
    {
      config: { auth: { permission: 'media:process', kinds: ['service'] } },
      schema: {
        operationId: 'recordFoundSurfaces',
        tags: ['internal'],
        params: RoomParams,
        body: z.object({ surfaces: z.array(Found).max(20) }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await rooms.recordFound(
        request.params.roomId,
        request.body.surfaces.map((f) => ({
          kind: f.kind,
          corners: f.corners.map(([x, y]) => [x!, y!] as [number, number]),
        })),
      );
      return reply.code(204).send(null);
    },
  );
}
