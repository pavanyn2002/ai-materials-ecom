// The seller API's pure rules (docs/design/seller-api.md §8): webhook signatures and a receiver's
// check (W2), the retry schedule and its jitter (W3), the address and URL checks (W1) including
// the send-time lookup, event mapping, cursors and the per-key rate limit (Q4).
import { fakeClock } from '@platform/testing';
import { describe, expect, it } from 'vitest';
import {
  afterFailure,
  checkWebhookUrl,
  createRateLimiter,
  decodeCursor,
  encodeCursor,
  isPublicAddress,
  MAX_ATTEMPTS,
  newWebhookSecret,
  pageOf,
  retryBounds,
  retryDelayMs,
  safeAddress,
  signatureHeader,
  signPayload,
  verifySignature,
  webhookBody,
  webhookFromEvent,
  WebhookSendError,
} from '../src/modules/sellerapi';

const SELLER = 'org_01M4T00000000000000000000B';

describe('signatures (W2)', () => {
  const secret = newWebhookSecret();
  const body = JSON.stringify({ id: 'evt_1', type: 'order.created', data: { orderId: 'mto_1' } });

  it('signs timestamp and body with HMAC-SHA256, and a receiver checks it', () => {
    expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    const header = signatureHeader([secret], 1_792_000_000, body);
    expect(header).toBe(`t=1792000000,v1=${signPayload(secret, 1_792_000_000, body)}`);
    expect(signPayload(secret, 1_792_000_000, body)).toMatch(/^[0-9a-f]{64}$/);
    expect(verifySignature(header, secret, body, 1_792_000_100)).toBe(true);
  });

  it('refuses a changed body, another secret, and a timestamp outside the replay window', () => {
    const header = signatureHeader([secret], 1_792_000_000, body);
    expect(verifySignature(header, secret, `${body} `, 1_792_000_000)).toBe(false);
    expect(verifySignature(header, newWebhookSecret(), body, 1_792_000_000)).toBe(false);
    expect(verifySignature(header, secret, body, 1_792_000_301)).toBe(false);
    expect(verifySignature(header, secret, body, 1_791_999_699)).toBe(false);
    // A signature for another timestamp does not pass under this one.
    const moved = header.replace('t=1792000000', 't=1792000001');
    expect(verifySignature(moved, secret, body, 1_792_000_001)).toBe(false);
    expect(verifySignature('v1=abc', secret, body, 1_792_000_000)).toBe(false);
  });

  it('sends one signature per secret during a rotation, and either checks', () => {
    const old = newWebhookSecret();
    const header = signatureHeader([secret, old], 1_792_000_000, body);
    expect(header.split(',').filter((p) => p.startsWith('v1='))).toHaveLength(2);
    expect(verifySignature(header, secret, body, 1_792_000_000)).toBe(true);
    expect(verifySignature(header, old, body, 1_792_000_000)).toBe(true);
  });
});

describe('the retry schedule (W3, §5.3)', () => {
  it('doubles from a minute, within ±20% jitter', () => {
    expect(retryDelayMs(1, () => 0.5)).toBe(60_000);
    expect(retryDelayMs(2, () => 0.5)).toBe(120_000);
    expect(retryDelayMs(9, () => 0.5)).toBe(256 * 60_000);
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const { min, max } = retryBounds(attempt);
      for (const r of [0, 0.01, 0.37, 0.5, 0.99, 0.999999]) {
        const delay = retryDelayMs(attempt, () => r);
        expect(delay).toBeGreaterThanOrEqual(min);
        expect(delay).toBeLessThanOrEqual(max);
      }
      expect(retryDelayMs(attempt, () => 0)).toBe(min);
    }
  });

  it('dead-letters after the tenth failure', () => {
    const now = new Date('2026-10-24T00:00:00.000Z');
    expect(afterFailure(MAX_ATTEMPTS - 1, now, () => 0.5)).toEqual({
      status: 'pending',
      nextAttemptAt: new Date(now.getTime() + 256 * 60_000),
    });
    expect(afterFailure(MAX_ATTEMPTS, now)).toEqual({ status: 'dead' });
    // About 8½ hours from the first try to the last.
    const total = Array.from({ length: MAX_ATTEMPTS - 1 }, (_, i) =>
      retryDelayMs(i + 1, () => 0.5),
    ).reduce((a, b) => a + b, 0);
    expect(total / 3_600_000).toBeCloseTo(8.52, 1);
  });
});

