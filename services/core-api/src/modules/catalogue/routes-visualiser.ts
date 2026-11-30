// The room visualiser's routes (docs/design/room-visualiser.md §4): the storefront's public read of
// active scenes and of products' textures (V4); Ops' scenes and textures under the catalogue's
// permissions, each change audited (V6).
import { requirePrincipal } from '@platform/authz';
import { ROOM_TAGS } from '@platform/contracts';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import { Image, imageOut, ProductId, PUBLIC, Slug, When } from './dto';
import type { CatalogueService } from './service';
import type { ProductTexture, PublicFile, RoomScene, SceneInput } from './visualiser';
import {
  COLOUR,
  MATERIALS,
  MAX_SURFACES,
  MAX_TEXTURE_PRODUCTS,
  SCENE_NAME_MAX,
  SCENE_NAME_MIN,
  SCENE_POSITION_MAX,
  SCENE_STATUSES,
  SURFACE_KEY,
  SURFACE_KINDS,
  SURFACE_LABEL_MAX,
  SURFACE_MM,
  TEXTURE_MM,
  type Point,
} from './visualiser-rules';

const READ = { auth: { permission: 'catalogue:read', kinds: ['staff'] } } as const;
const MANAGE = { auth: { permission: 'catalogue:manage', kinds: ['staff'] } } as const;
const tags = ['catalogue'];

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const SceneId = z.string().regex(new RegExp(`^vsc_${ULID}$`), 'a scene id');
const TextureId = z.string().regex(new RegExp(`^ptx_${ULID}$`), 'a texture id');
const VariantId = z.string().regex(new RegExp(`^var_${ULID}$`), 'a variant id');
const MediaId = z.string().regex(new RegExp(`^med_${ULID}$`), 'a media id');

/** A corner as fractions of the photo's width and height (V2). */
const Corner = z.array(z.number().min(0).max(1)).length(2);
const SurfaceMm = z.number().int().min(SURFACE_MM.min).max(SURFACE_MM.max);
const Surface = z.object({
  key: z.string().regex(SURFACE_KEY, 'lowercase letters, digits and _'),
  label: z.string().trim().min(1).max(SURFACE_LABEL_MAX),
  kind: z.enum(SURFACE_KINDS),
  materials: z.array(z.enum(MATERIALS)).min(1).max(MATERIALS.length),
  /** Top-left, top-right, bottom-right, bottom-left of the real surface. */
  corners: z.array(Corner).length(4),
  widthMm: SurfaceMm,
  heightMm: SurfaceMm,
});

const SceneBody = z.object({
  name: z.string().trim().min(SCENE_NAME_MIN).max(SCENE_NAME_MAX),
  room: z.enum(ROOM_TAGS),
  /** The photo: a public catalogue image. */
  imageId: MediaId,
  position: z.number().int().min(0).max(SCENE_POSITION_MAX).default(0),
  surfaces: z.array(Surface).max(MAX_SURFACES).default([]),
});

const SceneDto = z.object({
  id: z.string(),
  name: z.string(),
  room: z.string(),
  imageId: z.string(),
  /** Null until Media has the photo ready. */
  image: Image.nullable(),
  status: z.enum(SCENE_STATUSES),
  position: z.number().int(),
  surfaces: z.array(Surface),
  updatedAt: When,
});

const PublicScene = z.object({
  id: z.string(),
  name: z.string(),
  room: z.string(),
  image: Image,
  surfaces: z.array(Surface),
});

const TextureMm = z.number().int().min(TEXTURE_MM.min).max(TEXTURE_MM.max);
const TextureBody = z.object({
  /** Absent or null: the whole product's texture. */
  variantId: VariantId.nullable().default(null),
  material: z.enum(MATERIALS),
  mediaId: MediaId.nullable().default(null),
  colour: z.string().regex(COLOUR, 'a colour like #a1b2c3').nullable().default(null),
  /** The real size of one repeat of the image, in millimetres. */
  widthMm: TextureMm.nullable().default(null),
  heightMm: TextureMm.nullable().default(null),
});

