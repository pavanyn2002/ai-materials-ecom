// Sellers' counts from the storefront (docs/design/seller-analytics.md A3): what each page reports,
// crawlers and prefetches skipped, and a sender that never throws.
import { describe, expect, it, vi } from 'vitest';
import {
  backFromAction,
  cartSignal,
  fromAction,
  listedSignal,
  MAX_LISTED,
  notAShopper,
  sendSignals,
  viewSignal,
} from '../src/lib/storefront/signals';

const answer = (status: number) => vi.fn(async () => new Response('{}', { status }));
const CHROME =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36';
const headersOf = (values: Record<string, string>) => (name: string) => values[name] ?? null;

describe('who is a shopper', () => {
  it('counts a browser, and never a crawler, a link preview, an audit or a missing agent', () => {
    expect(notAShopper(headersOf({ 'user-agent': CHROME }))).toBe(false);
    for (const agent of [
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; bingbot/2.0)',
      'facebookexternalhit/1.1',
      'WhatsApp/2.23.20.0',
      'Mozilla/5.0 Chrome-Lighthouse',
      'Mozilla/5.0 AhrefsBot/7.0',
    ]) {
      expect(notAShopper(headersOf({ 'user-agent': agent })), agent).toBe(true);
    }
    expect(notAShopper(headersOf({}))).toBe(true);
  });

  it('knows a server action, whose redirect renders its page again in the same response', () => {
    expect(fromAction(headersOf({ 'user-agent': CHROME, 'next-action': 'abc123' }))).toBe(true);
    expect(fromAction(headersOf({ 'user-agent': CHROME }))).toBe(false);
  });

  it('knows the page its own form brings the visitor back to, which is no new view', () => {
    const query = (values: Record<string, string>) => (name: string) => values[name];
    expect(backFromAction(query({ cart: 'added_guest', quantity: '3' }))).toBe(true);
    expect(backFromAction(query({ place: 'pincode' }))).toBe(true);
    expect(backFromAction(query({ board: 'saved' }))).toBe(true);
    expect(backFromAction(query({ quantity: '3', sku: 'TILE-1' }))).toBe(false);
  });

  it('skips a prefetch, which is not a visit', () => {
    expect(notAShopper(headersOf({ 'user-agent': CHROME, 'next-router-prefetch': '1' }))).toBe(
      true,
    );
    expect(notAShopper(headersOf({ 'user-agent': CHROME, 'sec-purpose': 'prefetch' }))).toBe(true);
    expect(notAShopper(headersOf({ 'user-agent': CHROME, purpose: 'prefetch' }))).toBe(true);
  });
});

describe('what a page reports', () => {
  it('lists each product once, at most a page of them, and nothing for an empty page', () => {
    expect(listedSignal(['prd_1', 'prd_2', 'prd_1'], true)).toEqual({
      kind: 'listed',
      productIds: ['prd_1', 'prd_2'],
      search: true,
    });
    const many = Array.from({ length: MAX_LISTED + 5 }, (_, i) => `prd_${i}`);
    expect(listedSignal(many, false)?.productIds).toHaveLength(MAX_LISTED);
    expect(listedSignal([], false)).toBeNull();
  });

  it('carries a view’s variant, quantity and city, and a cart’s offer; never a PIN code', () => {
    const view = viewSignal({
      variantId: 'var_1',
      quantity: 4,
      city: 'Bengaluru',
      shownOfferId: 'cpi_1',
    });
    expect(view).toEqual({
      kind: 'viewed',
      variantId: 'var_1',
      quantity: 4,
      city: 'Bengaluru',
      shownOfferId: 'cpi_1',
    });
    expect(cartSignal({ variantId: 'var_1', offerId: 'cpi_1', quantity: 4 })).toEqual({
      kind: 'carted',
      variantId: 'var_1',
      offerId: 'cpi_1',
      quantity: 4,
    });
    expect(JSON.stringify(view)).not.toMatch(/pincode|\b\d{6}\b/);
  });
});

describe('the sender', () => {
  it('posts as the storefront and never throws', async () => {
    const fetchImpl = answer(202);
    const signals = [listedSignal(['prd_1'], true)!];
    expect(await sendSignals('http://core.test', 'svc', signals, fetchImpl)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith('http://core.test/internal/storefront/signals', {
      method: 'POST',
      cache: 'no-store',
      headers: { authorization: 'Bearer svc', 'content-type': 'application/json' },
      body: JSON.stringify({ signals }),
    });
    expect(await sendSignals('http://core.test', 'svc', [], fetchImpl)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await sendSignals('http://core.test', 'svc', signals, answer(403))).toBe(false);
    const down = vi.fn(async () => Promise.reject(new Error('down')));
    expect(await sendSignals('http://core.test', 'svc', signals, down)).toBe(false);
  });
});