describe('addresses and URLs (W1)', () => {
  it('knows public from private, local and special addresses', () => {
    for (const ip of ['93.184.216.34', '8.8.8.8', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
      expect(isPublicAddress(ip), ip).toBe(true);
    }
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '198.18.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::',
      'fe80::1',
      'fc00::1',
      'fd12:3456::1',
      'ff02::1',
      '2001:db8::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::ffff:a9fe:a9fe',
      // IPv4-compatible (deprecated) and the local-use NAT64 prefix.
      '::7f00:1',
      '::127.0.0.1',
      '::a00:1',
      '64:ff9b:1::a00:1',
      // IPv4-translated (SIIT).
      '::ffff:0:7f00:1',
      '[::1]',
      'not-an-ip',
    ]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });

  it('takes https URLs to public names, and refuses the rest with a reason', () => {
    expect(checkWebhookUrl('https://erp.kaveri.example/hooks?x=1')).toMatchObject({ ok: true });
    expect(checkWebhookUrl('https://93.184.216.34/hook')).toMatchObject({ ok: true });
    const refusals: [string, string][] = [
      ['http://erp.kaveri.example/hooks', 'not_https'],
      ['ftp://erp.kaveri.example/hooks', 'not_https'],
      ['https://user:pw@erp.kaveri.example/', 'credentials'],
      ['https://localhost/hook', 'local_host'],
      ['https://api.localhost/hook', 'local_host'],
      ['https://printer.local/hook', 'local_host'],
      ['https://db.internal/hook', 'local_host'],
      ['https://intranet/hook', 'local_host'],
      ['https://127.0.0.1/hook', 'private_address'],
      ['https://10.0.0.5:8443/hook', 'private_address'],
      ['https://169.254.169.254/latest/meta-data', 'private_address'],
      ['https://[::1]/hook', 'private_address'],
      ['https://[::ffff:127.0.0.1]/hook', 'private_address'],
      // Other spellings of loopback, any-address and unique-local: the URL parser normalises them.
      ['https://2130706433/hook', 'private_address'],
      ['https://0177.0.0.1/hook', 'private_address'],
      ['https://0x7f.1/hook', 'private_address'],
      ['https://0x7f000001/hook', 'private_address'],
      ['https://0/hook', 'private_address'],
      ['https://0.0.0.0/hook', 'private_address'],
      ['https://[fd00::1]/hook', 'private_address'],
      ['https://[::ffff:0:7f00:1]/hook', 'private_address'],
      ['https://metadata.google.internal/computeMetadata/v1', 'local_host'],
      ['not a url', 'not_a_url'],
      [`https://erp.kaveri.example/${'a'.repeat(500)}`, 'too_long'],
    ];
    for (const [url, reason] of refusals) {
      expect(checkWebhookUrl(url), url).toEqual({ ok: false, reason });
    }
  });

  it('lets a development host through over plain HTTP only when listed', () => {
    expect(checkWebhookUrl('http://127.0.0.1:4799/hook', ['127.0.0.1:4799'])).toMatchObject({
      ok: true,
      insecure: true,
    });
    expect(checkWebhookUrl('http://127.0.0.1:4800/hook', ['127.0.0.1:4799'])).toEqual({
      ok: false,
      reason: 'not_https',
    });
  });

  it('checks every address the host resolves to at send time (DNS rebinding)', async () => {
    const resolveTo =
      (...addresses: string[]) =>
      async () =>
        addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    await expect(safeAddress('erp.example', false, resolveTo('93.184.216.34'))).resolves.toEqual({
      address: '93.184.216.34',
      family: 4,
    });
    for (const resolve of [
      resolveTo('10.0.0.1'),
      resolveTo('93.184.216.34', '127.0.0.1'),
      resolveTo('::1'),
      resolveTo('169.254.169.254'),
    ]) {
      await expect(safeAddress('erp.example', false, resolve)).rejects.toEqual(
        new WebhookSendError('refused_address'),
      );
    }
    await expect(safeAddress('erp.example', false, resolveTo())).rejects.toEqual(
      new WebhookSendError('dns_failed'),
    );
    await expect(
      safeAddress('erp.example', false, async () => {
        throw new Error('ENOTFOUND');
      }),
    ).rejects.toEqual(new WebhookSendError('dns_failed'));
    // A literal is checked without a lookup; a development host is let through.
    await expect(safeAddress('127.0.0.1', false, resolveTo('93.184.216.34'))).rejects.toEqual(
      new WebhookSendError('refused_address'),
    );
    await expect(safeAddress('localhost', true, resolveTo('127.0.0.1'))).resolves.toEqual({
      address: '127.0.0.1',
      family: 4,
    });
  });
});

