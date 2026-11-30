// A product's texture for the visualiser's canvas (docs/design/room-visualiser.md §6): the
// variant's own (`?sku=`) or the product's, passed on from Media at the URL Catalogue gives for a
// product on sale, from the site's own origin. Anything else is 404.
import { env } from '../../../../../lib/config';
import {
  relayImage,
  textureSource,
  TEXTURE_SKU,
  visualiserProducts,
} from '../../../../../lib/storefront/visualiser';
import { isSlug } from '../../../../../lib/storefront/values';

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const sku = new URL(request.url).searchParams.get('sku');
  if (!isSlug(slug) || (sku !== null && !TEXTURE_SKU.test(sku))) {
    return new Response(null, { status: 404 });
  }
  const products = await visualiserProducts(env().CORE_API_URL, [slug]);
  return relayImage(textureSource(products, slug, sku));
}
