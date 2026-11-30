// The room visualiser's data (docs/design/room-visualiser.md): Ops' preset room scenes with their
// marked surfaces (V1, V2) and products' textures (V3), and what the storefront may read of them
// (V4). The browser renders; nothing here draws or stores a layout.
import { AppError, newId, stateMachine } from '@platform/kernel';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { CataloguePorts } from './products';
import { ancestry } from './rules';
import {
  catalogueProducts,
  catalogueProductTextures,
  catalogueRoomScenes,
  catalogueVariants,
} from './schema';
import { notFound, type Actor, type Store, type Tx } from './store';
import {
  MAX_TEXTURE_PRODUCTS,
  surfaceProblems,
  textureProblem,
  type Material,
  type SceneStatus,
  type SceneSurface,
} from './visualiser-rules';

export type RoomScene = typeof catalogueRoomScenes.$inferSelect;
export type ProductTexture = typeof catalogueProductTextures.$inferSelect;

export interface SceneInput {
  name: string;
  room: string;
  imageId: string;
  position: number;
  surfaces: SceneSurface[];
}

export interface TextureInput {
  /** Null: the whole product's texture. */
  variantId: string | null;
  material: Material;
  mediaId: string | null;
  colour: string | null;
  widthMm: number | null;
  heightMm: number | null;
}

/** A Media file as Catalogue sees it: ready with its public URLs, or not yet. */
export interface PublicFile {
  id: string;
  ready: boolean;
  url: string | null;
  variants: Record<string, string>;
}

export const SCENE = stateMachine<SceneStatus>('room scene', {
  draft: ['active', 'retired'],
  active: ['retired'],
  retired: ['active'],
});

const invalidScene = (problems: { field: string; code: string; message: string }[]) =>
  new AppError(
    'SCENE_INVALID',
    422,
    `The scene is not valid: ${problems[0]?.message ?? 'fix the listed problems.'}`,
    { problems },
  );

const unknownMedia = (what: string) =>
  new AppError('MEDIA_UNKNOWN', 422, `Upload the ${what} through Ops first.`);

const sceneView = (row: RoomScene) => ({
  name: row.name,
  room: row.room,
  imageId: row.imageId,
  status: row.status,
  position: row.position,
  surfaces: row.surfaces.map((s) => ({ key: s.key, kind: s.kind, materials: s.materials })),
});

const textureView = (row: ProductTexture) => ({
  productId: row.productId,
  variantId: row.variantId,
  material: row.material,
  mediaId: row.mediaId,
  colour: row.colour,
  widthMm: row.widthMm,
  heightMm: row.heightMm,
});

