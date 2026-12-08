// Where the customer area may send a visitor back to (public-site.md W4, W5): only paths inside
// `/account/`, with a query of ids and codes at most, so a crafted link cannot redirect off site
// or carry text into a page. After signing in, also the cart and the shop's own pages, where a
// visitor is asked to sign in from (a sample, installation, the cart's actions).
import { isShopPage } from '../storefront/paths';

const ACCOUNT_PATH = /^\/account\/[A-Za-z0-9/_-]*(\?[A-Za-z0-9=&_.%+-]{0,300})?$/;
const ACCOUNT_PATH_ONLY = /^\/account\/[A-Za-z0-9/_-]*$/;
/** A shared cart's page (shared-carts.md §3): its recipient signs in to take it, then comes back. */
const SHARED_CART_PATH = /^\/c\/[A-Za-z0-9_-]{43}$/;
/** A client board's page (client-boards.md §7): the client signs in to answer, then comes back. */
const CLIENT_BOARD_PATH = /^\/b\/[A-Za-z0-9_-]{43}$/;

/** The cart, with one of its notice codes at most (`?cart=sample_removed`). */
const CART_PATH = /^\/cart(\?[A-Za-z0-9=&_-]{0,100})?$/;

export const HOME_PATH = '/account/projects';

/**
 * Where to go after signing in: a path in the customer area (with its ids), a shared cart's or
 * client board's page, the cart, or one of the shop's pages (the product the visitor was on);
 * else the projects. Always a path on this site: one leading `/`, never `//` or a backslash
 * (which browsers read as another host), and only the characters each pattern names, so no
 * scheme, host or markup gets through.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || next.length > 600 || next.includes('//') || next.includes('\\')) return HOME_PATH;
  return ACCOUNT_PATH.test(next) ||
    SHARED_CART_PATH.test(next) ||
    CLIENT_BOARD_PATH.test(next) ||
    CART_PATH.test(next) ||
    isShopPage(next)
    ? next
    : HOME_PATH;
}

/** Where a provider's page returns to: a path in the customer area, without a query. */
export function returnPath(value: string | null | undefined): string {
  return value && ACCOUNT_PATH_ONLY.test(value) && !value.includes('//') ? value : HOME_PATH;
}

/** The path with `notice` (a code from messages.ts) added to its query. */
export function withNotice(path: string, notice: string): string {
  return `${path}${path.includes('?') ? '&' : '?'}notice=${encodeURIComponent(notice)}`;
}

/** The sign-in page that brings the visitor back to `next`. */
/** The customer's page of an enquiry, where every action and payment comes back to. */
export const enquiryPath = (id: string) => `/account/enquiries/${id}`;

export const signInPath = (next: string) =>
  `/account/sign-in?next=${encodeURIComponent(safeNext(next))}`;
