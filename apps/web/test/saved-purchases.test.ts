// A business's saved purchases on the web (docs/design/purchasing.md §7, P5 to P9; TD-04): who may
// place, the links that carry the business, the steps open to each member as a purchase stands,
// and the forms read into core-api's bodies.
import { describe, expect, it } from 'vitest';
import {
  countParam,
  mayPlace,
  parseNote,
  parseSave,
  parseSiteAddress,
  parseStep,
  purchaseActions,
  purchaseHref,
  purchasesHref,
  PURCHASE_STATUSES,
  PURCHASE_TONE,
  takenParams,
} from '../src/lib/account/saved-purchases';

const ORG = `org_${'T'.repeat(26)}`;
const SITE = `pcx_${'C'.repeat(26)}`;
const PURCHASE = `spu_${'P'.repeat(26)}`;
const ORDER = `chk_${'K'.repeat(26)}`;
const ADDRESS = `adr_${'A'.repeat(26)}`;

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};

describe('who places, and the links', () => {
  it('lets owners place a business’s purchases, never purchasers or members', () => {
    expect(mayPlace({ role: 'owner' })).toBe(true);
    expect(mayPlace({ role: 'purchaser' })).toBe(false);
    expect(mayPlace({ role: 'member' })).toBe(false);
  });

  it('carries the business in the links', () => {
    expect(purchasesHref(ORG)).toBe(`/account/purchases?for=${ORG}`);
    expect(purchaseHref(ORG, PURCHASE)).toBe(`/account/purchases/${PURCHASE}?for=${ORG}`);
  });

  it('has a tone for every state', () => {
    expect(PURCHASE_STATUSES.map((s) => PURCHASE_TONE[s])).toEqual([
      'neutral',
      'waiting',
      'problem',
      'done',
      'neutral',
    ]);
  });
});

describe('the steps open to a member', () => {
  const preparer = { userId: 'usr_preparer', canPrepare: true, canPlace: false };
  const buyer = { userId: 'usr_owner', canPrepare: true, canPlace: true };
  const reader = { userId: 'usr_member', canPrepare: false, canPlace: false };
  const at = (status: (typeof PURCHASE_STATUSES)[number]) => ({
    status,
    preparedBy: 'usr_preparer',
  });
  const none = { revise: false, handOn: false, take: false, giveBack: false, withdraw: false };

  it('lets its preparer save it again, hand it on and withdraw it, never take it', () => {
    expect(purchaseActions(at('saved'), preparer)).toEqual({
      ...none,
      revise: true,
      handOn: true,
      withdraw: true,
    });
    expect(purchaseActions(at('handed'), preparer)).toEqual({
      ...none,
      revise: true,
      withdraw: true,
    });
    expect(purchaseActions(at('returned'), preparer)).toMatchObject({ revise: true, take: false });
  });

  it('lets one who places take it or send it back only once it is handed on', () => {
    expect(purchaseActions(at('saved'), buyer)).toEqual({ ...none, withdraw: true });
    expect(purchaseActions(at('handed'), buyer)).toEqual({
      ...none,
      take: true,
      giveBack: true,
      withdraw: true,
    });
  });

  it('gives a member who only reads, and a purchase that ended, nothing to do', () => {
    expect(purchaseActions(at('handed'), reader)).toEqual(none);
    expect(purchaseActions(at('taken'), buyer)).toEqual(none);
    expect(purchaseActions(at('withdrawn'), preparer)).toEqual(none);
  });
});