export function createVisualiser(
  store: Store,
  ports: Pick<CataloguePorts, 'publicImages' | 'publicTextures'>,
) {
  const { db, clock } = store;
  const textureFiles = (ids: readonly string[]): Promise<PublicFile[]> =>
    ids.length === 0 || !ports.publicTextures ? Promise.resolve([]) : ports.publicTextures(ids);

  /** The scene's photo, which must be a platform catalogue image. */
  async function photo(imageId: string): Promise<PublicFile> {
    const [found] = await ports.publicImages([imageId]);
    if (!found) throw unknownMedia('room photo as a catalogue image');
    return found;
  }

  /** V1: an active scene has a ready photo and at least one surface. */
  async function checkScene(input: SceneInput, status: SceneStatus) {
    const problems = surfaceProblems(input.surfaces, status === 'active');
    if (problems.length > 0) throw invalidScene(problems);
    const found = await photo(input.imageId);
    if (status === 'active' && !found.ready) {
      throw new AppError('SCENE_PHOTO_NOT_READY', 409, 'The photo is still being processed.');
    }
  }

  async function lockScene(tx: Tx, id: string): Promise<RoomScene> {
    const [row] = await tx
      .select()
      .from(catalogueRoomScenes)
      .where(eq(catalogueRoomScenes.id, id))
      .for('update');
    if (!row) throw notFound('scene');
    return row;
  }

  const record = async (tx: Tx, action: string, row: RoomScene, actor: Actor) => {
    await store.audit(
      tx,
      actor,
      action,
      { type: 'catalogue_room_scene', id: row.id },
      sceneView(row),
    );
    return row;
  };

  /** The scenes' photos by id, as Media has them now. */
  async function photos(rows: readonly RoomScene[]) {
    const found = await ports.publicImages([...new Set(rows.map((r) => r.imageId))]);
    return new Map(found.map((f) => [f.id, f]));
  }

  return {
    /** Ops' list in the public order (V1), each with its photo as Media has it. */
    async scenes() {
      const rows = await db
        .select()
        .from(catalogueRoomScenes)
        .orderBy(asc(catalogueRoomScenes.position), asc(catalogueRoomScenes.name));
      const files = await photos(rows);
      return rows.map((scene) => ({ scene, photo: files.get(scene.imageId) ?? null }));
    },

    async scene(id: string) {
      const [scene] = await db
        .select()
        .from(catalogueRoomScenes)
        .where(eq(catalogueRoomScenes.id, id));
      if (!scene) throw notFound('scene');
      const [file] = await ports.publicImages([scene.imageId]);
      return { scene, photo: file ?? null };
    },

    async createScene(input: SceneInput, actor: Actor): Promise<RoomScene> {
      await checkScene(input, 'draft');
      return db.transaction(async (tx) => {
        const now = clock.now();
        const [row] = await tx
          .insert(catalogueRoomScenes)
          .values({
            id: newId('vsc'),
            ...input,
            status: 'draft',
            createdBy: actor.userId,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        return record(tx, 'catalogue.scene.created', row!, actor);
      });
    },

    /** Any state may be edited; an active scene stays valid (V1). */
    async updateScene(id: string, input: SceneInput, actor: Actor): Promise<RoomScene> {
      const [current] = await db
        .select({ status: catalogueRoomScenes.status })
        .from(catalogueRoomScenes)
        .where(eq(catalogueRoomScenes.id, id));
      if (!current) throw notFound('scene');
      await checkScene(input, current.status);
      return db.transaction(async (tx) => {
        const locked = await lockScene(tx, id);
        // Activated meanwhile: the edit must hold as an active scene's.
        if (locked.status !== current.status) await checkScene(input, locked.status);
        const [row] = await tx
          .update(catalogueRoomScenes)
          .set({ ...input, updatedAt: clock.now() })
          .where(eq(catalogueRoomScenes.id, id))
          .returning();
        return record(tx, 'catalogue.scene.updated', row!, actor);
      });
    },

    async setSceneStatus(id: string, to: SceneStatus, actor: Actor): Promise<RoomScene> {
      return db.transaction(async (tx) => {
        const current = await lockScene(tx, id);
        SCENE.assert(current.status, to);
        if (to === 'active') await checkScene(current, 'active');
        const [row] = await tx
          .update(catalogueRoomScenes)
          .set({ status: to, updatedAt: clock.now() })
          .where(eq(catalogueRoomScenes.id, id))
          .returning();
        return record(tx, 'catalogue.scene.status_changed', row!, actor);
      });
    },

    /** V1: the active scenes whose photo is ready, in Ops' order. */
    async publicScenes() {
      const rows = await db
        .select()
        .from(catalogueRoomScenes)
        .where(eq(catalogueRoomScenes.status, 'active'))
        .orderBy(asc(catalogueRoomScenes.position), asc(catalogueRoomScenes.name));
      const files = await photos(rows);
      return rows.flatMap((scene) => {
        const file = files.get(scene.imageId);
        return file?.ready && scene.surfaces.length > 0 ? [{ scene, photo: file }] : [];
      });
    },

    /** A product's textures for Ops, the product's own first, each image as Media has it. */
    async textures(productId: string) {
      const [product] = await db
        .select({ id: catalogueProducts.id })
        .from(catalogueProducts)
        .where(eq(catalogueProducts.id, productId));
      if (!product) throw notFound('product');
      const rows = await db
        .select()
        .from(catalogueProductTextures)
        .where(eq(catalogueProductTextures.productId, productId))
        .orderBy(asc(catalogueProductTextures.createdAt), asc(catalogueProductTextures.id));
      const files = new Map(
        (await textureFiles(rows.flatMap((r) => (r.mediaId ? [r.mediaId] : [])))).map((f) => [
          f.id,
          f,
        ]),
      );
      return [...rows]
        .sort((a, b) => Number(a.variantId !== null) - Number(b.variantId !== null))
        .map((texture) => ({
          texture,
          file: texture.mediaId ? (files.get(texture.mediaId) ?? null) : null,
        }));
    },

    /** V3: sets the product's (or one of its variants') texture, replacing the one before. */
    async setTexture(productId: string, input: TextureInput, actor: Actor) {
      const shape = textureProblem(input);
      if (shape) throw new AppError('TEXTURE_INVALID', 422, shape);
      const file = input.mediaId ? (await textureFiles([input.mediaId]))[0] : null;
      if (input.mediaId && !file) throw unknownMedia('texture as a product texture');
      return db.transaction(async (tx) => {
        // The product's row orders concurrent sets of its textures.
        const [product] = await tx
          .select({ id: catalogueProducts.id })
          .from(catalogueProducts)
          .where(eq(catalogueProducts.id, productId))
          .for('update');
        if (!product) throw notFound('product');
        if (input.variantId) {
          const [variant] = await tx
            .select({ productId: catalogueVariants.productId })
            .from(catalogueVariants)
            .where(eq(catalogueVariants.id, input.variantId));
          if (variant?.productId !== productId) {
            throw new AppError('VARIANT_UNKNOWN', 422, 'That variant is not this product’s.');
          }
        }
        const same = and(
          eq(catalogueProductTextures.productId, productId),
          input.variantId
            ? eq(catalogueProductTextures.variantId, input.variantId)
            : isNull(catalogueProductTextures.variantId),
        );
        const now = clock.now();
        const values = {
          material: input.material,
          mediaId: input.mediaId,
          colour: input.colour,
          widthMm: input.widthMm,
          heightMm: input.heightMm,
          updatedBy: actor.userId,
          updatedAt: now,
        };
        const [existing] = await tx.select().from(catalogueProductTextures).where(same);
        const [row] = existing
          ? await tx
              .update(catalogueProductTextures)
              .set(values)
              .where(eq(catalogueProductTextures.id, existing.id))
              .returning()
          : await tx
              .insert(catalogueProductTextures)
              .values({
                id: newId('ptx'),
                productId,
                variantId: input.variantId,
                ...values,
                createdBy: actor.userId,
                createdAt: now,
              })
              .returning();
        await store.audit(
          tx,
          actor,
          'catalogue.texture.set',
          { type: 'catalogue_product', id: productId },
          textureView(row!),
        );
        return { texture: row!, file: file ?? null };
      });
    },

    async removeTexture(productId: string, textureId: string, actor: Actor): Promise<void> {
      await db.transaction(async (tx) => {
        const [row] = await tx
          .delete(catalogueProductTextures)
          .where(
            and(
              eq(catalogueProductTextures.id, textureId),
              eq(catalogueProductTextures.productId, productId),
            ),
          )
          .returning();
        if (!row) throw notFound('texture');
        await store.audit(
          tx,
          actor,
          'catalogue.texture.removed',
          { type: 'catalogue_product', id: productId },
          textureView(row),
        );
      });
    },

    /**
     * V4: the textures of these products, for those active in a live category; a variant's only
     * while it is active, an image only once ready. Unknown or hidden slugs are left out.
     */
    async publicTextures(slugs: readonly string[]) {
      const wanted = [...new Set(slugs)].slice(0, MAX_TEXTURE_PRODUCTS);
      if (wanted.length === 0) return [];
      const products = await db
        .select()
        .from(catalogueProducts)
        .where(
          and(inArray(catalogueProducts.slug, wanted), eq(catalogueProducts.status, 'active')),
        );
      if (products.length === 0) return [];
      const tree = await store.tree();
      const live = products.filter((p) =>
        ancestry(tree.byId, p.categoryId).every((node) => node.status === 'active'),
      );
      if (live.length === 0) return [];
      const ids = live.map((p) => p.id);
      const [rows, variants] = await Promise.all([
        db
          .select()
          .from(catalogueProductTextures)
          .where(inArray(catalogueProductTextures.productId, ids))
          .orderBy(asc(catalogueProductTextures.id)),
        db
          .select({
            id: catalogueVariants.id,
            sku: catalogueVariants.sku,
            status: catalogueVariants.status,
          })
          .from(catalogueVariants)
          .where(inArray(catalogueVariants.productId, ids)),
      ]);
      const files = new Map(
        (await textureFiles(rows.flatMap((r) => (r.mediaId ? [r.mediaId] : [])))).map((f) => [
          f.id,
          f,
        ]),
      );
      const variantOf = new Map(variants.map((v) => [v.id, v]));
      return wanted.flatMap((slug) => {
        const product = live.find((p) => p.slug === slug);
        if (!product) return [];
        const textures = rows.flatMap((texture) => {
          if (texture.productId !== product.id) return [];
          const variant = texture.variantId ? variantOf.get(texture.variantId) : undefined;
          if (texture.variantId && variant?.status !== 'active') return [];
          const file = texture.mediaId ? files.get(texture.mediaId) : undefined;
          if (texture.mediaId && !file?.ready) return [];
          return [{ texture, sku: variant?.sku ?? null, file: file ?? null }];
        });
        return [{ product, textures }];
      });
    },
  };
}

export type Visualiser = ReturnType<typeof createVisualiser>;
