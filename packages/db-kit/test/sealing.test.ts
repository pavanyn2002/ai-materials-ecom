import { createCipheriv } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createSealer, keyedHash } from '../src';

const key = Buffer.alloc(32, 9).toString('base64');

describe('sealing', () => {
  it('round-trips, never repeats a ciphertext, and refuses tampering and bad keys', () => {
    const sealer = createSealer(key);
    const a = sealer.seal('+919900000001');
    expect(a).toMatch(/^v1\./);
    expect(sealer.seal('+919900000001')).not.toBe(a);
    expect(sealer.open(a)).toBe('+919900000001');
    const bytes = Buffer.from(a.slice(3), 'base64');
    bytes[40] = (bytes[40] ?? 0) ^ 1;
    const tampered = `v1.${bytes.toString('base64')}`;
    expect(() => sealer.open(tampered)).toThrow();
    expect(() => sealer.open('v2.abc')).toThrow(/Unsupported/);
    expect(() => createSealer('c2hvcnQ=')).toThrow(/32 bytes/);
  });

  // R1-52 (SVC-27): a 4-byte tag would be forgeable by trying 2^32 values, if it were accepted.
  it('refuses a truncated authentication tag, and opens what was sealed before the pin', () => {
    const raw = Buffer.from(key, 'base64');
    const iv = Buffer.alloc(12, 1);
    const short = createCipheriv('aes-256-gcm', raw, iv, { authTagLength: 4 });
    const body = Buffer.concat([short.update(''), short.final()]);
    expect(() =>
      createSealer(key).open(
        `v1.${Buffer.concat([iv, short.getAuthTag(), body]).toString('base64')}`,
      ),
    ).toThrow();
    const old = createCipheriv('aes-256-gcm', raw, iv);
    const sealed = Buffer.concat([old.update('a@b.in', 'utf8'), old.final()]);
    expect(
      createSealer(key).open(
        `v1.${Buffer.concat([iv, old.getAuthTag(), sealed]).toString('base64')}`,
      ),
    ).toBe('a@b.in');
  });

  it('hashes equal values equally under one key only', () => {
    expect(keyedHash(key, 'x')).toBe(keyedHash(key, 'x'));
    expect(keyedHash(key, 'x')).not.toBe(keyedHash(Buffer.alloc(32, 1).toString('base64'), 'x'));
  });
});
