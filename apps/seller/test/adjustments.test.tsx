// The manual stock correction path (offers.md §3.1, plan TD-08c): the "Adjust stock" form and
// "Confirm this count" read into core-api's reasoned adjustment, the answer said in words, and the
// actions sending each with the Idempotency-Key their form was rendered with. A count always
// carries when the page read the offer, so a sale since keeps it out; the form never reaches
// core-api when it is wrong. The session, core-api and the redirect are faked.
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adjustmentBody,
  adjustOutcome,
  confirmBody,
  CONFIRM_REASON,
  isAdjustKey,
  listQuery,
} from '../src/lib/adjustments';
import { errorText, noticeText } from '../src/lib/messages';
import type { OfferView } from '../src/lib/types';

const fake = vi.hoisted(() => ({
  post: vi.fn(),
  offers: vi.fn(),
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
  requireOwner: async (next: string) => {
    if (!fake.isOwner) throw new Error(`redirect ${next}?error=owners_only`);
    return { token: 't', org: { id: fake.org }, isOwner: true };
  },
  coreApi: () => ({ POST: fake.post }),
}));
vi.mock('../src/lib/api', () => ({ offers: fake.offers }));

const { adjustStock, confirmCount } = await import('../src/app/(hub)/offers/stock-actions');
const { AdjustPanel, adjustable } = await import('../src/app/(hub)/offers/stock-forms');

const OFFER = 'cpi_0123456789ABCDEFGHJKMNPQRS';
const LOCATION = 'slo_0123456789ABCDEFGHJKMNPQ01';
const KEY = '0b5f8a52-3c1e-4f0a-9d2b-7e6c5a4b3c2d';
const SHOWN = '2026-11-07T06:30:00.000Z';

const offer = (over: Partial<OfferView> = {}) =>
  ({
    id: OFFER,
    sku: 'TILE-1',
    title: 'Grey floor tile',
    locationId: LOCATION,
    stock: { tracked: true, onHand: 40, reserved: 3, available: 37 },
    stockFreshness: 'stale',
    stockCounted: { observedAt: '2026-11-01T06:00:00.000Z', source: 'api', syncedAt: SHOWN },
    ...over,
  }) as OfferView;

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  f.set('offerId', OFFER);
  f.set('idempotencyKey', KEY);
  f.set('shownAt', SHOWN);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const applied = (outcome: 'applied' | 'stale_ignored' = 'applied') => ({
  data: { outcome, offer: {}, movement: {} },
});

/** Where an action sent the seller (the faked redirect throws it). */
async function landed(run: Promise<void>): Promise<string> {
  try {
    await run;
  } catch (error) {
    return (error as Error).message;
  }
  return 'no redirect';
}

const OK = { kind: 'received', quantity: '5', reason: 'Delivery', shownAt: SHOWN };

beforeEach(() => {
  fake.post.mockReset();
  fake.offers.mockReset();
  fake.offers.mockResolvedValue([offer()]);
  fake.isOwner = true;
});

describe('the adjust stock form, read', () => {
  it('reads units received or damaged without a time, and a count with the page’s', () => {
    const received = { kind: 'received', quantity: '1,200', reason: ' Factory lot 4411 ' };
    expect(adjustmentBody(received)).toEqual({
      body: { kind: 'received', quantity: 1200, reason: 'Factory lot 4411' },
    });
    const damaged = { kind: 'damaged', quantity: '2', reason: 'Cracked', shownAt: SHOWN };
    expect(adjustmentBody(damaged)).toEqual({
      body: { kind: 'damaged', quantity: 2, reason: 'Cracked' },
    });
    const counted = { kind: 'counted', quantity: '0', reason: 'Shelf empty', shownAt: SHOWN };
    expect(adjustmentBody(counted)).toEqual({
      body: { kind: 'counted', quantity: 0, reason: 'Shelf empty', observedAt: SHOWN },
    });
  });

  it('names the field that is wrong', () => {
    expect(adjustmentBody({ ...OK, kind: 'set' })).toEqual({ error: 'adjust_kind' });
    for (const quantity of ['', '0', '-1', '2.5', 'ten', '10000001']) {
      expect(adjustmentBody({ ...OK, quantity }), quantity).toEqual({ error: 'adjust_quantity' });
    }
    expect(adjustmentBody({ ...OK, reason: '  ab ' })).toEqual({ error: 'reason' });
    expect(adjustmentBody({ ...OK, reason: 'x'.repeat(501) })).toEqual({ error: 'reason' });
    expect(adjustmentBody({ ...OK, reason: 'x'.repeat(500) })).toHaveProperty('body');
    // A count without the moment the page read the offer is never sent as "now".
    expect(adjustmentBody({ ...OK, kind: 'counted', shownAt: '' })).toEqual({ error: 'form' });
    const vague = { ...OK, kind: 'counted', shownAt: 'yesterday' };
    expect(adjustmentBody(vague)).toEqual({ error: 'form' });
  });

  it('confirms the shown count with the fixed reason, or nothing', () => {
    expect(confirmBody({ onHand: '40', shownAt: SHOWN })).toEqual({
      body: { kind: 'counted', quantity: 40, reason: CONFIRM_REASON, observedAt: SHOWN },
    });
    expect(confirmBody({ onHand: '', shownAt: SHOWN })).toEqual({ error: 'form' });
    expect(confirmBody({ onHand: '40', shownAt: '' })).toEqual({ error: 'form' });
    expect(CONFIRM_REASON).toBe('Confirmed as counted');
  });

  it('takes only a UUID as the key, and keeps only the list’s own narrowing', () => {
    expect(isAdjustKey(KEY)).toBe(true);
    expect(isAdjustKey('again')).toBe(false);
    expect(listQuery({ location: LOCATION, q: ' tile ', low: '1', count: '1' })).toEqual({
      location: LOCATION,
      q: 'tile',
      low: '1',
      count: '1',
    });
    expect(listQuery({ location: '//evil', q: '', low: 'yes', count: '' })).toEqual({
      location: undefined,
      q: undefined,
      low: undefined,
      count: undefined,
    });
  });
});