describe('events become webhooks (§5.1)', () => {
  it('maps seller orders and payouts to their types, without the customer', () => {
    expect(
      webhookFromEvent({
        type: 'commerce.seller_order.dispatched.v1',
        data: { orderId: 'mto_1', checkoutId: 'chk_1', customerId: 'usr_1', sellerOrgId: SELLER },
      }),
    ).toEqual({
      sellerOrgId: SELLER,
      type: 'order.dispatched',
      data: { orderId: 'mto_1', checkoutId: 'chk_1' },
    });
    expect(
      webhookFromEvent({
        type: 'payments.payout.settled.v1',
        data: { payoutId: 'pay_1', holdId: 'hold_1', payeeRef: SELLER, amountPaise: '900' },
      }),
    ).toEqual({
      sellerOrgId: SELLER,
      type: 'payout.settled',
      data: { payoutId: 'pay_1', holdId: 'hold_1', amountPaise: '900' },
    });
    expect(webhookFromEvent({ type: 'commerce.checkout.paid.v1', data: {} })).toBeNull();
    // A payout to a customer reference, not an organisation, is no seller's.
    expect(
      webhookFromEvent({ type: 'payments.payout.failed.v1', data: { payeeRef: 'usr_1' } }),
    ).toBeNull();
    expect(
      webhookBody({
        eventId: 'evt_1',
        type: 'order.created',
        createdAt: new Date('2026-10-24T00:00:00.000Z'),
        data: { orderId: 'mto_1' },
      }),
    ).toEqual({
      id: 'evt_1',
      type: 'order.created',
      createdAt: '2026-10-24T00:00:00.000Z',
      data: { orderId: 'mto_1' },
    });
  });
});

describe('pages and the rate limit (§4.2, Q4)', () => {
  it('round-trips cursors and refuses forged ones', () => {
    const after = {
      at: new Date('2026-10-24T01:02:03.004Z'),
      id: 'cpi_01M4T000000000000000000001',
    };
    expect(decodeCursor(encodeCursor(after))).toEqual(after);
    expect(decodeCursor(undefined)).toBeUndefined();
    for (const bad of ['nope', Buffer.from('["x","y"]').toString('base64url'), 'x'.repeat(201)]) {
      expect(() => decodeCursor(bad)).toThrow(/cursor/);
    }
  });

  it('pages a limit + 1 read', () => {
    const rows = [1, 2, 3].map((n) => ({
      id: `cpi_01M4T00000000000000000000${n}`,
      updatedAt: new Date(n * 1000),
    }));
    const first = pageOf(rows, 2);
    expect(first.rows).toHaveLength(2);
    expect(decodeCursor(first.nextCursor!)).toEqual({ at: rows[1]!.updatedAt, id: rows[1]!.id });
    expect(pageOf(rows.slice(2), 2).nextCursor).toBeNull();
  });

  it('allows the limit a minute per key, then refuses until the window turns', () => {
    const clock = fakeClock(new Date('2026-10-24T00:00:00.000Z'));
    const limiter = createRateLimiter({ clock, limit: 3 });
    expect([1, 2, 3].map(() => limiter.take('a').allowed)).toEqual([true, true, true]);
    const refused = limiter.take('a');
    expect(refused).toMatchObject({ allowed: false, remaining: 0, limit: 3, resetSeconds: 60 });
    expect(limiter.take('b').allowed).toBe(true);
    clock.advance(30_000);
    expect(limiter.take('a')).toMatchObject({ allowed: false, resetSeconds: 30 });
    clock.advance(30_000);
    expect(limiter.take('a')).toMatchObject({ allowed: true, remaining: 2 });
  });
});
