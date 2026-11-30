// Where a checkout delivers (docs/design/purchasing.md P6; TD-04): the site in the link, the
// business's sites that can be delivered to, and the order form's site or address read into
// core-api's body.
import { describe, expect, it } from 'vitest';
import {
  checkoutSiteHref,
  checkoutWhere,
  deliverableSites,
  siteParam,
  whereBody,
} from '../src/lib/account/checkout-site';

const SITE = `pcx_${'C'.repeat(26)}`;
const OTHER_SITE = `pcx_${'D'.repeat(26)}`;
const ADDRESS = `adr_${'A'.repeat(26)}`;
const GONE = `adr_${'G'.repeat(26)}`;

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

describe('the site in the link', () => {
  it('takes a site’s id and nothing else', () => {
    expect(siteParam(SITE)).toBe(SITE);
    expect(siteParam(ADDRESS)).toBeNull();
    expect(siteParam(`${SITE}x`)).toBeNull();
    expect(siteParam(undefined)).toBeNull();
    expect(siteParam([SITE])).toBeNull();
  });

  it('carries the site to the checkout', () => {
    expect(checkoutSiteHref(SITE)).toBe(`/account/checkout?site=${SITE}`);
  });
});

describe('the sites a checkout can deliver to', () => {
  const address = { id: ADDRESS, line1: '4 Site Road', city: 'Bengaluru', pincode: '560038' };
  const context = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    name: 'Villa C',
    status: 'open',
    siteAddressId: ADDRESS,
    ...extra,
  });

  it('keeps open sites whose address is still the business’s, with that address', () => {
    expect(deliverableSites([context(SITE)], [address])).toEqual([
      { id: SITE, name: 'Villa C', address },
    ]);
  });

  it('leaves out a closed site, one without an address, and one whose address is gone', () => {
    const sites = deliverableSites(
      [
        context(SITE, { status: 'closed' }),
        context(OTHER_SITE, { siteAddressId: null }),
        context(`pcx_${'E'.repeat(26)}`, { siteAddressId: GONE }),
      ],
      [address],
    );
    expect(sites).toEqual([]);
  });
});

describe('where an order’s form says it is delivered', () => {
  it('reads a site, or an address', () => {
    expect(checkoutWhere(form({ site: SITE }))).toEqual({ site: SITE });
    expect(checkoutWhere(form({ address: ADDRESS }))).toEqual({ address: ADDRESS });
  });

  it('refuses both, neither, and malformed ids', () => {
    expect(checkoutWhere(form({ site: SITE, address: ADDRESS }))).toBeNull();
    expect(checkoutWhere(form({}))).toBeNull();
    expect(checkoutWhere(form({ site: ADDRESS }))).toBeNull();
    expect(checkoutWhere(form({ address: SITE }))).toBeNull();
  });

  it('names the site to core-api instead of an address', () => {
    expect(whereBody({ site: SITE })).toEqual({ procurementContextId: SITE });
    expect(whereBody({ address: ADDRESS })).toEqual({ addressId: ADDRESS });
  });
});
