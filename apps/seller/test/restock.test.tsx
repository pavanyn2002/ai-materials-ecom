// Restock in Seller Hub (docs/design/restock-suggestions.md §6, plan TD-22): the forms read
// into core-api's bodies (ticked products and their units, a draft's units with blank removing a
// product, short words), each suggestion's figures said in words, the page (switched off, what to
// order with its working, what is not suggested and why, drafts for an owner and for a member),
// and the actions with core-api's refusals in the page's words. The session, core-api and the
// redirect are faked.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { errorText, noticeText } from '../src/lib/messages';
import {
  assumptions,
  draftTotal,
  editBody,
  explain,
  placeBody,
  rate,
  restockError,
  startBody,
  stockLeft,
  suggestionRows,
  unitsField,
} from '../src/lib/restock';
import type { RestockDraftView, RestockSuggestionView, RestockView } from '../src/lib/types';

const fake = vi.hoisted(() => ({
  post: vi.fn(),
  put: vi.fn(),
  requireSeller: vi.fn(),
  restockSuggestions: vi.fn(),
  restockDrafts: vi.fn(),
  isOwner: true,
  org: 'org_0123456789ABCDEFGHJKMNPQRS',
}));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('../src/lib/session', () => ({
  requireSeller: fake.requireSeller,
  requireOwner: async (next: string) => {
    if (!fake.isOwner) throw new Error(`redirect ${next}?error=owners_only`);
    return { token: 't', org: { id: fake.org }, isOwner: true };
  },
  coreApi: () => ({ POST: fake.post, PUT: fake.put }),
}));
vi.mock('../src/lib/api', () => ({
  restockSuggestions: fake.restockSuggestions,
  restockDrafts: fake.restockDrafts,
}));

const { startDraft, saveDraft, placeDraft, closeDraft, discardDraft } =
  await import('../src/app/(hub)/restock/actions');
const { default: RestockPage } = await import('../src/app/(hub)/restock/page');

const TILE = 'cpi_0123456789ABCDEFGHJKMNPQ01';
const GROUT = 'cpi_0123456789ABCDEFGHJKMNPQ02';
const DRAFT = 'rsd_0123456789ABCDEFGHJKMNPQ01';
const PLACED = 'rsd_0123456789ABCDEFGHJKMNPQ02';
const KEY = '0b5f8a52-3c1e-4f0a-9d2b-7e6c5a4b3c2d';
const AT = '2026-11-10T06:00:00.000Z';

/** The design's worked example (§1). */
const basis = (over: Partial<RestockSuggestionView['basis']> = {}) => ({
  windowDays: 30,
  leadTimeDays: 7,
  safetyDays: 7,
  coverDays: 14,
  historyDays: 90,
  daysCounted: 30,
  sold: 62,
  returned: 2,
  netSold: 60,
  saleDays: 30,
  oneOff: null,
  previousNetSold: 48,
  onHand: 20,
  held: 4,
  available: 16,
  inTransit: 0,
  placed: 0,
  position: 16,
  safetyStock: 14,
  reorderPoint: 28,
  orderUpTo: 56,
  daysOfStock: 8,
  ...over,
});
const suggestion = (over: Partial<RestockSuggestionView> = {}): RestockSuggestionView => ({
  offerId: TILE,
  variantId: 'var_tile',
  locationId: 'slo_shop',
  title: 'Grey floor tile',
  sku: 'TILE-1',
  locationCode: 'BLR-2',
  verdict: 'order',
  suggested: 40,
  drafted: 0,
  basis: basis(),
  ...over,
});
const quiet = suggestion({
  offerId: GROUT,
  title: '',
  sku: '',
  locationCode: null,
  verdict: 'sparse',
  suggested: 0,
  basis: basis({ sold: 9, returned: 0, netSold: 9, saleDays: 2, daysOfStock: 53 }),
});
const view = (over: Partial<RestockView> = {}): RestockView => ({
  enabled: true,
  windowDays: 30,
  leadTimeDays: 7,
  safetyDays: 7,
  coverDays: 14,
  minHistoryDays: 14,
  minSaleDays: 3,
  oneOffSharePct: 50,
  placedCountsDays: 30,
  openDraftsMax: 20,
  truncated: false,
  suggestions: [suggestion(), quiet],
  ...over,
});
const draft = (over: Partial<RestockDraftView> = {}): RestockDraftView => ({
  id: DRAFT,
  status: 'draft',
  supplierName: 'Kajaria Distributors',
  reference: null,
  note: 'Ask for the scheme',
  lines: [
    {
      offerId: TILE,
      variantId: 'var_tile',
      title: 'Grey floor tile',
      sku: 'TILE-1',
      locationCode: 'BLR-2',
      quantity: 48,
      verdict: 'order',
      suggested: 40,
      basis: basis(),
    },
  ],
  createdBy: 'usr_1',
  createdAt: AT,
  placed: null,
  closed: null,
  discarded: null,
  version: 3,
  ...over,
});
const placed = draft({
  id: PLACED,
  status: 'placed',
  reference: 'PO-2291',
  placed: { by: 'usr_1', at: AT },
});

