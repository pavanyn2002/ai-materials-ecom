// A suggested proposal in Seller Hub (docs/design/listing-extraction.md §4): the suggestion into
// the review form's rows and words, the reviewed form into core-api's body with the fields kept as
// drafted (E4), the categories a product can live in, and the brochure's upload kind.
import { describe, expect, it, vi } from 'vitest';
import {
  draftedValue,
  formValue,
  leafChoices,
  NO_DRAFT,
  reviewBody,
  reviewRows,
  viaText,
  type Suggestion,
} from '../src/lib/extraction';
import {
  maxBytesOf,
  photoProblem,
  purposeOf,
  typesOf,
  uploadPath,
  uploadPhoto,
} from '../src/lib/photo-upload';

const CATEGORY = 'cat_0123456789ABCDEFGHJKMNPQRS';
const CALL = 'aic_0123456789ABCDEFGHJKMNPQRS';
const PHOTO = 'med_0123456789ABCDEFGHJKMNPQRS';

const SCHEMA: Suggestion['schema'] = [
  {
    key: 'water_resistant',
    label: 'Water resistant',
    type: 'boolean',
    level: 'product',
    required: true,
    facet: false,
  },
  {
    key: 'finish',
    label: 'Finish',
    type: 'enum',
    options: ['matt', 'glossy'],
    level: 'variant',
    required: true,
    facet: true,
  },
  {
    key: 'room',
    label: 'Room',
    type: 'multi_enum',
    options: ['living', 'bathroom'],
    level: 'product',
    required: false,
    facet: true,
  },
  {
    key: 'thickness',
    label: 'Thickness',
    type: 'number',
    unit: 'mm',
    level: 'variant',
    required: false,
    facet: false,
  },
  { key: 'size', label: 'Size', type: 'text', level: 'variant', required: true, facet: true },
];

const SUGGESTION: Suggestion = {
  categoryId: CATEGORY,
  title: 'Glossy floor tile',
  brand: 'Kajaria',
  model: 'K-600',
  attributes: [
    {
      key: 'water_resistant',
      label: 'Water resistant',
      level: 'product',
      value: true,
      raw: 'Yes',
      via: 'as_is',
      term: null,
    },
    {
      key: 'finish',
      label: 'Finish',
      level: 'variant',
      value: 'glossy',
      raw: 'GL',
      via: 'jargon',
      term: 'GL',
    },
    {
      key: 'room',
      label: 'Room',
      level: 'product',
      value: ['living', 'bathroom'],
      raw: 'Hall, toilet',
      via: 'jargon',
      term: null,
    },
    {
      key: 'thickness',
      label: 'Thickness',
      level: 'variant',
      value: 9,
      raw: '0.9 cm',
      via: 'unit',
      term: null,
    },
  ],
  refused: [
    {
      key: 'warranty_years',
      label: null,
      raw: '10 years',
      reason: 'unknown_attribute',
      message: 'Left out.',
    },
  ],
  missing: [{ key: 'size', label: 'Size' }],
  schema: SCHEMA,
  photoIssues: [],
};

describe('the review rows', () => {
  it('lists every attribute of the category, prefilled where the AI suggested one', () => {
    const rows = reviewRows(SUGGESTION);
    expect(rows.map((r) => [r.key, r.value, r.drafted?.via ?? null])).toEqual([
      ['water_resistant', 'yes', 'as_is'],
      ['finish', 'glossy', 'jargon'],
      ['room', ['living', 'bathroom'], 'jargon'],
      ['thickness', '9', 'unit'],
      ['size', '', null],
    ]);
    expect(rows[3]).toMatchObject({ unit: 'mm', required: false, options: [] });
    expect(rows[1]!.options).toEqual(['matt', 'glossy']);
  });

  it('holds values in the form’s terms', () => {
    expect(formValue(false)).toBe('no');
    expect(formValue(12.5)).toBe('12.5');
    expect(formValue(['a'])).toEqual(['a']);
  });

  it('says how each value was read', () => {
    expect(viaText({ via: 'jargon', term: 'GL', raw: 'GL finish' })).toBe(
      'From “GL finish” in your material: “GL” is our standard value.',
    );
    expect(viaText({ via: 'unit', term: null, raw: '0.9 cm' })).toContain('converted');
    expect(viaText({ via: 'as_is', term: null, raw: '' })).toBe('From your material.');
  });

  it('says why there is no suggestion, and that the seller can go on without one', () => {
    for (const words of Object.values(NO_DRAFT)) expect(words).toMatch(/yourself|again/);
  });
});

