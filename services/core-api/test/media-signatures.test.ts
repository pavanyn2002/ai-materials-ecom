// File signatures (R1-52): each type a purpose allows is checked by its first bytes at `complete`.
import { describe, expect, it } from 'vitest';
import { hasSignature, PURPOSES, SIGNED_TYPES, type Purpose } from '../src/modules/media';

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(
    parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)),
  );

describe('file signatures', () => {
  it('knows every type an uploadable purpose allows', () => {
    const allowed = (Object.keys(PURPOSES) as Purpose[])
      .filter((p) => PURPOSES[p].uploadable)
      .flatMap((p) => PURPOSES[p].types);
    for (const type of allowed) expect(SIGNED_TYPES, type).toContain(type);
  });

  it('accepts real files’ first bytes and refuses others', () => {
    expect(hasSignature('image/jpeg', bytes([0xff, 0xd8, 0xff, 0xe1]))).toBe(true);
    expect(hasSignature('image/png', bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    expect(hasSignature('image/webp', bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 '))).toBe(true);
    expect(hasSignature('image/heic', bytes([0, 0, 0, 24], 'ftypheic'))).toBe(true);
    expect(hasSignature('image/heic', bytes([0, 0, 0, 24], 'ftypmif1'))).toBe(true);
    expect(hasSignature('application/pdf', bytes('%PDF-1.7'))).toBe(true);

    expect(hasSignature('image/jpeg', bytes('<html>'))).toBe(false);
    expect(hasSignature('image/png', bytes([0xff, 0xd8, 0xff]))).toBe(false);
    expect(hasSignature('image/webp', bytes('RIFF', [1, 2, 3, 4], 'WAVEfmt '))).toBe(false);
    expect(hasSignature('image/heic', bytes([0, 0, 0, 24], 'ftypisom'))).toBe(false);
    expect(hasSignature('application/pdf', bytes('%!PS'))).toBe(false);
    expect(hasSignature('application/pdf', new Uint8Array())).toBe(false);
    expect(hasSignature('text/html', bytes('<html>'))).toBe(false);
  });
});
