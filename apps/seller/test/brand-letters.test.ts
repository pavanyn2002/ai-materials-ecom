// Brand letters in Seller Hub (docs/design/buyer-extras.md DL8–DL10; FG-13): the upload form
// read into the API's body, each refusal in words, the statuses' words and the letter's upload.
import { describe, expect, it } from 'vitest';
import {
  inForce,
  isLive,
  LETTER_STATUS,
  letterErrorCode,
  letterFrom,
} from '../src/lib/brand-letters';
import { ERRORS, GENERIC_ERROR, NOTICES, errorText } from '../src/lib/messages';
import { maxBytesOf, photoProblem, purposeOf, typesOf } from '../src/lib/photo-upload';

const FILE = 'med_01M4T0000000000000000000AA';
const form = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
};
const OK = {
  brand: '  Acme   Tiles ',
  role: 'dealer',
  states: 'KA, tn',
  fileId: FILE,
  issuedOn: '2026-01-01',
  validUntil: '2027-12-31',
};

describe('the upload form', () => {
  it('reads the brand, role, states, file and days', () => {
    expect(letterFrom(form(OK))).toEqual({
      ok: true,
      body: {
        brand: 'Acme Tiles',
        role: 'dealer',
        stateCodes: ['29', '33'],
        fileId: FILE,
        issuedOn: '2026-01-01',
        validUntil: '2027-12-31',
      },
    });
  });

  it('refuses each fault before asking core-api', () => {
    expect(letterFrom(form({ ...OK, brand: 'x' }))).toEqual({ ok: false, error: 'letter_brand' });
    expect(letterFrom(form({ ...OK, role: 'stockist' }))).toEqual({ ok: false, error: 'form' });
    expect(letterFrom(form({ ...OK, states: 'XX' }))).toEqual({
      ok: false,
      error: 'states_invalid',
    });
    expect(letterFrom(form({ ...OK, fileId: '' }))).toEqual({ ok: false, error: 'letter_file' });
    expect(letterFrom(form({ ...OK, validUntil: '2025-12-31' }))).toEqual({
      ok: false,
      error: 'letter_until_before_issue',
    });
  });
});

describe('a refusal in words', () => {
  it('names a LETTER_INVALID by its problem, and every code has words', () => {
    const invalid = (problem: string) => ({
      error: { code: 'LETTER_INVALID', message: 'x', details: { problem } },
    });
    for (const problem of [
      'brand',
      'states',
      'issued_after_today',
      'expired',
      'too_long',
      'until_before_issue',
    ]) {
      const code = letterErrorCode(invalid(problem));
      expect(code).toBe(`letter_${problem}`);
      expect(ERRORS[code]).toBeDefined();
    }
    for (const code of [
      'BRAND_ON_PLATFORM',
      'LETTER_EXISTS',
      'LETTER_LIMIT',
      'LETTER_OWNER_INVALID',
      'FILE_NOT_FOUND',
      'letter_type',
      'letter_file',
    ]) {
      expect(errorText(code)).not.toBe(GENERIC_ERROR);
    }
    expect(letterErrorCode({ error: { code: 'LETTER_EXISTS' } })).toBe('LETTER_EXISTS');
    expect(letterErrorCode(undefined)).toBe('failed');
    expect(NOTICES.letter_uploaded).toMatch(/Ops check/);
    expect(NOTICES.letter_withdrawn).toBeDefined();
  });
});

describe('a letter’s standing', () => {
  it('has words for every status; only a live one is withdrawn', () => {
    expect(Object.keys(LETTER_STATUS).sort()).toEqual(
      ['pending', 'rejected', 'revoked', 'verified', 'withdrawn'].sort(),
    );
    expect(isLive('pending')).toBe(true);
    expect(isLive('verified')).toBe(true);
    expect(isLive('rejected')).toBe(false);
    expect(isLive('withdrawn')).toBe(false);
  });

  it('is in force while verified, through its last day', () => {
    expect(inForce({ status: 'verified', validUntil: '2026-11-27' }, '2026-11-27')).toBe(true);
    expect(inForce({ status: 'verified', validUntil: '2026-11-26' }, '2026-11-27')).toBe(false);
    expect(inForce({ status: 'pending', validUntil: '2027-01-01' }, '2026-11-27')).toBe(false);
  });
});

describe('the letter’s upload', () => {
  it('goes to Media as a brand letter: a PDF or a photo of up to 10 MB', () => {
    expect(purposeOf('letter')).toBe('brand_letter');
    expect(typesOf('brand_letter')).toEqual([
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
    expect(maxBytesOf('brand_letter')).toBe(10 * 1024 * 1024);
    expect(photoProblem(new Blob(['x'], { type: 'application/pdf' }), 'letter')).toBeUndefined();
    expect(photoProblem(new Blob(['x'], { type: 'text/plain' }), 'letter')).toBe('letter_type');
  });
});
