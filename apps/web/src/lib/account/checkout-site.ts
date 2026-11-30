// Where a checkout delivers (docs/design/purchasing.md P6; TD-04): one of the customer's own
// addresses, or a site of the business the cart is bought for, whose address is the business's.
// The site travels in the link (`site`) as an address does (`address`), never both; core-api
// checks it again (the business's open site with an address, placed by one whose role places).
// Pure: unit-tested.
import { CONTEXT_ID } from './boq-owners';

const ADDRESS_ID = /^adr_[0-9A-HJKMNP-TV-Z]{26}$/;

/** A site in the link: its id, or null for anything else. */
export const siteParam = (value: unknown): string | null =>
  typeof value === 'string' && CONTEXT_ID.test(value) ? value : null;

/** The checkout priced for a business's site. */
export const checkoutSiteHref = (contextId: string) =>
  `/account/checkout?${new URLSearchParams({ site: contextId }).toString()}`;

/** A business's site or job as core-api lists it. */
export interface SiteContext {
  id: string;
  name: string;
  status: string;
  siteAddressId: string | null;
}

/** A site a checkout can deliver to: open, with one of the business's addresses. */
export interface DeliverableSite<A> {
  id: string;
  name: string;
  address: A;
}

/**
 * P6: the business's open sites that have an address still among the business's own, in the
 * order core-api lists them. A site without one cannot be delivered to.
 */
export function deliverableSites<A extends { id: string }>(
  contexts: readonly SiteContext[],
  addresses: readonly A[],
): DeliverableSite<A>[] {
  const byId = new Map(addresses.map((a) => [a.id, a]));
  return contexts.flatMap((c) => {
    const address = c.status === 'open' && c.siteAddressId ? byId.get(c.siteAddressId) : undefined;
    return address ? [{ id: c.id, name: c.name, address }] : [];
  });
}

/** Where an order's form says it is delivered: exactly one of a site and an address. */
export type CheckoutWhere = { site: string } | { address: string };

/** The form's hidden `site` or `address`; both, neither or a malformed id is refused. */
export function checkoutWhere(form: FormData): CheckoutWhere | null {
  const site = form.get('site');
  const address = form.get('address');
  if ((site === null) === (address === null)) return null;
  if (site !== null) {
    const id = siteParam(site);
    return id ? { site: id } : null;
  }
  return typeof address === 'string' && ADDRESS_ID.test(address) ? { address } : null;
}

/** core-api's checkout body for it: `procurementContextId` for a site, else `addressId`. */
export const whereBody = (
  where: CheckoutWhere,
): { procurementContextId: string } | { addressId: string } =>
  'site' in where ? { procurementContextId: where.site } : { addressId: where.address };
