// What the visualiser lays where (docs/design/room-visualiser.md §5, V2, V5): a scene's surfaces
// take the materials Ops allowed; a product shows its chosen variant's texture, else its own; each
// surface holds one product; the repeat follows the real sizes. A save posts the SKU the shopper
// means: the variant shown, else the one the product page or board item asked for, and only for
// a product the room shows now. Pure: unit-tested.
import { translator, type Locale } from '../../i18n/catalogue';
import { libVisualiser } from '../../i18n/messages/lib-visualiser';

export type Material = 'tile' | 'laminate' | 'wallpaper' | 'paint';

export interface SceneImage {
  url: string;
  thumb: string | null;
  medium: string | null;
}

export interface Surface {
  key: string;
  label: string;
  kind: 'floor' | 'wall';
  materials: Material[];
  /** Top-left, top-right, bottom-right, bottom-left, as fractions of the photo. */
  corners: number[][];
  widthMm: number;
  heightMm: number;
}

export interface Scene {
  id: string;
  name: string;
  room: string;
  image: SceneImage;
  surfaces: Surface[];
  /** The customer's own photo (own-photo-visualiser.md), read through its private relay. */
  own?: boolean;
}

export interface Texture {
  /** Null: the product's own, for any variant without one. */
  variantId: string | null;
  sku: string | null;
  material: Material;
  colour: string | null;
  image: SceneImage | null;
  widthMm: number | null;
  heightMm: number | null;
}

export interface VisualProduct {
  id: string;
  slug: string;
  title: string;
  brand: string;
  textures: Texture[];
}

/** What is laid on a surface: a product, as one of its variants or as itself. */
export interface Choice {
  slug: string;
  /** The texture shown: a variant's own (its SKU), or the product's (null). */
  sku: string | null;
  /** What a save posts: the variant shown, else the SKU the page or board item asked for. */
  save: string | null;
}

export type Layout = Readonly<Record<string, Choice>>;

/** The SKU the product page or each board item asked for, by product slug. */
export type Asked = Readonly<Record<string, string | null>>;

/** Each board item's SKU by its product, the first one where a product is saved twice. */
export function askedOf(items: readonly { slug: string; sku: string | null }[]): Asked {
  return items.reduce<Asked>(
    (asked, item) => (item.slug in asked ? asked : { ...asked, [item.slug]: item.sku }),
    {},
  );
}

export const MATERIAL_WORDS: Record<Material, string> = {
  tile: 'tile',
  laminate: 'laminate',
  wallpaper: 'wallpaper',
  paint: 'paint',
};

/** The texture a product shows as this variant: the variant's own, else the product's. */
export function textureFor(product: VisualProduct, sku: string | null): Texture | null {
  const own = sku ? product.textures.find((t) => t.sku === sku) : undefined;
  return own ?? product.textures.find((t) => t.variantId === null) ?? null;
}

export const canLay = (surface: Surface, texture: Texture) =>
  surface.materials.includes(texture.material);

/** V5: how many times the texture repeats across and down the surface; null for paint. */
export function repeatOf(
  surface: Surface,
  texture: Texture,
): { across: number; down: number } | null {
  if (!texture.widthMm || !texture.heightMm) return null;
  return { across: surface.widthMm / texture.widthMm, down: surface.heightMm / texture.heightMm };
}

/**
 * The SKU a save posts for a product shown with this texture: the texture's variant; else the SKU
 * asked for, unless that variant has a look of its own the shopper chose not to show.
 */
export function savedSku(
  product: VisualProduct,
  textureSku: string | null,
  asked: string | null,
): string | null {
  if (textureSku) return textureSku;
  if (!asked) return null;
  return product.textures.some((t) => t.sku === asked) ? null : asked;
}

/** A repeat as the page shows and exposes it, to two decimals. */
export const repeatText = (n: number) => n.toFixed(2);

/** Products the visualiser can lay at all. */
export const layable = (products: readonly VisualProduct[]) =>
  products.filter((p) => p.textures.length > 0);

export interface Option {
  /** `slug~sku`, the select's value. */
  value: string;
  label: string;
}

export const optionValue = (choice: Pick<Choice, 'slug' | 'sku'>) =>
  `${choice.slug}~${choice.sku ?? ''}`;

/** A select's value back as a choice among these products; null for "nothing" or unknown. */
export function choiceOf(
  value: string,
  products: readonly VisualProduct[],
  asked: Asked = {},
): Choice | null {
  const [slug = '', sku = ''] = value.split('~');
  const product = products.find((p) => p.slug === slug);
  const texture = product ? textureFor(product, sku || null) : null;
  if (!product || !texture) return null;
  return {
    slug,
    sku: texture.sku,
    save: savedSku(product, texture.sku, asked[slug] ?? null),
  };
}

/**
 * What a surface can take: each product's own texture and each variant with its own, that fit
 * the surface's materials, labelled with the material and size.
 */