const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const value of Array.isArray(v) ? v : [v]) f.append(k, value);
  }
  return f;
};

async function landed(run: Promise<unknown>): Promise<string> {
  try {
    await run;
  } catch (error) {
    return (error as Error).message;
  }
  return 'no redirect';
}

const render = async (searchParams: Record<string, string> = {}) =>
  renderToStaticMarkup(
    (await RestockPage({ searchParams: Promise.resolve(searchParams) })) as ReactElement,
  );

beforeEach(() => {
  for (const fn of [
    fake.post,
    fake.put,
    fake.requireSeller,
    fake.restockSuggestions,
    fake.restockDrafts,
  ])
    fn.mockReset();
  fake.isOwner = true;
  fake.requireSeller.mockImplementation(async () => ({
    token: 't',
    org: { id: fake.org, name: 'Kaveri', role: fake.isOwner ? 'owner' : 'member' },
    isOwner: fake.isOwner,
  }));
  fake.restockSuggestions.mockResolvedValue(view());
  fake.restockDrafts.mockResolvedValue([draft(), placed]);
  fake.post.mockResolvedValue({ data: {} });
  fake.put.mockResolvedValue({ data: {} });
});

describe('the forms, read', () => {
  it('reads the ticked products with their units and the seller’s words', () => {
    expect(
      startBody([TILE, GROUT, TILE], {
        [unitsField(TILE)]: '1,200',
        [unitsField(GROUT)]: '5',
        supplierName: ' Kajaria ',
        note: '',
      }),
    ).toEqual({
      body: {
        lines: [
          { offerId: TILE, quantity: 1200 },
          { offerId: GROUT, quantity: 5 },
        ],
        supplierName: 'Kajaria',
      },
    });
    expect(startBody([], {})).toEqual({ error: 'restock_pick' });
    expect(startBody(['nope'], { 'units:nope': '1' })).toEqual({ error: 'form' });
    const many = Array.from({ length: 201 }, (_, i) => `cpi_${String(i).padStart(26, '0')}`);
    expect(startBody(many, {})).toEqual({ error: 'restock_many' });
    for (const units of ['', '0', '1.5', '-2', '99999999999']) {
      expect(startBody([TILE], { [unitsField(TILE)]: units })).toEqual({ error: 'restock_units' });
    }
    expect(startBody([TILE], { [unitsField(TILE)]: '1', supplierName: 'x'.repeat(121) })).toEqual({
      error: 'restock_words',
    });
  });

  it('reads an edit: blank or 0 takes a product off, and something must be left', () => {
    expect(
      editBody([TILE, GROUT], {
        version: '3',
        [unitsField(TILE)]: '36',
        [unitsField(GROUT)]: '',
        reference: 'PO-1',
      }),
    ).toEqual({
      body: { version: 3, lines: [{ offerId: TILE, quantity: 36 }], reference: 'PO-1' },
    });
    expect(editBody([TILE], { version: '3', [unitsField(TILE)]: '0' })).toEqual({
      error: 'restock_empty',
    });
    expect(editBody([TILE], { version: '3', [unitsField(TILE)]: 'ten' })).toEqual({
      error: 'restock_units',
    });
    expect(editBody([TILE], { version: '', [unitsField(TILE)]: '1' })).toEqual({ error: 'form' });
    expect(
      editBody([TILE], { version: '3', [unitsField(TILE)]: '1', note: 'x'.repeat(501) }),
    ).toEqual({ error: 'restock_words' });
  });

  it('reads a placed order’s optional reference', () => {
    expect(placeBody({ reference: ' PO-9 ' })).toEqual({ body: { reference: 'PO-9' } });
    expect(placeBody({})).toEqual({ body: {} });
    expect(placeBody({ reference: 'x'.repeat(61) })).toEqual({ error: 'restock_words' });
  });

  it('says core-api’s refusals in the page’s words', () => {
    expect(restockError('STOCK_UNTRACKED')).toBe('restock_untracked');
    expect(restockError('RESTOCK_OFF')).toBe('RESTOCK_OFF');
    for (const code of [
      'RESTOCK_OFF',
      'RESTOCK_DRAFT_INVALID',
      'RESTOCK_DRAFT_DONE',
      'RESTOCK_DRAFT_CHANGED',
      'RESTOCK_DRAFTS_FULL',
      'restock_many',
      'restock_untracked',
      'restock_pick',
      'restock_units',
      'restock_empty',
      'restock_words',
    ]) {
      expect(errorText(code), code).not.toBe(errorText('no_such_code'));
    }
    for (const code of [
      'restock_started',
      'restock_saved',
      'restock_placed',
      'restock_closed',
      'restock_discarded',
    ]) {
      expect(noticeText(code), code).toBeTruthy();
    }
  });
});

