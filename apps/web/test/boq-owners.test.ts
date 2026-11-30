// A business's BOQs on the web (docs/design/boq.md B11, purchasing.md P1, P2): which businesses
// show, who may make their BOQs, the links that carry the business and site, and the form fields
// core-api is sent.
import { describe, expect, it } from 'vitest';
import {
  boqsHref,
  buyingOrgs,
  chosenBuyingOrg,
  mayPrepare,
  newBoqHref,
  ownershipOf,
} from '../src/lib/account/boq-owners';
import { parseNewBoq } from '../src/lib/account/boqs';

const ORG = `org_${'T'.repeat(26)}`;
const SELLER = `org_${'S'.repeat(26)}`;
const HOME = `org_${'H'.repeat(26)}`;
const SITE = `pcx_${'C'.repeat(26)}`;
const ORGS = [
  { id: ORG, kind: 'trade_buyer', role: 'purchaser', displayName: 'Nagu Design Studio' },
  { id: SELLER, kind: 'seller', role: 'owner', displayName: 'Kaveri Tiles' },
  { id: HOME, kind: 'household', role: 'owner', displayName: 'Home' },
];

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

describe('the businesses whose BOQs show', () => {
  it('keeps those that buy for work, for roles that read their purchases', () => {
    expect(buyingOrgs(ORGS).map((o) => o.id)).toEqual([ORG]);
    expect(buyingOrgs([{ ...ORGS[0]!, role: 'accountant' }])).toEqual([]);
    expect(buyingOrgs([{ ...ORGS[0]!, kind: 'vendor', role: 'member' }])).toHaveLength(1);
  });

  it('lets owners and purchasers make them, not members', () => {
    expect(mayPrepare({ role: 'purchaser' })).toBe(true);
    expect(mayPrepare({ role: 'owner' })).toBe(true);
    expect(mayPrepare({ role: 'member' })).toBe(false);
  });

  it('chooses only one of the customer’s buying businesses', () => {
    expect(chosenBuyingOrg(ORGS, ORG)?.displayName).toBe('Nagu Design Studio');
    expect(chosenBuyingOrg(ORGS, SELLER)).toBeNull();
    expect(chosenBuyingOrg(ORGS, 'org_nope')).toBeNull();
    expect(chosenBuyingOrg(ORGS, undefined)).toBeNull();
  });
});

describe('links and fields', () => {
  it('carries the business and site in the links', () => {
    expect(boqsHref()).toBe('/account/boqs');
    expect(boqsHref(ORG)).toBe(`/account/boqs?for=${ORG}`);
    expect(newBoqHref(null)).toBe('/account/boqs/new');
    expect(newBoqHref({ orgId: ORG, contextId: SITE })).toBe(
      `/account/boqs/new?for=${ORG}&site=${SITE}`,
    );
  });

  it('reads the business and site from a form, and refuses a site alone or a bad id', () => {
    expect(ownershipOf(form({}))).toEqual({ ok: true, value: {} });
    expect(ownershipOf(form({ orgId: ORG, contextId: SITE }))).toEqual({
      ok: true,
      value: { orgId: ORG, contextId: SITE },
    });
    expect(ownershipOf(form({ contextId: SITE }))).toEqual({ ok: false });
    expect(ownershipOf(form({ orgId: 'org_x' }))).toEqual({ ok: false });
    expect(ownershipOf(form({ orgId: ORG, contextId: 'pcx_x' }))).toEqual({ ok: false });
  });

  it('sends them with a new BOQ, whichever way it is made', () => {
    expect(
      parseNewBoq(
        form({ name: 'Villa C', templateKey: 'boq.bathroom', orgId: ORG, contextId: SITE }),
      ),
    ).toEqual({
      ok: true,
      value: { name: 'Villa C', templateKey: 'boq.bathroom', orgId: ORG, contextId: SITE },
    });
    const rows = JSON.stringify([{ item: 'Tile', quantity: '12', unit: 'boxes' }]);
    expect(parseNewBoq(form({ name: 'Villa C', rows, orgId: ORG }))).toMatchObject({
      ok: true,
      value: { orgId: ORG },
    });
    expect(parseNewBoq(form({ name: 'Villa C', rows, contextId: SITE }))).toEqual({
      ok: false,
      error: 'form',
    });
  });
});
