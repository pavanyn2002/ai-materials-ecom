// The product's look in the room visualiser (room-visualiser.md V3): the whole product's texture
// and any variant's own, each removable; and setting one, as a tileable image with the real size of
// one repeat, or a paint colour.
// In the admin's look (TF-UI-40): a kit card, each texture a row with its swatch; a paint
// colour drawn as an SVG fill, so no inline style.
import { CatalogueImages } from '../../../../../components/catalogue-images';
import { HINT } from '../../../../../components/ds';
import { Button, Card, Input, Select } from '../../../../../components/kit';
import {
  MATERIALS,
  textureText,
  TEXTURE_MM,
  type ProductTexture,
} from '../../../../../lib/visualiser';
import { removeProductTexture, saveProductTexture } from './actions';
import { ANCHOR, CARD_FORM } from './forms';

const MATERIAL_OPTIONS = Object.entries(MATERIALS).map(([value, label]) => ({ value, label }));

/** A texture's swatch: a small square, the image or the colour. */
// i18n-ignore: class names
const SWATCH = 'size-10 shrink-0 rounded-sm border border-border object-cover';

function Swatch({ texture }: { texture: ProductTexture }) {
  if (texture.image) {
    return <img className={SWATCH} src={texture.image.thumb ?? texture.image.url} alt="" />;
  }
  return (
    <svg className={SWATCH} viewBox="0 0 1 1" aria-hidden="true">
      <rect width="1" height="1" fill={texture.colour ?? 'transparent'} />
    </svg>
  );
}

export function TexturesCard({
  productId,
  variants,
  textures,
  canManage,
}: {
  productId: string;
  variants: readonly { id: string; sku: string }[];
  /** Null when they could not be read. */
  textures: readonly ProductTexture[] | null;
  canManage: boolean;
}) {
  const skuOf = (variantId: string | null) =>
    variantId ? (variants.find((v) => v.id === variantId)?.sku ?? variantId) : null;
  return (
    <Card
      id="texture"
      className={ANCHOR}
      title="Visualiser texture"
      description="How it looks in the room visualiser: one repeat of a tileable image at its real size, or a paint colour. A variant’s own wins over the product’s."
    >
      {textures === null ? (
        <p className={HINT}>The textures could not be read now; reload to try again.</p>
      ) : textures.length === 0 ? (
        <p className={HINT}>No texture: the product is not offered in the visualiser.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {textures.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 py-2 first:pt-0 last:pb-0">
              <Swatch texture={t} />
              <span className="min-w-0 flex-1 text-sm text-ink">
                {skuOf(t.variantId) ?? 'Whole product'}: {textureText(t)}
                {t.mediaId && !t.image ? ' (processing)' : ''}
              </span>
              {canManage && (
                <form action={removeProductTexture}>
                  <input type="hidden" name="productId" value={productId} />
                  <input type="hidden" name="textureId" value={t.id} />
                  <Button
                    type="submit"
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove the texture of ${skuOf(t.variantId) ?? 'the whole product'}`}
                  >
                    Remove
                  </Button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
      {canManage && (
        <form action={saveProductTexture} className={`${CARD_FORM} border-t border-border pt-4`}>
          <input type="hidden" name="productId" value={productId} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="For"
              name="variantId"
              options={[
                { value: '', label: 'The whole product' },
                ...variants.map((v) => ({ value: v.id, label: `Variant ${v.sku}` })),
              ]}
            />
            <Select label="Material" name="material" required options={MATERIAL_OPTIONS} />
          </div>
          <Input
            label="Paint colour (paint only)"
            name="colour"
            type="color"
            defaultValue="#d9cbb5"
            className="w-20 p-1"
            fieldClassName="self-start"
          />
          <CatalogueImages
            name="mediaId"
            legend="Texture image (not for paint)"
            max={1}
            initial={[]}
            purpose="product_texture"
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Real width of one repeat (mm)"
              name="widthMm"
              type="number"
              min={TEXTURE_MM.min}
              max={TEXTURE_MM.max}
              hint="What the image shows across, e.g. 600 for a 600 × 600 mm tile."
            />
            <Input
              label="Real height of one repeat (mm)"
              name="heightMm"
              type="number"
              min={TEXTURE_MM.min}
              max={TEXTURE_MM.max}
            />
          </div>
          <Button type="submit">Save texture</Button>
        </form>
      )}
    </Card>
  );
}