describe('what the seller is told', () => {
  it('says each outcome in words', () => {
    expect(adjustOutcome('received', 'applied')).toEqual({ notice: 'stock_received' });
    expect(adjustOutcome('damaged', 'applied')).toEqual({ notice: 'stock_damaged' });
    expect(adjustOutcome('counted', 'applied')).toEqual({ notice: 'stock_counted' });
    expect(adjustOutcome('counted', 'applied', true)).toEqual({ notice: 'stock_confirmed' });
    expect(adjustOutcome('counted', 'stale_ignored', true)).toEqual({ error: 'count_stale' });
    for (const code of ['stock_received', 'stock_damaged', 'stock_counted', 'stock_confirmed']) {
      expect(noticeText(code), code).toBeTruthy();
    }
    expect(errorText('count_stale')).toContain('kept on record but not applied');
    expect(errorText('STOCK_BELOW_RESERVED')).toContain('holding');
    expect(errorText('STOCK_UNTRACKED')).toContain('does not track stock');
    expect(errorText('adjust_quantity')).toContain('whole number');
  });
});

describe('the actions', () => {
  it('sends a received adjustment once per key and says it is done', async () => {
    fake.post.mockResolvedValue(applied());
    const to = await landed(adjustStock(form({ ...OK, quantity: '12' })));
    expect(to).toBe(`redirect /offers/${OFFER}?notice=stock_received`);
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/offers/{offerId}/adjustments', {
      params: { path: { orgId: fake.org, offerId: OFFER }, header: { 'idempotency-key': KEY } },
      body: { kind: 'received', quantity: 12, reason: 'Delivery' },
    });
  });

  it('says a count kept out, and core-api’s refusals, at the form', async () => {
    fake.post.mockResolvedValue(applied('stale_ignored'));
    const stale = await landed(adjustStock(form({ ...OK, kind: 'counted', quantity: '38' })));
    expect(stale).toBe(`redirect /offers/${OFFER}?error=count_stale#adjust`);
    fake.post.mockResolvedValue({ error: { error: { code: 'STOCK_BELOW_RESERVED' } } });
    const short = await landed(adjustStock(form({ ...OK, kind: 'damaged', quantity: '39' })));
    expect(short).toBe(`redirect /offers/${OFFER}?error=STOCK_BELOW_RESERVED#adjust`);
  });

  it('never reaches core-api with a wrong form, a missing key or another’s offer', async () => {
    const none = await landed(adjustStock(form({ ...OK, quantity: '0' })));
    expect(none).toContain('error=adjust_quantity#adjust');
    const keyless = await landed(adjustStock(form({ ...OK, idempotencyKey: '' })));
    expect(keyless).toContain('error=form#adjust');
    fake.offers.mockResolvedValue([offer({ locationId: null })]);
    expect(await landed(adjustStock(form(OK)))).toContain('error=NOT_FOUND');
    fake.isOwner = false;
    expect(await landed(adjustStock(form(OK)))).toContain('error=owners_only');
    expect(fake.post).not.toHaveBeenCalled();
  });

  it('confirms the shown count as observed when the page read it', async () => {
    fake.post.mockResolvedValue(applied());
    const to = await landed(confirmCount(form({ onHand: '40' })));
    expect(to).toBe(`redirect /offers/${OFFER}?notice=stock_confirmed`);
    expect(fake.post.mock.calls[0]?.[1]).toMatchObject({
      body: { kind: 'counted', quantity: 40, reason: 'Confirmed as counted', observedAt: SHOWN },
    });
  });

  it('goes back to the list as it was narrowed when confirmed from a row', async () => {
    fake.post.mockResolvedValue(applied('stale_ignored'));
    const fields = { onHand: '40', from: 'list', count: '1', location: LOCATION };
    const to = await landed(confirmCount(form(fields)));
    expect(to).toBe(`redirect /offers?location=${LOCATION}&count=1&error=count_stale`);
  });
});

describe('the adjust stock panel', () => {
  it('is for owners on tracked stock at a pickup address', () => {
    const untracked = { tracked: false, onHand: 0, reserved: 0, available: null };
    expect(adjustable(offer(), true)).toBe(true);
    expect(adjustable(offer(), false)).toBe(false);
    expect(adjustable(offer({ locationId: null }), true)).toBe(false);
    expect(adjustable(offer({ stock: untracked }), true)).toBe(false);
  });

  it('renders the count, its confirmation and the form with a key and the page’s time', () => {
    const html = renderToStaticMarkup(<AdjustPanel offer={offer()} shownAt={SHOWN} />);
    expect(html).toContain('40 on hand, 3 of them held for checkouts');
    expect(html).toContain('Count again: last');
    expect(html).toContain('Confirm this count<span class="sr-only">: 40 on hand</span>');
    expect(html).toContain('name="onHand" value="40"');
    expect(html.split(`name="shownAt" value="${SHOWN}"`)).toHaveLength(3);
    // Each form its own key.
    const keys = [...html.matchAll(/name="idempotencyKey" value="([^"]+)"/g)].map((m) => m[1]);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    expect(keys.every((key) => isAdjustKey(key ?? ''))).toBe(true);
    for (const words of ['What happened', 'Damaged or lost', 'Units', 'Reason', 'Record']) {
      expect(html, words).toContain(words);
    }
    expect(html).toMatch(/minlength="3"/i);
    expect(html).toMatch(/maxlength="500"/i);
  });
});
