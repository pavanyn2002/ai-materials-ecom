// Server-side glue for the storefront's pages (docs/design/storefront.md §6): this deployment's
// URLs, the visitor's address for per-visitor limits (R1-52), and the cookies. The rules these
// call live beside it and are unit-tested; this only wires them to the request. The glue every
// product's pages share is `../site-data.ts`.
import 'server-only';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { coreApi } from '../account/session';
import { env } from '../config';
import { forwardedFor } from '../forwarded';
import { dispatchWindowsOf } from '../public-settings';
import { alternativesFor } from './alternatives';
import { BOARD_COOKIE, decodeGuestBoard } from './boards';
import { buyBox } from './buy-box';
import { CART_COOKIE, decodeGuestCart } from './cart';
import { cartReadOf, type CartRead } from './cart-view';
import {
  categoryList,
  categoryTree,
  productPage,
  productRedirect as productRedirectAt,
  type Product,
} from './catalogue';
import {
  collectionPage,
  featuredCollections,
  placedCollections,
  resolveRule,
  type RuleSearch,
} from './collections';
import { deliveryQuote, promiseOf, type Place } from './place';
import { samplesFor } from './samples';
import { emiOptionsFor, EmiOptions, NO_EMI } from './emi';
import { recommendationsFor, type RecommendationKind } from './recommendations';
import { searchProducts, type SearchRequest } from './search';
import { sponsoredProducts, type Placement } from './sponsored';
import { visualiserProducts, visualiserScenes } from './visualiser';

// The shared pages' glue, which the shop's pages read through here too.
export {
  storefrontSettings,
  consumerHelpline,
  selfAudit,
  publishedPolicies,
  visitorPlace,
  calculatorPlans,
  guestStyle,
  forgetMyStyle,
  myStyle,
  visitorStyle,
  styleDeck,
  previewStyle,
  myCoupons,
  sessionCookie,
} from '../site-data';

/** The live tree, once per request. */
export const tree = cache(() => categoryTree(env().CORE_API_URL));

/** Search's "ships within" choices in force (R2-74), once per request; shipped on failure. */
export const dispatchWindows = cache(() => dispatchWindowsOf(env().CORE_API_URL));
/** A product on sale by slug, once per request; null when there is none. */
export const product = cache((slug: string) => productPage(env().CORE_API_URL, slug));

/** Where a merged product's page now lives (buyer-extras.md DL14), or null. */
export const productRedirect = cache((slug: string) => productRedirectAt(env().CORE_API_URL, slug));

/** Several products by slug (a board, a comparison); one that fails reads as missing. */
export async function products(slugs: readonly string[]): Promise<Map<string, Product | null>> {
  const unique = [...new Set(slugs)];
  const found = await Promise.all(unique.map((slug) => product(slug).catch(() => null)));
  return new Map(unique.map((slug, index) => [slug, found[index] ?? null]));
}

/** A smart collection's rule run through Search (recommendations.md RC5). */
const ruleSearch: RuleSearch = async (request, size, signal) =>
  searchProducts(env().SEARCH_URL, request, fetch, await forwardedFor(), size, signal);

/** A published collection by slug, once per request, a smart one resolved; null when none. */
export const collection = cache(async (slug: string) => {
  const found = await collectionPage(env().CORE_API_URL, slug);
  return found && resolveRule(found, ruleSearch);
});

/** The CMS homepage's featured collections that are live, in its order (marketplace-operations Q1). */
export const homepageCollections = (slugs: unknown) => featuredCollections(slugs, collection);

/** The collections Ops placed on a category's page; none when core-api cannot answer (M3). */
export const placedOn = (categorySlug: string) =>
  placedCollections(env().CORE_API_URL, categorySlug, fetch, ruleSearch);

export async function search(request: SearchRequest) {
  return searchProducts(env().SEARCH_URL, request, fetch, await forwardedFor());
}

/** Most products one badge read takes (material-proof.md §4). */
const BADGE_PRODUCTS = 48;

/**
 * The authorised-seller badges of a page of results (material-proof.md P7, TP-06), read live from
 * core-api: each product's strongest role among the sellers offering it; none when it cannot answer.
 */
export async function authorisedBadges(
  productIds: readonly string[],
): Promise<Map<string, 'distributor' | 'dealer'>> {
  const ids = [...new Set(productIds)].slice(0, BADGE_PRODUCTS);
  if (ids.length === 0) return new Map();
  try {
    const { data } = await coreApi().GET('/v1/commerce/authorised-badges', {
      params: { query: { productIds: ids.join(',') } },
    });
    return new Map((data?.badges ?? []).map((b) => [b.productId, b.role] as const));
  } catch {
    return new Map();
  }
}

