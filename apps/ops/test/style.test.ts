// The style quiz as Ops run it (style-quiz.md ST1, §4): the pickers offer only active styles and
// rooms, the forms are read as core-api takes them, and every refusal has its words.
import { describe, expect, it } from 'vitest';
import { errorText, noticeText } from '../src/lib/messages';
import {
  deckReach,
  readCollectionTags,
  readNewStyleImage,
  readStyleImage,
  readStyleTerm,
  styleError,
  termLabel,
  termExists,
  termOptions,
  type StyleImage,
  type StyleTerm,
} from '../src/lib/style';

const term = (over: Partial<StyleTerm>): StyleTerm => ({
  kind: 'style',
  code: 'modern',
  label: 'Modern',
  status: 'active',
  position: 0,
  ...over,
});

const terms = [
  term({ code: 'scandinavian', label: 'Scandinavian', position: 2 }),
  term({ code: 'modern', label: 'Modern', position: 1 }),
  term({ code: 'boho', label: 'Boho', position: 3, status: 'archived' }),
  term({ kind: 'room', code: 'living', label: 'Living' }),
];
const MEDIA = 'med_01JZ0000000000000000000001';

describe('the tag pickers (ST1)', () => {
  it('offer the active terms of a kind in their order', () => {
    expect(termOptions(terms, 'style')).toEqual([
      { value: 'modern', label: 'Modern' },
      { value: 'scandinavian', label: 'Scandinavian' },
    ]);
    expect(termOptions(terms, 'room')).toEqual([{ value: 'living', label: 'Living' }]);
  });

  it('keep one already chosen but archived or gone, so saving does not drop it unseen', () => {
    expect(termOptions(terms, 'style', ['boho', 'retro', 'modern'])).toEqual([
      { value: 'modern', label: 'Modern' },
      { value: 'scandinavian', label: 'Scandinavian' },
      { value: 'boho', label: 'Boho (archived)', archived: true },
      { value: 'retro', label: 'retro (archived)', archived: true },
    ]);
    expect(termLabel(terms, 'room', 'living')).toBe('Living');
    expect(termLabel(terms, 'room', 'attic')).toBe('attic');
  });
});

describe('adding a style or room', () => {
  it('knows a code of that kind taken already, whatever its status', () => {
    expect(termExists(terms, 'style', 'boho')).toBe(true);
    expect(termExists(terms, 'style', ' modern ')).toBe(true);
    expect(termExists(terms, 'room', 'modern')).toBe(false);
    expect(termExists(terms, 'style', 'japandi')).toBe(false);
  });
});

describe('whether the quiz can open (§4)', () => {
  const deckTerms = [
    ...['modern', 'boho', 'retro', 'scandi', 'gone'].map((code) =>
      term({ code, label: code, status: code === 'gone' ? 'archived' : 'active' }),
    ),
    term({ kind: 'room', code: 'living', label: 'Living' }),
    term({ kind: 'room', code: 'attic', label: 'Attic', status: 'archived' }),
  ];
  let n = 0;
  const image = (over: Partial<StyleImage>): StyleImage => ({
    id: `sti_${String((n += 1)).padStart(26, '0')}`,
    mediaId: MEDIA,
    style: 'modern',
    room: 'living',
    alt: 'A room',
    url: 'https://media.example/a.jpg',
    status: 'active',
    updatedAt: '2026-10-22T06:00:00.000Z',
    ...over,
  });
  const of = (style: string, count: number, over: Partial<StyleImage> = {}) =>
    Array.from({ length: count }, () => image({ style, ...over }));

  it('counts at most three photos of a style, so twelve need four styles', () => {
    const three = [...of('modern', 6), ...of('boho', 3), ...of('retro', 3)];
    expect(deckReach(three, deckTerms)).toEqual({ photos: 9, styles: 3, open: false });
    expect(deckReach([...three, ...of('scandi', 3)], deckTerms)).toEqual({
      photos: 12,
      styles: 4,
      open: true,
    });
  });

  it('leaves out retired, unready and archived-tag photos, and caps the deck at 24', () => {
    const unusable = [
      ...of('scandi', 3, { status: 'retired' }),
      ...of('scandi', 3, { url: null }),
      ...of('gone', 3),
      ...of('scandi', 3, { room: 'attic' }),
    ];
    expect(deckReach([...of('modern', 3), ...unusable], deckTerms)).toEqual({
      photos: 3,
      styles: 1,
      open: false,
    });
    const many = Array.from({ length: 10 }, (_, i) => `s${i}`);
    const wide = [...many.map((code) => term({ code, label: code })), ...deckTerms];
    expect(
      deckReach(
        many.flatMap((code) => of(code, 3)),
        wide,
      ).photos,
    ).toBe(24);
  });
});