export function optionsFor(surface: Surface, products: readonly VisualProduct[]): Option[] {
  return products.flatMap((product) =>
    product.textures
      .filter((t) => canLay(surface, t))
      .map((t) => {
        const size = t.widthMm && t.heightMm ? `, ${t.widthMm} × ${t.heightMm} mm` : '';
        const name = t.sku ? `${product.title} (${t.sku})` : product.title;
        return {
          value: optionValue({ slug: product.slug, sku: t.sku }),
          label: `${name}: ${MATERIAL_WORDS[t.material]}${size}`,
        };
      }),
  );
}

/** The layout with `choice` on the surface (or the surface cleared), as a new layout. */
export function lay(layout: Layout, surfaceKey: string, choice: Choice | null): Layout {
  const { [surfaceKey]: _dropped, ...rest } = layout;
  return choice ? { ...rest, [surfaceKey]: choice } : rest;
}

/**
 * Where a product goes first when the visualiser opens on a scene: the first surface that takes
 * the texture of the SKU asked for (or the product's own), if any. A save keeps that SKU.
 */
export function firstLayout(
  scene: Scene,
  product: VisualProduct | null,
  asked: string | null,
): Layout {
  const texture = product ? textureFor(product, asked) : null;
  if (!product || !texture) return {};
  const surface = scene.surfaces.find((s) => canLay(s, texture));
  const choice = {
    slug: product.slug,
    sku: texture.sku,
    save: savedSku(product, texture.sku, asked),
  };
  return surface ? lay({}, surface.key, choice) : {};
}

/**
 * The room as it opens (§1): each product, the page's own first and then in the page's or board's
 * order, laid on the first surface still empty that takes its texture (as the SKU asked for, or
 * the product's own); a product with no such surface left is not laid. A board's tile and its
 * wallpaper both show, whichever was saved last.
 */
export function fillLayout(
  scene: Scene,
  products: readonly VisualProduct[],
  asked: Asked,
  first: string | null,
): Layout {
  const ordered = [...products].sort((a, b) => Number(b.slug === first) - Number(a.slug === first));
  return ordered.reduce<Layout>((layout, product) => {
    const sku = asked[product.slug] ?? null;
    const texture = textureFor(product, sku);
    const surface = texture && scene.surfaces.find((s) => !layout[s.key] && canLay(s, texture));
    if (!texture || !surface) return layout;
    return lay(layout, surface.key, {
      slug: product.slug,
      sku: texture.sku,
      save: savedSku(product, texture.sku, sku),
    });
  }, {});
}

/** What a surface shows, laid out for the page and its data attributes. */
export interface Placed {
  surface: Surface;
  product: VisualProduct | null;
  texture: Texture | null;
  repeat: { across: number; down: number } | null;
}

export function placed(scene: Scene, layout: Layout, products: readonly VisualProduct[]) {
  return scene.surfaces.map((surface): Placed => {
    const choice = layout[surface.key];
    const product = choice ? (products.find((p) => p.slug === choice.slug) ?? null) : null;
    const texture = product && choice ? textureFor(product, choice.sku) : null;
    const fits = texture && canLay(surface, texture) ? texture : null;
    return {
      surface,
      product: fits ? product : null,
      texture: fits,
      repeat: fits ? repeatOf(surface, fits) : null,
    };
  });
}

/**
 * What a save posts (§1): the product on the surface the shopper last changed, while the room
 * still shows it there; else the first product the room shows; null when it shows none.
 */
export function inView(
  rows: readonly Placed[],
  layout: Layout,
  lastSurface: string | null,
): Choice | null {
  const shown = rows.filter((r) => r.product);
  const row = shown.find((r) => r.surface.key === lastSurface) ?? shown[0];
  return row ? (layout[row.surface.key] ?? null) : null;
}

/** The room in words, for people who cannot see the picture. */
export function describe(scene: Scene, rows: readonly Placed[], locale: Locale): string {
  const t = translator(locale, libVisualiser);
  const parts = rows.map(({ surface, product, texture, repeat }) => {
    if (!product || !texture) return t('asPhotographed', { surface: surface.label });
    return repeat
      ? t('placedAcross', {
          surface: surface.label,
          product: product.title,
          count: repeatText(repeat.across),
          material: texture.material,
        })
      : t('placed', { surface: surface.label, product: product.title });
  });
  return `${scene.name}. ${parts.join('. ')}.`;
}

/** The image the canvas draws: the EXIF-free medium variant where Media made one. */
export const drawnFrom = (image: SceneImage) => image.medium ?? image.url;

/**
 * Where the canvas reads a room's photo and a product's texture: the site's own relay
 * (room-visualiser.md §6), so the page's CSP (`img-src`) and the canvas (no CORS, never tainted)
 * take them in every environment, whatever origin Media serves from.
 */
export const photoPath = (sceneId: string) => `/api/visualiser/rooms/${sceneId}`;
export const texturePath = (slug: string, sku: string | null) =>
  `/api/visualiser/textures/${slug}${sku ? `?sku=${encodeURIComponent(sku)}` : ''}`;

/** The photo the canvas draws for a scene: a preset room's, or the customer's own (R1). */
export const scenePhotoPath = (scene: Pick<Scene, 'id' | 'own'>) =>
  scene.own ? `/api/visualiser/own/${scene.id}` : photoPath(scene.id);
