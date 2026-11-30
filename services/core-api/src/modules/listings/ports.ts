// What the listings module asks of other modules (docs/design/listing-extraction.md §6), wired in
// `src/listing-ports.ts` so this module names no other module's table.
import type { AttributeDef, Attributes } from '../catalogue';
import type { PhotoMeasure } from './rules';

export interface CategoryFacts {
  id: string;
  name: string;
  /** The category and its ancestors, nearest first (the dictionary's scope). */
  path: string[];
  leaf: boolean;
  active: boolean;
  /** Its effective attributes, product and variant level (catalogue.md §2.1). */
  attributes: AttributeDef[];
}

/** An offer as the price check reads it. */
export interface OfferFacts {
  id: string;
  sellerOrgId: string;
  productId: string;
  categoryId: string;
  /** The product's title and the variant's SKU, for Ops' words. */
  title: string;
  sku: string;
  unit: string;
  pricePaise: bigint;
  /** Active, not taken down, of an active variant of an active product. */
  live: boolean;
  /** The product's and the variant's values together. */
  attributes: Attributes;
}

export interface ListingPorts {
  /** Catalogue: a category with its effective schema; undefined when there is none. */
  category(id: string): Promise<CategoryFacts | undefined>;
  /** Commerce and Catalogue: these offers; unknown ids are left out. */
  offers(ids: readonly string[]): Promise<OfferFacts[]>;
  /**
   * Commerce and Catalogue (L2): the other sellers' lowest live offer each of a variant in this
   * category and unit whose values on the comparison axes are `match` (normalised, as
   * `comparableMatch` gives them), with its values; one row per seller, by seller, at most 5,000.
   */
  comparableOffers(
    categoryId: string,
    unit: string,
    filter: { excludeSellerOrgId: string; match: Readonly<Record<string, string>> },
  ): Promise<{ sellerOrgId: string; pricePaise: bigint; attributes: Attributes }[]>;
  /** Catalogue: a proposal's seller, state, title and photos; undefined when there is none. */
  proposal(
    id: string,
  ): Promise<
    | { id: string; sellerOrgId: string; status: string; title: string; photoIds: string[] }
    | undefined
  >;
  /** Catalogue: the open proposals that carry this photo. */
  openProposalsWithPhoto(mediaId: string): Promise<string[]>;
  /** Media: the organisation's own ready brochure's bytes; undefined for anything else. */
  brochure(orgId: string, id: string): Promise<Uint8Array | undefined>;
  /** Media: the organisation's own product photos among `ids`, and each ready one's medium variant. */
  photos(
    orgId: string,
    ids: readonly string[],
  ): Promise<{
    known: Set<string>;
    images: { id: string; bytes: Uint8Array; quality: PhotoMeasure | null }[];
  }>;
  /** Media: product photos' measurements; null when not measured. */
  photoQualities(ids: readonly string[]): Promise<Map<string, PhotoMeasure | null>>;
}