describe('the reviewed form into the proposal (E3, E4)', () => {
  const drafted = Object.fromEntries([
    ...reviewRows(SUGGESTION).flatMap((r) => (r.drafted ? [[r.key, draftedValue(r.value)]] : [])),
    ['title', draftedValue('Glossy floor tile')],
    ['brand', draftedValue('Kajaria')],
    ['model', draftedValue('K-600')],
  ]);
  const form = (over: Partial<Parameters<typeof reviewBody>[0]> = {}) =>
    reviewBody({
      fields: {
        title: 'Glossy floor tile',
        brand: 'Kajaria',
        model: 'K-600 GL',
        categoryId: CATEGORY,
        hsn: '',
        gtin: '',
        note: '',
      },
      attributes: {
        water_resistant: ['yes'],
        finish: ['matt'],
        room: ['bathroom', 'living'],
        thickness: [' 9 '],
        size: ['600x600'],
      },
      drafted,
      schema: SCHEMA,
      photoIds: [PHOTO],
      callId: CALL,
      ...over,
    });

  it('types each value by the schema and keeps the fields the seller left as drafted', () => {
    const read = form();
    expect(read).toEqual({
      body: {
        title: 'Glossy floor tile',
        brand: 'Kajaria',
        model: 'K-600 GL',
        categoryId: CATEGORY,
        photoIds: [PHOTO],
        attributes: {
          water_resistant: true,
          finish: 'matt',
          room: ['bathroom', 'living'],
          thickness: 9,
          size: '600x600',
        },
        // The finish and the model were changed; the size was the seller's own.
        ai: { callId: CALL, fields: ['water_resistant', 'room', 'thickness', 'title', 'brand'] },
      },
    });
  });

  it('leaves blank details out and refuses what is not a number or yes or no', () => {
    const blank = form({ attributes: { finish: [''], size: [] } });
    expect('body' in blank && blank.body.attributes).toEqual({});
    expect(form({ attributes: { thickness: ['nine'] } })).toEqual({ error: 'attributes' });
    expect(form({ attributes: { thickness: ['-2'] } })).toEqual({ error: 'attributes' });
    expect(form({ attributes: { water_resistant: ['maybe'] } })).toEqual({ error: 'attributes' });
  });

  it('needs the category, a call id and the proposal’s own fields', () => {
    expect(form({ callId: 'aic_bad' })).toEqual({ error: 'form' });
    expect(
      form({
        fields: { brand: 'Kajaria', model: 'K-600', title: '', hsn: '', gtin: '', note: '' },
      }),
    ).toEqual({ error: 'form' });
    expect(
      form({
        fields: {
          brand: '',
          model: 'K-600',
          title: '',
          categoryId: CATEGORY,
          hsn: '',
          gtin: '',
          note: '',
        },
      }),
    ).toEqual({ error: 'brand' });
  });
});

describe('the categories a product lives in', () => {
  it('lists the leaves with their path, in path order', () => {
    expect(
      leafChoices([
        { id: 'cat_b', parentId: null, name: 'Tiles' },
        { id: 'cat_c', parentId: 'cat_b', name: 'Wall tiles' },
        { id: 'cat_a', parentId: 'cat_b', name: 'Floor tiles' },
        { id: 'cat_d', parentId: null, name: 'Adhesives' },
      ]),
    ).toEqual([
      { id: 'cat_d', name: 'Adhesives' },
      { id: 'cat_a', name: 'Tiles › Floor tiles' },
      { id: 'cat_c', name: 'Tiles › Wall tiles' },
    ]);
  });
});

describe('the brochure upload (listing-extraction.md §2)', () => {
  const pdf = (bytes: number) => new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });

  it('takes a PDF of up to 10 MB as a product brochure', async () => {
    expect(purposeOf('brochure')).toBe('product_brochure');
    expect(uploadPath('brochure')).toBe('/api/uploads?kind=brochure');
    expect(typesOf('product_brochure')).toEqual(['application/pdf']);
    expect(maxBytesOf('product_brochure')).toBe(10 * 1024 * 1024);
    expect(photoProblem(pdf(1024), 'brochure')).toBeUndefined();
    expect(photoProblem(pdf(10 * 1024 * 1024 + 1), 'brochure')).toBe('brochure_type');
    expect(photoProblem(new Blob([new Uint8Array(4)], { type: 'image/png' }), 'brochure')).toBe(
      'brochure_type',
    );
    // A PDF is not a photo.
    expect(photoProblem(pdf(1024))).toBe('photo_type');
    const send = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({ id: PHOTO }, { status: 201 }),
    );
    expect(await uploadPhoto(pdf(1024), send as never, 'brochure')).toBe(PHOTO);
    expect(send.mock.calls[0]?.[0]).toBe('/api/uploads?kind=brochure');
  });
});
