// The brand Comms sends under (configuration.md §6, R2-75): core-api's values, cached for 30
// seconds, never waited on by a send, and the last values kept when core-api cannot answer.
import { brand } from '@brand/config';
import { fakeClock } from '@platform/testing';
import { describe, expect, it } from 'vitest';
import { BRAND_RETRY_MS, createBrandCache, fromHeader, textNow } from '../src/brand';

const START = new Date('2026-10-23T06:00:00Z');
/** The shipped sender, until core-api answers. */
const SHIPPED_FROM = `${brand.email.fromName} <${brand.email.fromAddress}>`;

function setup(values: Record<string, unknown>) {
  const clock = fakeClock(START);
  const state = { values, calls: 0, down: false, errors: 0 };
  const cache = createBrandCache({
    clock,
    source: async (keys) => {
      state.calls += 1;
      if (state.down) throw new Error('core-api unreachable');
      return keys.map((key) => ({ key, value: state.values[key] }));
    },
    onError: () => {
      state.errors += 1;
    },
  });
  return { clock, state, cache };
}

describe('the brand Comms sends under', () => {
  it('starts with the shipped brand and takes core-api’s after a read', async () => {
    const { cache } = setup({
      'brand.names.product': 'Tilekart',
      'brand.email.from_name': 'Tilekart',
      'brand.email.from_address': 'hello@tilekart.example',
    });
    expect(cache.productName()).toBe(brand.names.product);
    expect(cache.from()).toBe(SHIPPED_FROM);
    await cache.refresh();
    expect(cache.productName()).toBe('Tilekart');
    expect(cache.from()).toBe('Tilekart <hello@tilekart.example>');
  });

  it('reads again only once the values are 30 seconds old, in the background', async () => {
    const { clock, state, cache } = setup({ 'brand.names.product': 'Tilekart' });
    await cache.refresh();
    expect(state.calls).toBe(1);
    cache.productName();
    clock.advance(29_000);
    cache.productName();
    expect(state.calls).toBe(1);
    state.values['brand.names.product'] = 'Tilekart Homes';
    clock.advance(1_000);
    // The send in hand gets the values already read; the refresh lands for the next one.
    expect(cache.productName()).toBe('Tilekart');
    await new Promise((resolve) => setImmediate(resolve));
    expect(state.calls).toBe(2);
    expect(cache.productName()).toBe('Tilekart Homes');
  });

  it('keeps the last values when core-api cannot answer, and ignores one that does not fit', async () => {
    const { clock, state, cache } = setup({
      'brand.names.product': 'Tilekart',
      'brand.email.from_address': 'not an address',
    });
    await cache.refresh();
    expect(cache.from()).toBe(SHIPPED_FROM);
    state.down = true;
    clock.advance(30_000);
    await cache.refresh();
    expect(state.errors).toBe(1);
    expect(cache.productName()).toBe('Tilekart');
  });

  it('waits for the first read at boot, at most the limit', async () => {
    const { cache } = setup({ 'brand.names.product': 'Tilekart' });
    await cache.ready(1_000);
    expect(cache.productName()).toBe('Tilekart');
    const slow = createBrandCache({
      clock: fakeClock(START),
      source: () => new Promise(() => undefined),
    });
    await slow.ready(10);
    expect(slow.productName()).toBe(brand.names.product);
  });

  it('tries again within seconds until a first read lands, then every 30 seconds', async () => {
    const { clock, state, cache } = setup({ 'brand.names.product': 'Tilekart' });
    state.down = true;
    await cache.refresh();
    expect(state.calls).toBe(1);
    clock.advance(BRAND_RETRY_MS - 1);
    cache.productName();
    expect(state.calls).toBe(1);
    state.down = false;
    clock.advance(1);
    expect(cache.productName()).toBe(brand.names.product);
    await new Promise((resolve) => setImmediate(resolve));
    expect(state.calls).toBe(2);
    expect(cache.productName()).toBe('Tilekart');
    // Once read, a failure waits out the TTL as before.
    state.down = true;
    clock.advance(30_000);
    await cache.refresh();
    expect(state.calls).toBe(3);
    clock.advance(BRAND_RETRY_MS);
    cache.productName();
    expect(state.calls).toBe(3);
    expect(cache.productName()).toBe('Tilekart');
  });

  it('keeps one read under way at a time', async () => {
    const { state, cache } = setup({ 'brand.names.product': 'Tilekart' });
    await Promise.all([cache.refresh(), cache.refresh(), cache.refresh()]);
    expect(state.calls).toBe(1);
  });

  it('retries the first read at boot until it lands, within the limit', async () => {
    let calls = 0;
    const cache = createBrandCache({
      clock: fakeClock(START),
      retryMs: 5,
      source: async (keys) => {
        calls += 1;
        if (calls < 3) throw new Error('connection refused');
        return keys.map((key) => ({
          key,
          value: key === 'brand.names.product' ? 'Tilekart' : undefined,
        }));
      },
    });
    await cache.ready(1_000);
    expect(calls).toBe(3);
    expect(cache.productName()).toBe('Tilekart');
  });

  it('refuses a sender outside the mail domain and keeps the last good one, told once', async () => {
    const refusals: string[] = [];
    const clock = fakeClock(START);
    const values: Record<string, unknown> = {
      'brand.email.from_name': 'Tilekart',
      'brand.email.from_address': 'hello@Tilekart.example',
    };
    const cache = createBrandCache({
      clock,
      source: async (keys) => keys.map((key) => ({ key, value: values[key] })),
      mailDomain: 'tilekart.example',
      onRefused: (address, domain) => refusals.push(`${address} ${domain}`),
    });
    await cache.refresh();
    expect(cache.from()).toBe('Tilekart <hello@Tilekart.example>');
    values['brand.email.from_name'] = 'Tilekart Homes';
    values['brand.email.from_address'] = 'hello@elsewhere.example';
    clock.advance(30_000);
    await cache.refresh();
    // The name changes; the sender stays the last one SES can send from.
    expect(cache.from()).toBe('Tilekart Homes <hello@Tilekart.example>');
    clock.advance(30_000);
    await cache.refresh();
    expect(refusals).toEqual(['hello@elsewhere.example tilekart.example']);
    // Without a mail domain (local providers) nothing is checked.
    const local = createBrandCache({
      clock,
      source: async (keys) => keys.map((key) => ({ key, value: values[key] })),
    });
    await local.refresh();
    expect(local.from()).toBe('Tilekart Homes <hello@elsewhere.example>');
  });

  it('encodes a long name outside ASCII as words of at most 75 characters', () => {
    const name = 'श्री गणेश गृह निर्माण एवं आंतरिक सज्जा प्राइवेट लिमिटेड';
    const from = fromHeader(name, 'a@b.example');
    const words = from.replace(/ <a@b\.example>$/, '').split(' ');
    expect(words.length).toBeGreaterThan(2);
    for (const word of words) expect(word.length).toBeLessThanOrEqual(75);
    expect(`From: ${words[0]}`.length).toBeLessThanOrEqual(76);
    const decoded = words.map((w) => Buffer.from(w.slice(10, -2), 'base64').toString('utf8'));
    expect(decoded.join('')).toBe(name);
  });

  it('quotes a sender name with specials, encodes one outside ASCII, and reads a live text', () => {
    expect(fromHeader('Tilekart, Homes', 'a@b.example')).toBe('"Tilekart, Homes" <a@b.example>');
    expect(fromHeader('घर Homes', 'a@b.example')).toBe(
      `=?UTF-8?B?${Buffer.from('घर Homes').toString('base64')}?= <a@b.example>`,
    );
    expect(fromHeader('Say "hi"', 'a@b.example')).toBe('Say hi <a@b.example>');
    expect(textNow('fixed')).toBe('fixed');
    expect(textNow(() => 'live')).toBe('live');
  });
});