describe('the figures in words (RS1)', () => {
  const needs = { minHistoryDays: 14, minSaleDays: 3 };

  it('shows how a suggestion was worked out, figure by figure', () => {
    expect(explain(suggestion(), needs)).toEqual([
      'Sold 62 and 2 came back in the last 30 days.',
      'Counted 60 over 30 days: about 2 a day. The 30 days before: 48.',
      '20 on hand, 4 held for orders: 16 to sell.',
      'A delivery takes 7 days (14 sell meanwhile), 14 kept as safety (7 days of sales): reorder at 28 or fewer.',
      'An order covers 14 days more: stock up to 56, so order 56 − 16 = 40.',
    ]);
    expect(rate({ netSold: 7, daysCounted: 30 })).toBe('0.2');
    expect(stockLeft(basis())).toBe('8 days of stock left');
    expect(stockLeft(basis({ daysOfStock: 0 }))).toBe('None left to sell');
    expect(stockLeft(basis({ daysOfStock: null }))).toBeNull();
  });

  it('names what is coming, a one-off day, and why nothing is suggested', () => {
    const coming = explain(
      suggestion({
        verdict: 'enough',
        suggested: 0,
        basis: basis({ inTransit: 6, placed: 10, position: 32 }),
      }),
      needs,
    );
    expect(coming[2]).toBe(
      '20 on hand, 4 held for orders, 6 on the way from another address, 10 on orders you placed: 32 to sell.',
    );
    expect(coming[4]).toBe('32 is above 28: nothing to order yet.');
    // At the reorder point with nothing more to order up to: never "2 is above 2".
    const level = explain(
      suggestion({
        verdict: 'enough',
        suggested: 0,
        basis: basis({ position: 2, reorderPoint: 2, orderUpTo: 2, historyDays: 20 }),
      }),
      needs,
    );
    expect(level[4]).toBe('Already at the 2 an order would bring it to: nothing to order yet.');
    // A product younger than the window has no window before it to show.
    expect(level[1]).toBe('Counted 60 over 30 days: about 2 a day.');

    const project = explain(
      suggestion({ basis: basis({ sold: 262, oneOff: { day: '2026-11-04', units: 200 } }) }),
      needs,
    );
    expect(project[1]).toBe('200 sold on 2026-11-04 alone: left out as a one-off order.');

    expect(
      explain(
        suggestion({ verdict: 'no_history', suggested: 0, basis: basis({ historyDays: 1 }) }),
        needs,
      ),
    ).toEqual(['Stock tracked for 1 day. Suggestions start after 14 days of history.']);
    expect(
      explain(
        suggestion({ verdict: 'no_sales', suggested: 0, basis: basis({ sold: 0, returned: 0 }) }),
        needs,
      ),
    ).toEqual(['Sold 0 in the last 30 days.', 'Nothing sold to work a rate from.']);
    expect(explain(quiet, needs)).toEqual([
      'Sold 9 in the last 30 days.',
      'Sold on 2 days only. Suggestions need sales on 3 days.',
    ]);
  });

  it('names products, splits what to order from the rest, and totals a draft', () => {
    const rows = suggestionRows(view().suggestions);
    expect(rows.toOrder.map((r) => [r.product, r.sku, r.place])).toEqual([
      ['Grey floor tile', 'TILE-1', 'BLR-2'],
    ]);
    expect(rows.rest.map((r) => r.product)).toEqual(['A product no longer listed']);
    expect(draftTotal(draft())).toBe('1 product, 48 units');
    expect(assumptions(view())).toContain('a delivery taking 7 days');
  });
});

