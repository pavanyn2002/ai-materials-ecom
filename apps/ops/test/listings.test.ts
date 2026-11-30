// The listing checks and sellers' words in Ops (docs/design/listing-extraction.md §4): a flag's
// finding in words and where to act on it, a dismissal's note, the dictionary's form, and a
// proposal's details with what the seller kept from the AI marked.
import { describe, expect, it } from 'vitest';
import {
  FLAG_CHECK,
  findingText,
  flagHref,
  isFlagCheck,
  isFlagStatus,
  jargonByAttribute,
  proposalDetails,
  readDismissal,
  readJargon,
  type JargonEntry,
} from '../src/lib/listings';
import { errorText, noticeText } from '../src/lib/messages';

const ULID = '0123456789ABCDEFGHJKMNPQRS';

describe('a flag in words', () => {
  it('says how far a price is from the median, per unit', () => {
    const text = findingText({
      check: 'price_far_above',
      detail: {
        label: 'Glossy tile (CHK-1)',
        pricePaise: '370000',
        medianPaise: '110000',
        sellers: 3,
        ratio: 3,
        unit: 'BOX',
      },
    });
    expect(text).toMatch(
      /^₹3,700(\.00)? per box is 3\.3× the median ₹1,100(\.00)? of 3 other sellers’ similar offers\.$/,
    );
    expect(
      findingText({
        check: 'price_far_below',
        detail: { label: 'x', pricePaise: '30000', medianPaise: '110000', sellers: 4 },
      }),
    ).toContain('0.2×');
    expect(findingText({ check: 'price_far_above', detail: { label: 'x' } })).toBe(
      'Price far above similar offers',
    );
  });

  it('gives a photo’s size and sharpness', () => {
    expect(
      findingText({
        check: 'photo_blurry',
        detail: { label: 'x', width: 1600, height: 1200, sharpness: 6.4 },
      }),
    ).toBe('Photo blurred: 1600 × 1200 px, sharpness 6');
    expect(findingText({ check: 'photo_odd_shape', detail: { label: 'x' } })).toBe(
      'Photo very long and thin',
    );
  });

  it('links an offer’s flag to its product and a proposal’s to the proposal', () => {
    expect(
      flagHref({ subjectKind: 'offer', subjectId: `cpi_${ULID}`, productId: `prd_${ULID}` }),
    ).toBe(`/catalogue/products/prd_${ULID}`);
    expect(flagHref({ subjectKind: 'offer', subjectId: `cpi_${ULID}`, productId: null })).toBe(
      '/catalogue/products',
    );
    expect(flagHref({ subjectKind: 'proposal', subjectId: `cpr_${ULID}`, productId: null })).toBe(
      `/catalogue/proposals/cpr_${ULID}`,
    );
  });

  it('knows the checks and states', () => {
    expect(Object.keys(FLAG_CHECK)).toHaveLength(5);
    expect(isFlagCheck('photo_blurry')).toBe(true);
    expect(isFlagCheck('toString')).toBe(false);
    expect(isFlagStatus('dismissed')).toBe(true);
    expect(isFlagStatus('closed')).toBe(false);
  });

  it('reads a dismissal’s note, and has words for its outcomes', () => {
    expect(readDismissal('  Imported stock.\r\n')).toEqual({ ok: true, note: 'Imported stock.' });
    expect(readDismissal('ok')).toEqual({ ok: false, error: 'flag_note' });
    expect(readDismissal('x'.repeat(501))).toEqual({ ok: false, error: 'flag_note' });
    expect(noticeText('listing_flag_dismissed')).toMatch(/stays dismissed/);
    expect(errorText('flag_state')).toMatch(/reloaded/);
  });
});

describe('sellers’ words', () => {
  it('reads the form into core-api’s body', () => {
    expect(
      readJargon({ categoryId: '', attributeKey: 'finish', term: ' GL ', value: ' glossy ' }),
    ).toEqual({
      ok: true,
      body: { categoryId: null, attributeKey: 'finish', term: 'GL', value: 'glossy' },
    });
    expect(
      readJargon({
        categoryId: `cat_${ULID}`,
        attributeKey: 'size',
        term: '2x2',
        value: '600x600',
      }),
    ).toMatchObject({ ok: true, body: { categoryId: `cat_${ULID}` } });
    expect(
      readJargon({ categoryId: 'cat_x', attributeKey: 'size', term: 'a', value: 'b' }),
    ).toEqual({
      ok: false,
      error: 'form',
    });
    expect(readJargon({ categoryId: '', attributeKey: 'Size', term: 'a', value: 'b' })).toEqual({
      ok: false,
      error: 'jargon_key',
    });
    expect(readJargon({ categoryId: '', attributeKey: 'size', term: '--', value: 'b' })).toEqual({
      ok: false,
      error: 'jargon_term',
    });
    expect(readJargon({ categoryId: '', attributeKey: 'size', term: 'a', value: '' })).toEqual({
      ok: false,
      error: 'jargon_value',
    });
    expect(errorText('JARGON_EXISTS')).toMatch(/already/);
  });

  it('groups the dictionary by detail, words in order', () => {
    const entry = (attributeKey: string, term: string): JargonEntry => ({
      id: `ljg_${ULID}`,
      categoryId: null,
      attributeKey,
      term,
      value: 'v',
      updatedBy: 'system',
      updatedAt: '2026-10-24T00:00:00Z',
    });
    expect(
      jargonByAttribute([entry('size', '2x2'), entry('finish', 'MT'), entry('finish', 'GL')]).map(
        ([key, list]) => [key, list.map((e) => e.term)],
      ),
    ).toEqual([
      ['finish', ['GL', 'MT']],
      ['size', ['2x2']],
    ]);
  });
});

describe('a proposal’s details', () => {
  it('shows each value in words, marking those the seller kept from the AI', () => {
    expect(
      proposalDetails(
        {
          attributes: {
            water_resistant: true,
            finish: 'glossy',
            room: ['living', 'bathroom'],
            thickness: 9,
          },
          ai: {
            model: 'claude-opus-5-5',
            promptVersion: '2026-10-24.1',
            fields: ['finish', 'thickness'],
          },
        },
        new Map([['finish', 'Finish']]),
      ),
    ).toEqual([
      { key: 'water_resistant', label: 'water resistant', value: 'Yes', ai: false },
      { key: 'finish', label: 'Finish', value: 'glossy', ai: true },
      { key: 'room', label: 'room', value: 'living, bathroom', ai: false },
      { key: 'thickness', label: 'thickness', value: '9', ai: true },
    ]);
    expect(proposalDetails({ attributes: { a: false }, ai: null })[0]).toMatchObject({
      value: 'No',
      ai: false,
    });
  });
});