describe('the forms', () => {
  it('reads a cart saved for a site, and for a city without one', () => {
    expect(
      parseSave(form({ orgId: ORG, name: ' Villa C tiles ', contextId: SITE, note: 'Hall' })),
    ).toEqual({
      ok: true,
      value: { orgId: ORG, body: { name: 'Villa C tiles', contextId: SITE, note: 'Hall' } },
    });
    expect(
      parseSave(form({ orgId: ORG, name: 'Tiles', city: 'Bengaluru', pincode: '560038' })),
    ).toEqual({
      ok: true,
      value: { orgId: ORG, body: { name: 'Tiles', city: 'Bengaluru', pincode: '560038' } },
    });
  });

  it('reads an order bought again for a site', () => {
    expect(
      parseSave(form({ orgId: ORG, name: 'Again', contextId: SITE, fromCheckoutId: ORDER })),
    ).toEqual({
      ok: true,
      value: { orgId: ORG, body: { name: 'Again', contextId: SITE, fromCheckoutId: ORDER } },
    });
  });

  it('refuses a save without a name, a place or sound ids', () => {
    expect(parseSave(form({ orgId: ORG, name: '', city: 'Pune' }))).toEqual({
      ok: false,
      error: 'purchase_name',
    });
    expect(parseSave(form({ orgId: ORG, name: 'x'.repeat(81), city: 'Pune' }))).toEqual({
      ok: false,
      error: 'purchase_name',
    });
    expect(parseSave(form({ orgId: ORG, name: 'Tiles' }))).toEqual({
      ok: false,
      error: 'purchase_place',
    });
    expect(parseSave(form({ orgId: ORG, name: 'Tiles', city: 'Pune', pincode: '0123' }))).toEqual({
      ok: false,
      error: 'purchase_place',
    });
    expect(
      parseSave(form({ orgId: ORG, name: 'Tiles', city: 'Pune', note: 'n'.repeat(301) })),
    ).toEqual({ ok: false, error: 'purchase_note' });
    expect(parseSave(form({ orgId: 'org_x', name: 'Tiles', city: 'Pune' }))).toEqual({
      ok: false,
      error: 'form',
    });
    expect(
      parseSave(form({ orgId: ORG, name: 'Tiles', contextId: SITE, fromCheckoutId: 'chk_x' })),
    ).toEqual({ ok: false, error: 'form' });
  });

  it('reads a step’s business, purchase and revision', () => {
    expect(parseStep(form({ orgId: ORG, purchaseId: PURCHASE, revision: '2' }))).toEqual({
      ok: true,
      value: { orgId: ORG, purchaseId: PURCHASE, revision: 2 },
    });
    expect(parseStep(form({ orgId: ORG, purchaseId: PURCHASE, revision: '0' }))).toEqual({
      ok: false,
    });
    expect(parseStep(form({ orgId: ORG, purchaseId: 'spu_x', revision: '1' }))).toEqual({
      ok: false,
    });
  });

  it('wants a reason with a return, and takes a revision’s note or none', () => {
    expect(parseNote(form({ note: ' Fewer tiles ' }), true)).toEqual({
      ok: true,
      value: 'Fewer tiles',
    });
    expect(parseNote(form({}), true)).toEqual({ ok: false });
    expect(parseNote(form({}), false)).toEqual({ ok: true, value: undefined });
    expect(parseNote(form({ note: 'n'.repeat(301) }), false)).toEqual({ ok: false });
  });

  it('reads a site’s address, and an empty choice as none', () => {
    expect(parseSiteAddress(form({ orgId: ORG, contextId: SITE, siteAddressId: ADDRESS }))).toEqual(
      { ok: true, value: { orgId: ORG, contextId: SITE, siteAddressId: ADDRESS } },
    );
    expect(parseSiteAddress(form({ orgId: ORG, contextId: SITE, siteAddressId: '' }))).toEqual({
      ok: true,
      value: { orgId: ORG, contextId: SITE, siteAddressId: null },
    });
    expect(parseSiteAddress(form({ orgId: ORG, contextId: SITE, siteAddressId: 'adr_x' }))).toEqual(
      { ok: false },
    );
  });

  it('carries what a take left out as counts', () => {
    expect(takenParams({ skipped: [], rows: [] })).toEqual({});
    expect(takenParams({ skipped: [1, 2], rows: [1] })).toEqual({ skipped: '2', rows: '1' });
    expect(countParam('2')).toBe(2);
    expect(countParam('-1')).toBe(0);
    expect(countParam('many')).toBe(0);
    expect(countParam(undefined)).toBe(0);
  });
});
