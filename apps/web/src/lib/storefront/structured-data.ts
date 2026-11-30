// JSON-LD for the product page (docs/design/storefront.md §4): a schema.org `Product` with one
// `Offer` per seller shown, at the price with GST the page shows (SF1) and the seller's legal name
// (SF2). No rating is claimed: products carry no reviews yet. Pure, so each shape is unit-tested.
import type { OfferView } from './buy-box';
import type { Product, Variant } from './catalogue';

/** Paise as schema.org's decimal price text: 118000 → "1180.00". */
export const priceText = (paise: bigint) =>
  `${paise / 100n}.${String(paise % 100n).padStart(2, '0')}`;

const GTIN_KEY: Record<number, string> = { 8: 'gtin8', 12: 'gtin12', 13: 'gtin13', 14: 'gtin14' };

export function productLd(
  siteUrl: string,
  page: {
    product: Product;
    variant: Variant | undefined;
    path: string;
    /** The variant's name, shown after the product's title when it has several. */
    variantName: string | null;
    offers: readonly OfferView[];
  },
) {
  const { product, variant } = page;
  const url = new URL(page.path, siteUrl).toString();
  const images = product.images.map((i) => i.medium ?? i.url);
  const gtin = variant?.gtin ? GTIN_KEY[variant.gtin.length] : undefined;
  const offers = page.offers.flatMap((o) =>
    o.unitWithGstPaise === null
      ? []
      : [
          {
            // i18n-ignore: schema.org type
            '@type': 'Offer',
            url,
            price: priceText(o.unitWithGstPaise),
            priceCurrency: 'INR',
            availability: 'https://schema.org/InStock',
            itemCondition: 'https://schema.org/NewCondition',
            // i18n-ignore: schema.org type (the seller's name is data)
            ...(o.seller ? { seller: { '@type': 'Organization', name: o.seller.legalName } } : {}),
          },
        ],
  );
  return {
    '@context': 'https://schema.org',
    // i18n-ignore: schema.org type
    '@type': 'Product',
    name: page.variantName ? `${product.title}, ${page.variantName}` : product.title,
    url,
    ...(product.description ? { description: product.description } : {}),
    // i18n-ignore: schema.org type (the brand's name is data)
    ...(product.brand ? { brand: { '@type': 'Brand', name: product.brand } } : {}),
    ...(variant ? { sku: variant.sku } : {}),
    ...(gtin && variant?.gtin ? { [gtin]: variant.gtin } : {}),
    ...(images.length > 0 ? { image: images } : {}),
    ...(product.path.length > 0 ? { category: product.path.map((c) => c.name).join(' > ') } : {}),
    ...(offers.length > 0 ? { offers } : {}),
  };
}