describe('reading the forms', () => {
  it('reads a style or room, defaulting its status and order', () => {
    expect(
      readStyleTerm({
        kind: 'style',
        code: 'japandi',
        label: ' Japandi ',
        status: '',
        position: '',
      }),
    ).toEqual({
      ok: true,
      body: { kind: 'style', code: 'japandi', label: 'Japandi', status: 'active', position: 0 },
    });
    expect(
      readStyleTerm({
        kind: 'room',
        code: 'study',
        label: 'Study',
        status: 'archived',
        position: '40',
      }),
    ).toMatchObject({ ok: true, body: { status: 'archived', position: 40 } });
    const bad: [Partial<Parameters<typeof readStyleTerm>[0]>, string][] = [
      [{ kind: 'colour' }, 'style_code'],
      [{ code: 'Japandi' }, 'style_code'],
      [{ label: 'J' }, 'style_label'],
      [{ label: 'x'.repeat(61) }, 'style_label'],
      [{ status: 'gone' }, 'form'],
      [{ position: '-1' }, 'position'],
    ];
    for (const [over, error] of bad) {
      const fields = { kind: 'style', code: 'japandi', label: 'Japandi', status: '', position: '' };
      expect(readStyleTerm({ ...fields, ...over }), error).toEqual({ ok: false, error });
    }
  });

  it('reads a photo’s tags and words, and a new one’s media id', () => {
    const tags = { style: 'modern', room: 'living', alt: '  A pale oak living room ' };
    expect(readStyleImage(tags)).toEqual({
      ok: true,
      body: { style: 'modern', room: 'living', alt: 'A pale oak living room' },
    });
    expect(readNewStyleImage({ ...tags, mediaId: ` ${MEDIA} ` })).toMatchObject({
      ok: true,
      body: { mediaId: MEDIA, alt: 'A pale oak living room' },
    });
    expect(readStyleImage({ ...tags, style: '' })).toEqual({ ok: false, error: 'style_tags' });
    expect(readStyleImage({ ...tags, alt: ' ' })).toEqual({ ok: false, error: 'style_alt' });
    expect(readStyleImage({ ...tags, alt: 'x'.repeat(121) })).toEqual({
      ok: false,
      error: 'style_alt',
    });
    expect(readNewStyleImage({ ...tags, mediaId: '' })).toEqual({
      ok: false,
      error: 'style_photo',
    });
    expect(readNewStyleImage({ ...tags, alt: '', mediaId: MEDIA })).toEqual({
      ok: false,
      error: 'style_alt',
    });
  });

  it('reads a collection’s tags: once each, at most three of each', () => {
    expect(readCollectionTags(['modern', 'modern', ' boho'], [])).toEqual({
      ok: true,
      body: { styles: ['modern', 'boho'], rooms: [] },
    });
    expect(readCollectionTags(['a1', 'b1', 'c1', 'd1'], []).ok).toBe(false);
    expect(readCollectionTags([], ['Living']).ok).toBe(false);
  });
});

describe('the words', () => {
  it('explain every refusal and notice', () => {
    expect(styleError('FORBIDDEN')).toBe('catalogue_forbidden');
    expect(styleError('STYLE_TAG_UNKNOWN')).toBe('STYLE_TAG_UNKNOWN');
    for (const code of [
      'style_code',
      'style_label',
      'style_code_taken',
      'style_tags',
      'style_alt',
      'style_photo',
      'collection_styles',
      'STYLE_TAG_UNKNOWN',
      'STYLE_IMAGE_TAKEN',
      'MEDIA_UNKNOWN',
    ]) {
      expect(errorText(code), code).not.toBe(errorText('SOMETHING_NEW'));
    }
    for (const code of ['style_image_added', 'style_image_saved', 'style_term_saved']) {
      expect(noticeText(code), code).toBeTruthy();
    }
  });
});