const TextureDto = z.object({
  id: z.string(),
  variantId: z.string().nullable(),
  material: z.enum(MATERIALS),
  mediaId: z.string().nullable(),
  colour: z.string().nullable(),
  widthMm: z.number().int().nullable(),
  heightMm: z.number().int().nullable(),
  /** Null for paint, and until Media has the image ready. */
  image: Image.nullable(),
  updatedAt: When,
});

const readyImage = (file: PublicFile | null) => (file?.ready ? imageOut(file) : null);

const surfacesOut = (scene: RoomScene) =>
  scene.surfaces.map((s) => ({
    key: s.key,
    label: s.label,
    kind: s.kind,
    materials: s.materials,
    corners: s.corners.map(([x, y]) => [x, y]),
    widthMm: s.widthMm,
    heightMm: s.heightMm,
  }));

const sceneOut = ({
  scene,
  photo,
}: {
  scene: RoomScene;
  photo: PublicFile | null;
}): z.infer<typeof SceneDto> => ({
  id: scene.id,
  name: scene.name,
  room: scene.room,
  imageId: scene.imageId,
  image: readyImage(photo),
  status: scene.status,
  position: scene.position,
  surfaces: surfacesOut(scene),
  updatedAt: scene.updatedAt.toISOString(),
});

const textureOut = ({
  texture,
  file,
}: {
  texture: ProductTexture;
  file: PublicFile | null;
}): z.infer<typeof TextureDto> => ({
  id: texture.id,
  variantId: texture.variantId,
  material: texture.material,
  mediaId: texture.mediaId,
  colour: texture.colour,
  widthMm: texture.widthMm,
  heightMm: texture.heightMm,
  image: readyImage(file),
  updatedAt: texture.updatedAt.toISOString(),
});

/** Corners kept to four decimals: a photo's pixel is never finer at the sizes shown. */
const fourDecimals = (v: number) => Math.round(v * 10_000) / 10_000;

const sceneInput = (body: z.infer<typeof SceneBody>): SceneInput => ({
  ...body,
  surfaces: body.surfaces.map((s) => ({
    ...s,
    corners: s.corners.map((p) => [fourDecimals(p[0]!), fourDecimals(p[1]!)] as Point),
  })),
});

const actorOf = (request: FastifyRequest) => ({
  userId: (requirePrincipal(request) as { userId: string }).userId,
  requestId: request.id,
});