describe('the page', () => {
  it('shows what to order with its working, what is not suggested, and drafts to an owner', async () => {
    const html = await render();
    expect(html).toContain('Grey floor tile');
    expect(html).toContain('so order 56 − 16 = 40');
    expect(html).toContain(`name="${unitsField(TILE)}"`);
    expect(html).toContain('Start a draft');
    expect(html).toContain('Not suggested (1)');
    expect(html).toContain('Too few days with a sale');
    expect(html).toContain('Kajaria Distributors');
    expect(html).toContain('Save changes');
    expect(html).toContain('I have placed this order');
    expect(html).toContain('Close: the goods came');
    expect(html).toContain('Reference: PO-2291');
    expect(html).toContain('We never order anything for you');
    expect(html).not.toContain('not switched on');
  });

  it('says so when switched off, still showing drafts already started', async () => {
    fake.restockSuggestions.mockResolvedValue(view({ enabled: false, suggestions: [] }));
    const html = await render();
    expect(html).toContain('not switched on for your business');
    expect(html).not.toContain('Start a draft');
    expect(html).toContain('Kajaria Distributors');
    expect(html).toContain('I have placed this order');
  });

  it('lets a member read everything and change nothing', async () => {
    fake.isOwner = false;
    const html = await render();
    expect(html).toContain('so order 56 − 16 = 40');
    expect(html).toContain('Kajaria Distributors');
    for (const control of [
      'Start a draft',
      'Save changes',
      'I have placed',
      'Discard',
      'name="pick"',
    ]) {
      expect(html, control).not.toContain(control);
    }
  });

  it('shows the notice and the error it was sent back with', async () => {
    expect(await render({ notice: 'restock_placed' })).toContain('count as coming');
    expect(await render({ error: 'RESTOCK_DRAFT_CHANGED' })).toContain(
      'Someone changed this draft',
    );
  });
});

