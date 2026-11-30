// A business's purchase orders on the web (docs/design/purchasing.md §9; TD-06): the links
// that carry the business and a revision, the steps open to a member as a purchase order stands,
// and the amendment's and the cancellation's forms read into core-api's bodies.
import { describe, expect, it } from 'vitest';
import {
  commitmentOf,
  parseAmendment,
  parseCancelReason,
  parsePurchaseOrderStep,
  percentOf,
  PROGRESS_TONE,
  PURCHASE_ORDER_PROGRESS,
  PURCHASE_ORDER_STATUSES,
  PURCHASE_ORDER_TONE,
  purchaseOrderActions,
  purchaseOrderHref,
  purchaseOrderPrintHref,
  purchaseOrdersHref,
  revisionOf,
} from '../src/lib/account/purchase-orders';

const ORG = `org_${'T'.repeat(26)}`;
const PO = `cpo_${'P'.repeat(26)}`;

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.append(k, v);
  return data;
};
const step = (fields: Record<string, string>) => parsePurchaseOrderStep(form(fields));

describe('the links', () => {
  it('carry the business, and a revision only when one is asked for', () => {
    expect(purchaseOrdersHref(ORG)).toBe(`/account/purchases/orders?for=${ORG}`);
    expect(purchaseOrderHref(ORG, PO)).toBe(`/account/purchases/orders/${PO}?for=${ORG}`);
    expect(purchaseOrderHref(ORG, PO, 2)).toBe(
      `/account/purchases/orders/${PO}?for=${ORG}&revision=2`,
    );
    expect(purchaseOrderPrintHref(ORG, PO, 1)).toBe(
      `/account/purchase-order/${PO}?for=${ORG}&revision=1`,
    );
  });

  it('read a revision from a link as a whole number from 1, or not at all', () => {
    expect(revisionOf('3')).toBe(3);
    expect(revisionOf(undefined)).toBeUndefined();
    expect(revisionOf('0')).toBeUndefined();
    expect(revisionOf('2.5')).toBeUndefined();
    expect(revisionOf('two')).toBeUndefined();
  });
});

describe('each supplier’s commitment before the order is placed (P14)', () => {
  const totals = {
    taxablePaise: '1200000',
    gstPaise: '216000',
    goodsPaise: '1416000',
    freightPaise: '50000',
    freightGstPaise: '9000',
    totalPaise: '1475000',
  };

  it('states the goods, their GST and the delivery, adding up to the total', () => {
    const origin = { city: 'Bengaluru', pincode: '560001' };
    const made = commitmentOf({ origin, totals });
    expect(made).toEqual({
      origin,
      money: {
        goodsPaise: 1200000n,
        gstPaise: 216000n,
        freightPaise: 59000n,
        totalPaise: 1475000n,
      },
    });
    const { goodsPaise, gstPaise, freightPaise, totalPaise } = made!.money!;
    expect(goodsPaise + gstPaise + freightPaise).toBe(totalPaise);
  });

  it('says what core-api said: an origin alone, the money alone, or nothing', () => {
    expect(commitmentOf({ origin: { city: 'Mysuru', pincode: '570001' }, totals: null })).toEqual({
      origin: { city: 'Mysuru', pincode: '570001' },
      money: null,
    });
    expect(commitmentOf({ origin: null, totals })?.origin).toBeNull();
    expect(commitmentOf({ origin: null, totals: null })).toBeNull();
    expect(commitmentOf({})).toBeNull();
  });
});

describe('what a member may do (P19)', () => {
  it('has a tone for every state and every progress', () => {
    expect(Object.keys(PURCHASE_ORDER_TONE).sort()).toEqual([...PURCHASE_ORDER_STATUSES].sort());
    expect(Object.keys(PROGRESS_TONE).sort()).toEqual([...PURCHASE_ORDER_PROGRESS].sort());
  });

  it('lets one who places amend or cancel while it is outstanding, and nobody after', () => {
    const open = { status: 'issued', outstanding: true } as const;
    const none = { amend: false, cancel: false };
    expect(purchaseOrderActions(open, { canPlace: true })).toEqual({ amend: true, cancel: true });
    expect(purchaseOrderActions(open, { canPlace: false })).toEqual(none);
    expect(
      purchaseOrderActions({ status: 'issued', outstanding: false }, { canPlace: true }),
    ).toEqual(none);
    expect(
      purchaseOrderActions({ status: 'cancelled', outstanding: false }, { canPlace: true }),
    ).toEqual(none);
  });
});

describe('the forms', () => {
  it('read the step every form carries, and refuse a made-up one', () => {
    expect(step({ orgId: ORG, purchaseOrderId: PO, revision: '2' })).toEqual({
      ok: true,
      value: { orgId: ORG, purchaseOrderId: PO, revision: 2 },
    });
    expect(step({ orgId: ORG, purchaseOrderId: 'x', revision: '2' })).toEqual({ ok: false });
    expect(step({ orgId: ORG, purchaseOrderId: PO, revision: '0' })).toEqual({ ok: false });
    expect(step({ orgId: 'me', purchaseOrderId: PO, revision: '1' })).toEqual({ ok: false });
  });

  it('read an amendment: a date and terms, each taken off when left empty', () => {
    expect(
      parseAmendment(form({ wantedBy: '2026-10-25', termsNote: ' Unload at gate 2. ' })),
    ).toEqual({ ok: true, value: { wantedBy: '2026-10-25', termsNote: 'Unload at gate 2.' } });
    expect(parseAmendment(form({ wantedBy: '', termsNote: '' }))).toEqual({
      ok: true,
      value: { wantedBy: null, termsNote: null },
    });
    expect(parseAmendment(form({ wantedBy: '25/10/2026' }))).toEqual({
      ok: false,
      error: 'po_date',
    });
    expect(parseAmendment(form({ termsNote: 'x'.repeat(1001) }))).toEqual({
      ok: false,
      error: 'po_terms',
    });
  });

  it('read why it is cancelled: a few words at least', () => {
    expect(parseCancelReason(form({ reason: ' Bought elsewhere. ' }))).toEqual({
      ok: true,
      value: 'Bought elsewhere.',
    });
    expect(parseCancelReason(form({ reason: 'no' }))).toEqual({ ok: false });
    expect(parseCancelReason(form({ reason: 'x'.repeat(501) }))).toEqual({ ok: false });
  });

  it('write a rate in basis points as a percentage', () => {
    expect(percentOf(1800)).toBe('18');
    expect(percentOf(250)).toBe('2.5');
    expect(percentOf(0)).toBe('0');
  });
});
