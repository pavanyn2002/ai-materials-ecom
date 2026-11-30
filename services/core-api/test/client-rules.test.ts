// Client boards' pure rules (docs/design/client-boards.md §5, C2–C4): trade and client prices and
// their rounding, what each mode shows, a link's life, and the client's contact as a link keeps it.
import { describe, expect, it } from 'vitest';
import {
  clientContact,
  clientUnitPaise,
  contactHint,
  contactHmac,
  contactMatches,
  shareExpiry,
  shareState,
  shown,
  tradeUnitPaise,
} from '../src/modules/boards';

const KEY = Buffer.alloc(32, 6).toString('base64');

describe('prices (C2)', () => {
  it('takes the tier off one unit before GST', () => {
    expect(tradeUnitPaise(100_000n, 1500)).toBe(85_000n);
    expect(tradeUnitPaise(100_000n, 0)).toBe(100_000n);
  });

  it('adds the margin and rounds up to the rupee', () => {
    expect(clientUnitPaise(85_000n, 2000)).toBe(102_000n);
    // 13,579.5 paise rounds up to ₹136.
    expect(clientUnitPaise(12_345n, 1000)).toBe(13_600n);
    expect(clientUnitPaise(100n, 0)).toBe(100n);
    expect(clientUnitPaise(101n, 0)).toBe(200n);
    expect(clientUnitPaise(100_000n, 10_000)).toBe(200_000n);
  });

  it('shows only what the mode says', () => {
    expect(shown('none', 85_000n, 102_000n)).toEqual({ unitPricePaise: null, priceKind: null });
    expect(shown('client', 85_000n, 102_000n)).toEqual({
      unitPricePaise: 102_000n,
      priceKind: 'client',
    });
    expect(shown('trade', 85_000n, 102_000n)).toEqual({
      unitPricePaise: 85_000n,
      priceKind: 'trade',
    });
    // §5: an item without a price shows none, whatever the mode.
    expect(shown('client', null, null)).toEqual({ unitPricePaise: null, priceKind: null });
  });
});

describe('a link’s life (C3)', () => {
  it('lives 30 days until revoked', () => {
    const now = new Date('2026-10-21T06:00:00.000Z');
    const expiresAt = shareExpiry(now);
    expect(expiresAt.toISOString()).toBe('2026-11-20T06:00:00.000Z');
    expect(shareState({ revokedAt: null, expiresAt }, now)).toBe('live');
    expect(shareState({ revokedAt: null, expiresAt }, expiresAt)).toBe('expired');
    expect(shareState({ revokedAt: now, expiresAt }, now)).toBe('revoked');
    // `boards.client.link_days` (configuration.md S3).
    expect(shareExpiry(now, 7).toISOString()).toBe('2026-10-28T06:00:00.000Z');
  });
});

describe('the client’s contact (C3, C4)', () => {
  it('takes a mobile number or an email, as Identity keeps them', () => {
    expect(clientContact('98450 12345')).toEqual({ kind: 'phone', value: '+919845012345' });
    expect(clientContact(' Asha.Rao@Example.COM ')).toEqual({
      kind: 'email',
      value: 'asha.rao@example.com',
    });
    expect(clientContact('12345')).toBeNull();
    expect(clientContact('asha@')).toBeNull();
  });

  it('keeps a hint, never the contact', () => {
    expect(contactHint('phone', '+919845012345')).toBe('2345');
    expect(contactHint('email', 'asha.rao@example.com')).toBe('a…@example.com');
  });

  it('matches the same contact in constant time, and nothing else', () => {
    const email = {
      contactKind: 'email' as const,
      contactHmac: contactHmac(KEY, 'email', 'asha@example.com'),
    };
    expect(contactMatches(KEY, email, 'ASHA@example.com')).toBe(true);
    expect(contactMatches(KEY, email, 'other@example.com')).toBe(false);
    expect(contactMatches(KEY, email, null)).toBe(false);
    const phone = {
      contactKind: 'phone' as const,
      contactHmac: contactHmac(KEY, 'phone', '+919845012345'),
    };
    expect(contactMatches(KEY, phone, '+91 98450 12345')).toBe(true);
    // Bound to its kind: the same text as an email never matches a phone's digest.
    expect(contactHmac(KEY, 'email', '+919845012345')).not.toBe(phone.contactHmac);
    expect(contactMatches(KEY, phone, '+919845099999')).toBe(false);
  });
});