describe('the actions', () => {
  it('starts a draft from the ticked products with the form’s key', async () => {
    const to = await landed(
      startDraft(
        form({
          idempotencyKey: KEY,
          pick: [TILE],
          [unitsField(TILE)]: '48',
          [unitsField(GROUT)]: '5',
          supplierName: 'Kajaria',
        }),
      ),
    );
    expect(to).toBe('redirect /restock?notice=restock_started#drafts');
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/restock/drafts', {
      params: { path: { orgId: fake.org }, header: { 'idempotency-key': KEY } },
      body: { lines: [{ offerId: TILE, quantity: 48 }], supplierName: 'Kajaria' },
    });
  });

  it('sends nothing for a form without our key, nothing ticked or bad units', async () => {
    expect(await landed(startDraft(form({ pick: [TILE], [unitsField(TILE)]: '1' })))).toBe(
      'redirect /restock?error=form#to-order',
    );
    expect(await landed(startDraft(form({ idempotencyKey: KEY })))).toBe(
      'redirect /restock?error=restock_pick#to-order',
    );
    expect(
      await landed(startDraft(form({ idempotencyKey: KEY, pick: [TILE], [unitsField(TILE)]: '' }))),
    ).toBe('redirect /restock?error=restock_units#to-order');
    expect(fake.post).not.toHaveBeenCalled();
  });

  it('saves a draft under the version shown, and says core-api’s refusal', async () => {
    const fields = {
      draftId: DRAFT,
      version: '3',
      offerId: [TILE, GROUT],
      [unitsField(TILE)]: '36',
      [unitsField(GROUT)]: '',
      reference: 'PO-1',
    };
    expect(await landed(saveDraft(form(fields)))).toBe(
      `redirect /restock?notice=restock_saved#${DRAFT}`,
    );
    expect(fake.put).toHaveBeenCalledWith('/v1/orgs/{orgId}/restock/drafts/{draftId}', {
      params: { path: { orgId: fake.org, draftId: DRAFT } },
      body: { version: 3, lines: [{ offerId: TILE, quantity: 36 }], reference: 'PO-1' },
    });
    fake.put.mockResolvedValue({ error: { error: { code: 'RESTOCK_DRAFT_CHANGED' } } });
    expect(await landed(saveDraft(form(fields)))).toBe(
      `redirect /restock?error=RESTOCK_DRAFT_CHANGED#${DRAFT}`,
    );
    expect(await landed(saveDraft(form({ ...fields, draftId: 'x' })))).toBe(
      'redirect /restock?error=form',
    );
  });

  it('marks a draft placed, closes it and discards it', async () => {
    expect(await landed(placeDraft(form({ draftId: DRAFT, reference: ' PO-9 ' })))).toBe(
      `redirect /restock?notice=restock_placed#${DRAFT}`,
    );
    expect(fake.post).toHaveBeenLastCalledWith('/v1/orgs/{orgId}/restock/drafts/{draftId}/place', {
      params: { path: { orgId: fake.org, draftId: DRAFT } },
      body: { reference: 'PO-9' },
    });
    expect(await landed(closeDraft(form({ draftId: PLACED })))).toBe(
      `redirect /restock?notice=restock_closed#${PLACED}`,
    );
    expect(fake.post).toHaveBeenLastCalledWith('/v1/orgs/{orgId}/restock/drafts/{draftId}/close', {
      params: { path: { orgId: fake.org, draftId: PLACED } },
    });
    fake.post.mockResolvedValue({ error: { error: { code: 'RESTOCK_DRAFT_DONE' } } });
    expect(await landed(discardDraft(form({ draftId: PLACED })))).toBe(
      `redirect /restock?error=RESTOCK_DRAFT_DONE#${PLACED}`,
    );
    expect(fake.post).toHaveBeenLastCalledWith(
      '/v1/orgs/{orgId}/restock/drafts/{draftId}/discard',
      { params: { path: { orgId: fake.org, draftId: PLACED } } },
    );
  });

  it('sends a member back before anything is asked of core-api', async () => {
    fake.isOwner = false;
    const key = { idempotencyKey: KEY, pick: [TILE], [unitsField(TILE)]: '1' };
    expect(await landed(startDraft(form(key)))).toBe('redirect /restock?error=owners_only');
    expect(await landed(placeDraft(form({ draftId: DRAFT })))).toBe(
      'redirect /restock?error=owners_only',
    );
    expect(fake.post).not.toHaveBeenCalled();
  });
});