export function registerVisualiserRoutes(app: ZodApp, catalogue: CatalogueService): void {
  const { visualiser } = catalogue;

  app.get(
    '/v1/catalogue/visualiser/scenes',
    {
      config: PUBLIC,
      schema: {
        operationId: 'listVisualiserScenes',
        tags,
        response: { 200: z.object({ scenes: z.array(PublicScene) }) },
      },
    },
    async () => ({
      scenes: (await visualiser.publicScenes()).map(({ scene, photo }) => ({
        id: scene.id,
        name: scene.name,
        room: scene.room,
        image: imageOut(photo),
        surfaces: surfacesOut(scene),
      })),
    }),
  );

  app.get(
    '/v1/catalogue/visualiser/textures',
    {
      config: PUBLIC,
      schema: {
        operationId: 'getVisualiserTextures',
        tags,
        querystring: z.object({
          /** The products' slugs, as many as a board shows at once. */
          product: z
            .union([Slug, z.array(Slug).max(MAX_TEXTURE_PRODUCTS)])
            .transform((v) => [v].flat()),
        }),
        response: {
          200: z.object({
            products: z.array(
              z.object({
                id: z.string(),
                slug: z.string(),
                title: z.string(),
                brand: z.string(),
                textures: z.array(
                  z.object({
                    /** Null: the product's own, for any variant without one. */
                    variantId: z.string().nullable(),
                    sku: z.string().nullable(),
                    material: z.enum(MATERIALS),
                    colour: z.string().nullable(),
                    image: Image.nullable(),
                    widthMm: z.number().int().nullable(),
                    heightMm: z.number().int().nullable(),
                  }),
                ),
              }),
            ),
          }),
        },
      },
    },
    async (request) => ({
      products: (await visualiser.publicTextures(request.query.product)).map(
        ({ product, textures }) => ({
          id: product.id,
          slug: product.slug,
          title: product.title,
          brand: product.brand,
          textures: textures.map(({ texture, sku, file }) => ({
            variantId: texture.variantId,
            sku,
            material: texture.material,
            colour: texture.colour,
            image: readyImage(file),
            widthMm: texture.widthMm,
            heightMm: texture.heightMm,
          })),
        }),
      ),
    }),
  );

  app.get(
    '/admin/catalogue/visualiser/scenes',
    {
      config: READ,
      schema: {
        operationId: 'listRoomScenes',
        tags,
        response: { 200: z.object({ scenes: z.array(SceneDto) }) },
      },
    },
    async () => ({ scenes: (await visualiser.scenes()).map(sceneOut) }),
  );

  app.post(
    '/admin/catalogue/visualiser/scenes',
    {
      config: MANAGE,
      schema: {
        operationId: 'createRoomScene',
        tags,
        body: SceneBody,
        response: { 201: SceneDto },
      },
    },
    async (request, reply) => {
      const row = await visualiser.createScene(sceneInput(request.body), actorOf(request));
      return reply.code(201).send(sceneOut(await visualiser.scene(row.id)));
    },
  );

  app.get(
    '/admin/catalogue/visualiser/scenes/:id',
    {
      config: READ,
      schema: {
        operationId: 'getRoomScene',
        tags,
        params: z.object({ id: SceneId }),
        response: { 200: SceneDto },
      },
    },
    async (request) => sceneOut(await visualiser.scene(request.params.id)),
  );

  app.put(
    '/admin/catalogue/visualiser/scenes/:id',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateRoomScene',
        tags,
        params: z.object({ id: SceneId }),
        body: SceneBody,
        response: { 200: SceneDto },
      },
    },
    async (request) => {
      const { id } = request.params;
      await visualiser.updateScene(id, sceneInput(request.body), actorOf(request));
      return sceneOut(await visualiser.scene(id));
    },
  );

  app.post(
    '/admin/catalogue/visualiser/scenes/:id/status',
    {
      config: MANAGE,
      schema: {
        operationId: 'setRoomSceneStatus',
        tags,
        params: z.object({ id: SceneId }),
        body: z.object({ status: z.enum(SCENE_STATUSES) }),
        response: { 200: SceneDto },
      },
    },
    async (request) => {
      const { id } = request.params;
      await visualiser.setSceneStatus(id, request.body.status, actorOf(request));
      return sceneOut(await visualiser.scene(id));
    },
  );

  app.get(
    '/admin/catalogue/products/:id/textures',
    {
      config: READ,
      schema: {
        operationId: 'listProductTextures',
        tags,
        params: z.object({ id: ProductId }),
        response: { 200: z.object({ textures: z.array(TextureDto) }) },
      },
    },
    async (request) => ({
      textures: (await visualiser.textures(request.params.id)).map(textureOut),
    }),
  );

  app.put(
    '/admin/catalogue/products/:id/textures',
    {
      config: MANAGE,
      schema: {
        operationId: 'setProductTexture',
        tags,
        params: z.object({ id: ProductId }),
        body: TextureBody,
        response: { 200: TextureDto },
      },
    },
    async (request) =>
      textureOut(await visualiser.setTexture(request.params.id, request.body, actorOf(request))),
  );

  app.delete(
    '/admin/catalogue/products/:id/textures/:textureId',
    {
      config: MANAGE,
      schema: {
        operationId: 'removeProductTexture',
        tags,
        params: z.object({ id: ProductId, textureId: TextureId }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await visualiser.removeTexture(request.params.id, request.params.textureId, actorOf(request));
      return reply.code(204).send(null);
    },
  );
}
