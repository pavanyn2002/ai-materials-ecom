// What the room visualiser reads from Catalogue without signing in (docs/design/room-visualiser.md
// §4, §6): the active preset rooms and the textures of the products on a page or a board. Small,
// cached a minute, and never in the way: anything wrong reads as nothing, so the page simply shows
// no "See it in a room" button (§7). And the relay that passes the photos and textures on from the
// site's own origin, for the canvas.
import { z } from 'zod';
import { drawnFrom, type Scene, type VisualProduct } from '../visualiser/scene';
import type { Fetch } from './catalogue';
import { isSlug } from './values';

/** Scenes and textures change when Ops edit them; a minute old is fine. */
export const VISUALISER_TTL_SECONDS = 60;
/** core-api's limit on one textures read (catalogue MAX_TEXTURE_PRODUCTS). */
export const MAX_VISUAL_PRODUCTS = 24;

const Material = z.enum(['tile', 'laminate', 'wallpaper', 'paint']);
const Image = z.object({
  url: z.string(),
  thumb: z.string().nullable(),
  medium: z.string().nullable(),
});
const Fraction = z.number().min(0).max(1);
const Surface = z.object({
  key: z.string(),
  label: z.string(),
  kind: z.enum(['floor', 'wall']),
  materials: z.array(Material),
  corners: z.array(z.array(Fraction).length(2)).length(4),
  widthMm: z.number().positive(),
  heightMm: z.number().positive(),
});
const Scenes = z.object({
  scenes: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      room: z.string(),
      image: Image,
      surfaces: z.array(Surface),
    }),
  ),
});
const Products = z.object({
  products: z.array(
    z.object({
      id: z.string(),
      slug: z.string(),
      title: z.string(),
      brand: z.string(),
      textures: z.array(
        z.object({
          variantId: z.string().nullable(),
          sku: z.string().nullable(),
          material: Material,
          colour: z.string().nullable(),
          image: Image.nullable(),
          widthMm: z.number().positive().nullable(),
          heightMm: z.number().positive().nullable(),
        }),
      ),
    }),
  ),
});

async function read<T>(
  url: URL,
  schema: z.ZodType<T>,
  tags: string[],
  fetchImpl: Fetch,
): Promise<T | null> {
  try {
    const res = await fetchImpl(url.toString(), {
      next: { tags, revalidate: VISUALISER_TTL_SECONDS },
    });
    if (!res.ok) return null;
    const parsed = schema.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The active preset rooms with at least one surface; none when Catalogue cannot answer. */
export async function visualiserScenes(
  coreApiUrl: string,
  fetchImpl: Fetch = fetch,
): Promise<Scene[]> {
  const url = new URL('/v1/catalogue/visualiser/scenes', coreApiUrl);
  const found = await read(url, Scenes, ['visualiser:scenes'], fetchImpl);
  return (found?.scenes ?? []).filter((s) => s.surfaces.length > 0);
}

/** These products' textures, those on sale only, in the order asked; none on failure. */
export async function visualiserProducts(
  coreApiUrl: string,
  slugs: readonly string[],
  fetchImpl: Fetch = fetch,
): Promise<VisualProduct[]> {
  const wanted = [...new Set(slugs.filter(isSlug))].slice(0, MAX_VISUAL_PRODUCTS);
  if (wanted.length === 0) return [];
  const url = new URL('/v1/catalogue/visualiser/textures', coreApiUrl);
  for (const slug of wanted) url.searchParams.append('product', slug);
  const found = await read(
    url,
    Products,
    wanted.map((slug) => `product:${slug}`),
    fetchImpl,
  );
  return found?.products ?? [];
}

/** The most the relay passes on: Media's largest public image (media.md §2.1). */
export const MAX_RELAYED_BYTES = 10 * 1024 * 1024;
export const SCENE_ID = /^vsc_[0-9A-HJKMNP-TV-Z]{26}$/;
export const TEXTURE_SKU = /^[A-Z0-9][A-Z0-9-]{2,39}$/;
/** Ops' edits reach the canvas within this; the browser and any CDN keep the bytes as long. */
const RELAY_CACHE = 'public, max-age=300, stale-while-revalidate=3600';

/** The photo the canvas draws for an active scene; null for any other id. */
export function photoSource(scenes: readonly Scene[], id: string): string | null {
  const scene = scenes.find((s) => s.id === id);
  return scene ? drawnFrom(scene.image) : null;
}

/**
 * The image of a product's texture as the visualiser shows it: the variant's own (by its SKU) or
 * the product's (no SKU); null for paint, or anything not on sale or not published.
 */
export function textureSource(
  products: readonly VisualProduct[],
  slug: string,
  sku: string | null,
): string | null {
  const product = products.find((p) => p.slug === slug);
  const texture = product?.textures.find((t) => (sku ? t.sku === sku : t.variantId === null));
  return texture?.image ? drawnFrom(texture.image) : null;
}

/**
 * The relay (§6): Media's public image at a URL Catalogue gave (never one the browser names),
 * passed on as an image of at most MAX_RELAYED_BYTES, or 404 when there is none, 502 when Media
 * does not answer with one.
 */
export async function relayImage(
  source: string | null,
  fetchImpl: Fetch = fetch,
  cacheControl: string = RELAY_CACHE,
) {
  if (!source) return new Response(null, { status: 404 });
  const upstream = await fetchImpl(source, { cache: 'no-store' }).catch(() => null);
  const type = upstream?.headers.get('content-type') ?? '';
  const length = Number(upstream?.headers.get('content-length') ?? 0);
  if (!upstream?.ok || !type.startsWith('image/') || length > MAX_RELAYED_BYTES) {
    await upstream?.body?.cancel().catch(() => undefined);
    return new Response(null, { status: 502 });
  }
  return new Response(upstream.body, {
    status: 200,
    headers: {
      'content-type': type,
      'cache-control': cacheControl,
      'x-content-type-options': 'nosniff',
    },
  });
}

/**
 * A customer's own room photo (own-photo-visualiser.md R1) is never kept by a CDN or another
 * visitor's cache: only the owner's browser holds it, and not on disk.
 */
export const PRIVATE_RELAY = 'private, no-store';