/** A page's sponsored results, fresh for each view (sponsored-placement.md §4); none if down. */
export async function sponsored(
  request: SearchRequest,
  placement: Placement,
  exclude: readonly string[] = [],
) {
  const visitor = await forwardedFor();
  return sponsoredProducts(env().SEARCH_URL, request, placement, {
    exclude,
    ...(visitor ? { forwardedFor: visitor } : {}),
  });
}

/** The visualiser's preset rooms (room-visualiser.md §6), once per request; none on failure. */
export const visualiserRooms = cache(() => visualiserScenes(env().CORE_API_URL));

/** The textures of the products on a page or board, those on sale only; none on failure. */
export const visualiserTextures = (slugs: readonly string[]) =>
  visualiserProducts(env().CORE_API_URL, slugs);

/** Frequently bought together and complete the look (R2-14); none when core-api cannot answer. */
export async function recommendations(
  productIds: readonly string[],
  kinds: readonly RecommendationKind[],
) {
  return recommendationsFor(env().CORE_API_URL, productIds, kinds, fetch, await forwardedFor());
}

export async function offersFor(variantId: string, place: Place, quantity: number) {
  return buyBox(env().CORE_API_URL, variantId, place, quantity, fetch, await forwardedFor());
}

/** The samples sellers offer of the variant for the visitor's city (samples.md §4). */
export async function samplesOf(variantId: string, place: Place) {
  return samplesFor(env().CORE_API_URL, variantId, place, fetch, await forwardedFor());
}

/** EMI, pay-later and bank offers for a product page's price (financing.md §5); none on failure. */
export async function emiOptions(amountPaise: bigint | null) {
  return emiOptionsFor(env().CORE_API_URL, amountPaise, fetch, await forwardedFor());
}

/**
 * The cart's EMI options at the price its checkout would charge, with each no-cost plan's price
 * (financing.md §5); none when core-api cannot answer.
 */
export async function myCartEmiOptions(
  token: string,
  addressId?: string,
  pickup: readonly string[] = [],
  /** purchasing.md P6: a site of the cart's business instead of an address. */
  contextId?: string,
  /** shared-transport.md S3: priced with the cart's shared trip. */
  shared = false,
  /** buyer-transport.md T10 (TD-30): the way chosen per consignment. */
  transport: readonly string[] = [],
): Promise<EmiOptions> {
  try {
    const { data } = await coreApi(token).GET('/v1/cart/emi-options', {
      params: {
        query: {
          ...(addressId ? { addressId } : {}),
          ...(contextId ? { contextId } : {}),
          ...(pickup.length > 0 ? { pickup: pickup.join(',') } : {}),
          ...(shared ? { shared: '1' as const } : {}),
          ...(transport.length > 0 ? { transport: transport.join(',') } : {}),
        },
      },
    });
    const parsed = EmiOptions.safeParse(data);
    return parsed.success ? parsed.data : NO_EMI;
  } catch {
    return NO_EMI;
  }
}

/** What can stand in for the variant at the place and quantity (alternatives.md §3); none on failure. */
export async function alternativesOf(variantId: string, place: Place, quantity: number) {
  return alternativesFor(
    env().CORE_API_URL,
    variantId,
    place,
    quantity,
    fetch,
    await forwardedFor(),
  );
}

/** Logistics' promise for the winner's goods to the visitor's PIN code (§7). */
export async function promiseFor(
  pincode: string,
  input: { sellerOrgId: string; variantId: string; quantity: number },
) {
  const answer = await deliveryQuote(
    env().CORE_API_URL,
    { pincode, ...input },
    fetch,
    await forwardedFor(),
  );
  return promiseOf(answer, input.sellerOrgId);
}

/** The guest board in this browser's cookie, if any. */
export async function guestBoard() {
  return decodeGuestBoard((await cookies()).get(BOARD_COOKIE)?.value);
}

/** The guest cart in this browser's cookie, if any (SF11). */
export async function guestCart() {
  return decodeGuestCart((await cookies()).get(CART_COOKIE)?.value);
}

/**
 * The customer's cart priced now, or null when the session is gone or core-api cannot answer.
 * `pickup` names the sellers' locations collected from: those parts are priced without freight.
 * `contextId` prices it for a site of the business it is bought for instead of an address
 * (purchasing.md P6); core-api refuses one that is not that business's open site with an address.
 */
export async function myCart(
  token: string,
  addressId?: string,
  pickup: readonly string[] = [],
  contextId?: string,
  /** shared-transport.md S3: priced with the cart's shared trip. */
  shared = false,
  /** buyer-transport.md T10 (TD-30): the way chosen per consignment. */
  transport: readonly string[] = [],
) {
  try {
    const { data } = await coreApi(token).GET('/v1/cart', {
      params: {
        query: {
          ...(addressId ? { addressId } : {}),
          ...(contextId ? { contextId } : {}),
          ...(pickup.length > 0 ? { pickup: pickup.join(',') } : {}),
          ...(shared ? { shared: '1' as const } : {}),
          ...(transport.length > 0 ? { transport: transport.join(',') } : {}),
        },
      },
    });
    return data ?? null;
  } catch {
    return null;
  }
}

/**
 * The customer's cart for the cart page, which must tell a session that is gone (the visitor's
 * own cart is shown) from a cart that could not be read (said so, never drawn as empty).
 */
export async function readMyCart(token: string): Promise<CartRead> {
  try {
    const { data, response } = await coreApi(token).GET('/v1/cart', { params: { query: {} } });
    return cartReadOf(data, response.status);
  } catch {
    return cartReadOf(undefined, null);
  }
}

/** Whom the cart is bought for and the businesses the customer may choose (trade-accounts.md). */
export async function myCartBuyer(token: string) {
  try {
    const { data } = await coreApi(token).GET('/v1/cart/buyer');
    return data ?? null;
  } catch {
    return null;
  }
}

/**
 * A shared cart priced now at the visitor's place (shared-carts.md H2), opening it once: `gone`
 * when the link shows nothing (unknown, expired or revoked: H1), null when core-api cannot answer.
 * The token goes in the body, never in a URL core-api logs.
 */
export async function openSharedCart(token: string, place: Place) {
  try {
    const { data, response } = await coreApi().POST('/v1/shared-carts/open', {
      body: { token, city: place.city, ...(place.pincode ? { pincode: place.pincode } : {}) },
    });
    if (data) return data;
    return response.status === 404 || response.status === 400 ? ('gone' as const) : null;
  } catch {
    return null;
  }
}

/**
 * A client board as its client sees it (client-boards.md C2): reviewed when signed in (whether
 * this person may answer, and their answers), else opened. `gone` when the link shows nothing
 * (C3), null when core-api cannot answer. The token goes in the body, never in a URL.
 */
export async function openClientBoard(token: string, session: string | undefined) {
  const gone = (status: number) => (status === 404 || status === 400 ? ('gone' as const) : null);
  try {
    if (session) {
      const { data, response } = await coreApi(session).POST('/v1/client-boards/review', {
        body: { token },
      });
      if (data) return { ...data, signedIn: true };
      // An expired session reads as signed out; anything else is the answer.
      if (response.status !== 401) return gone(response.status);
    }
    const { data, response } = await coreApi().POST('/v1/client-boards/open', { body: { token } });
    if (data) return { board: data.board, verified: false, decisions: [], signedIn: false };
    return gone(response.status);
  } catch {
    return null;
  }
}

/** The sharer's links (shared-carts.md §3, H4), or null when core-api cannot answer. */
export async function myCartShares(token: string) {
  try {
    const { data } = await coreApi(token).GET('/v1/cart/shares');
    return data?.shares ?? null;
  } catch {
    return null;
  }
}

/** The customer's boards, or null when core-api cannot answer or the session is gone. */
export async function myBoards(token: string) {
  const { data } = await coreApi(token).GET('/v1/me/boards');
  return data?.boards ?? null;
}

/** The sitemap's most products: well under a sitemap's 50,000, and an hour of cached pages. */
const SITEMAP_PRODUCTS = 2000;

/** Every live category, and the products on sale under each top category, for the sitemap. */
export async function shopForSitemap() {
  const categories = (await tree()) ?? [];
  const products: { slug: string }[] = [];
  for (const root of categories.filter((c) => c.parentId === null)) {
    let cursor: string | undefined;
    do {
      const page = await categoryList(env().CORE_API_URL, root.slug, cursor);
      if (!page) break;
      products.push(...page.products.map((p) => ({ slug: p.slug })));
      cursor = page.next ?? undefined;
    } while (cursor && products.length < SITEMAP_PRODUCTS);
    if (products.length >= SITEMAP_PRODUCTS) break;
  }
  return {
    categories: categories.map((c) => ({ slug: c.slug })),
    products: products.slice(0, SITEMAP_PRODUCTS),
  };
}
