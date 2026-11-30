// The listings module's rules (docs/design/listing-extraction.md §8): a suggested value held to the
// category's schema with the seller's jargon (E2), the price check (L2: 3× the median flagged,
// below the sample not) and the photo checks. Pure.
import { describe, expect, it } from 'vitest';
import { JARGON_SEED, LISTING_EXTRACT_PROMPT, listingRules } from '../src/modules/listings';
import {
  productAttributesFrom,
  proposalAttributeProblems,
  valueProblem,
  type AttributeDef,
} from '../src/modules/catalogue';

const {
  comparableKeys,
  comparableMatch,
  jargonFor,
  jargonShown,
  mapAttribute,
  mapSuggestion,
  medianPaise,
  normaliseTerm,
  photoFindings,
  priceFinding,
  sameOn,
} = listingRules;

const def = (d: Partial<AttributeDef> & Pick<AttributeDef, 'key' | 'type'>): AttributeDef => ({
  label: d.key.replace(/_/g, ' '),
  level: 'variant',
  required: false,
  facet: false,
  ...d,
});

const FINISH = def({
  key: 'finish',
  type: 'enum',
  options: ['matt', 'glossy', 'high_gloss'],
  required: true,
  facet: true,
});
const ROOM = def({ key: 'room', type: 'multi_enum', options: ['living', 'bedroom', 'bathroom'] });
const THICKNESS = def({ key: 'thickness', type: 'number', unit: 'mm' });
const COVERAGE = def({ key: 'coverage_per_box', type: 'number', unit: 'sqft' });
const SIZE = def({ key: 'size', type: 'text', required: true, facet: true });
const WATER = def({ key: 'water_resistant', type: 'boolean', level: 'product' });
const SCHEMA = [FINISH, ROOM, THICKNESS, COVERAGE, SIZE, WATER];

const entry = (
  attributeKey: string,
  term: string,
  value: string,
  categoryId: string | null = null,
) => ({
  categoryId,
  attributeKey,
  term,
  termKey: normaliseTerm(term),
  value,
});
const GLOBAL = jargonFor(JARGON_SEED, ['cat_tiles']);

describe('normalising and the dictionary', () => {
  it('matches terms whatever their case, spaces and punctuation', () => {
    expect(normaliseTerm(' High-Gloss ')).toBe('highgloss');
    expect(normaliseTerm("2' x 2'")).toBe('2x2');
    expect(normaliseTerm('Mátt')).toBe('matt');
  });

  it("prefers the category's own entries, nearest first, to the global ones", () => {
    const lookup = jargonFor(
      [
        entry('finish', 'GL', 'glossy'),
        entry('finish', 'GL', 'high_gloss', 'cat_parent'),
        entry('finish', 'GL', 'matt', 'cat_other'),
      ],
      ['cat_leaf', 'cat_parent'],
    );
    expect(lookup('finish', 'gl')).toBe('high_gloss');
    expect(lookup('finish', 'nothing')).toBeUndefined();
    expect(lookup('finish', '  ')).toBeUndefined();
  });

  it('shows the prompt only the entries for its attributes, at most the limit', () => {
    const shown = jargonShown(JARGON_SEED, ['cat_tiles'], ['finish'], 3);
    expect(shown).toHaveLength(3);
    expect(shown.every((j) => j.attributeKey === 'finish')).toBe(true);
  });

  it('seeds entries whose values are options of the seeded categories', () => {
    expect(JARGON_SEED.length).toBeGreaterThan(30);
    expect(new Set(JARGON_SEED.map((j) => j.id)).size).toBe(JARGON_SEED.length);
    expect(JARGON_SEED.every((j) => /^ljg_[0-9A-HJKMNP-TV-Z]{26}$/.test(j.id))).toBe(true);
    expect(new Set(JARGON_SEED.map((j) => `${j.attributeKey}:${j.termKey}`)).size).toBe(
      JARGON_SEED.length,
    );
  });
});

describe('mapping a value onto the schema (E2)', () => {
  it('takes an option by its form, or a seller’s word through the dictionary', () => {
    expect(mapAttribute(FINISH, ['GLOSSY'], 'Glossy', GLOBAL)).toEqual({
      ok: true,
      value: 'glossy',
      via: 'option',
    });
    expect(mapAttribute(FINISH, ['GL'], 'GL finish', GLOBAL)).toEqual({
      ok: true,
      value: 'glossy',
      via: 'jargon',
      term: 'GL',
    });
    expect(mapAttribute(FINISH, [], 'High Gloss', GLOBAL)).toMatchObject({ value: 'high_gloss' });
  });

  it('refuses a value outside the options', () => {
    expect(mapAttribute(FINISH, ['velvet'], 'Velvet touch', GLOBAL)).toMatchObject({
      ok: false,
      reason: 'not_an_option',
    });
  });

  it('takes several options, and refuses the lot when one fits nowhere', () => {
    expect(mapAttribute(ROOM, [], 'Living, toilet and bedroom', GLOBAL)).toEqual({
      ok: true,
      value: ['living', 'bathroom', 'bedroom'],
      via: 'jargon',
    });
    expect(mapAttribute(ROOM, ['living', 'garage'], '', GLOBAL)).toMatchObject({ ok: false });
  });

  it('reads numbers with their unit and converts them into the attribute’s', () => {
    expect(mapAttribute(THICKNESS, ['9 mm'], '', GLOBAL)).toEqual({
      ok: true,
      value: 9,
      via: 'as_is',
    });
    expect(mapAttribute(THICKNESS, ['0.8cm'], '', GLOBAL)).toEqual({
      ok: true,
      value: 8,
      via: 'unit',
    });
    expect(mapAttribute(THICKNESS, ['12'], '', GLOBAL)).toEqual({
      ok: true,
      value: 12,
      via: 'as_is',
    });
    expect(mapAttribute(COVERAGE, ['1,200 sq ft'], '', GLOBAL)).toMatchObject({ value: 1200 });
    expect(mapAttribute(COVERAGE, ['2 sqm'], '', GLOBAL)).toMatchObject({
      value: 21.528,
      via: 'unit',
    });
    expect(mapAttribute(THICKNESS, ['2 kg'], '', GLOBAL)).toMatchObject({
      ok: false,
      reason: 'unit_mismatch',
    });
    expect(mapAttribute(THICKNESS, ['thick'], 'very thick', GLOBAL)).toMatchObject({
      ok: false,
      reason: 'not_a_number',
    });
    expect(mapAttribute(THICKNESS, ['-3'], '', GLOBAL)).toMatchObject({ ok: false });
  });

  it('reads yes and no, also through the dictionary', () => {
    expect(mapAttribute(WATER, ['Yes'], '', GLOBAL)).toMatchObject({ value: true });
    expect(mapAttribute(WATER, ['no'], '', GLOBAL)).toMatchObject({ value: false });
    expect(mapAttribute(WATER, [], 'Waterproof', GLOBAL)).toMatchObject({
      value: true,
      via: 'jargon',
    });
    expect(mapAttribute(WATER, ['maybe'], '', GLOBAL)).toMatchObject({ reason: 'not_yes_no' });
  });

  it('keeps texts, translating the seller’s size, and refuses contact details and long ones', () => {
    expect(mapAttribute(SIZE, ['2x2'], "2' x 2'", GLOBAL)).toEqual({
      ok: true,
      value: '600x600',
      via: 'jargon',
      term: '2x2',
    });
    expect(mapAttribute(SIZE, ['600 x 1200 mm'], '', GLOBAL)).toEqual({
      ok: true,
      value: '600 x 1200 mm',
      via: 'as_is',
    });
    expect(mapAttribute(SIZE, ['Call 98450 12345'], '', GLOBAL)).toMatchObject({
      reason: 'personal_data',
    });
    expect(mapAttribute(SIZE, ['x'.repeat(201)], '', GLOBAL)).toMatchObject({ reason: 'too_long' });
  });

  it('never yields a value the catalogue would refuse', () => {
    for (const d of SCHEMA) {
      for (const words of [['GL'], ['9 mm'], ['yes'], ['living'], ['600x600'], ['?'], ['']]) {
        const mapped = mapAttribute(d, words, words[0] ?? '', GLOBAL);
        if (mapped.ok) expect(valueProblem(d, mapped.value)).toBeNull();
      }
    }
  });

  it('maps a whole answer: values, refusals with reasons, and what is missing', () => {
    const suggestion = mapSuggestion(
      {
        title: 'Glossy floor tile 600x600',
        brand: 'Kajaria',
        model: 'call 98450 12345',
        attributes: [
          { key: 'finish', values: ['GL'], raw: 'GL' },
          { key: 'finish', values: ['matt'], raw: 'matt' },
          { key: 'thickness', values: ['0.9 cm'], raw: '9 mm thick' },
          { key: 'warranty_years', values: ['10'], raw: '10 years warranty' },
          { key: 'room', values: ['garage'], raw: 'Garage' },
        ],
      },
      SCHEMA,
      GLOBAL,
      'cat_tiles',
    );
    expect(suggestion).toMatchObject({
      categoryId: 'cat_tiles',
      title: 'Glossy floor tile 600x600',
      brand: 'Kajaria',
      model: null,
    });
    expect(suggestion.attributes.map((a) => [a.key, a.value, a.via])).toEqual([
      ['finish', 'glossy', 'jargon'],
      ['thickness', 9, 'unit'],
    ]);
    expect(suggestion.refused.map((r) => [r.key, r.reason])).toEqual([
      ['model', 'personal_data'],
      ['finish', 'repeated'],
      ['warranty_years', 'unknown_attribute'],
      ['room', 'not_an_option'],
    ]);
    // A key the category lacks is said in words, never as the raw key.
    expect(suggestion.refused[2]).toMatchObject({
      label: 'Warranty years',
      message: 'This category has no “warranty years”; it is left out.',
    });
    expect(suggestion.missing).toEqual([{ key: 'size', label: 'size' }]);
    // Contact details are refused without being shown back.
    expect(suggestion.refused[0]!.raw).toBe('');
    expect(JSON.stringify(suggestion)).not.toContain('98450');
  });

  // TD-20 (grounded-assistance.md §3.3): an unsupported attribute is left blank.
  it('leaves a value blank when the AI gives no evidence for it, unless the rule is switched off', () => {
    const draft = {
      title: null,
      brand: null,
      model: null,
      attributes: [
        { key: 'finish', values: ['glossy'], raw: '  ' },
        { key: 'thickness', values: ['9 mm'], raw: '9 mm thick' },
        { key: 'size', values: ['ask on 98450 12345'], raw: '' },
      ],
    };
    const kept = mapSuggestion(draft, SCHEMA, GLOBAL, 'cat_tiles');
    expect(kept.attributes.map((a) => a.key)).toEqual(['thickness']);
    expect(kept.refused.map((r) => [r.key, r.reason, r.raw])).toEqual([
      ['finish', 'no_evidence', 'glossy'],
      ['size', 'no_evidence', ''],
    ]);
    // What was left blank is still asked of the seller.
    expect(kept.missing.map((m) => m.key)).toContain('size');
    const loose = mapSuggestion(draft, SCHEMA, GLOBAL, 'cat_tiles', { requireEvidence: false });
    expect(loose.attributes.map((a) => a.key)).toContain('finish');
    expect(loose.refused.some((r) => r.reason === 'no_evidence')).toBe(false);
  });
});

describe('a proposal’s attributes (E3)', () => {
  it('refuses unknown keys and values outside the schema, and allows gaps', () => {
    expect(proposalAttributeProblems(SCHEMA, { finish: 'glossy', thickness: 9 })).toEqual([]);
    expect(
      proposalAttributeProblems(SCHEMA, {
        finish: 'velvet',
        warranty_years: 10,
        thickness: -1,
        size: 'x'.repeat(201),
      }).map((p) => [p.field, p.code]),
    ).toEqual([
      ['attributes.finish', 'attribute_invalid'],
      ['attributes.warranty_years', 'attribute_unknown'],
      ['attributes.thickness', 'attribute_invalid'],
      ['attributes.size', 'attribute_invalid'],
    ]);
  });

  it('refuses contact details and identity numbers in any text value', () => {
    expect(
      proposalAttributeProblems(SCHEMA, { size: 'Call 98450 12345', room: ['living'] }).map((p) => [
        p.field,
        p.code,
      ]),
    ).toEqual([['attributes.size', 'attribute_invalid']]);
    expect(proposalAttributeProblems(SCHEMA, { size: 'ravi.k@example.in' })).toHaveLength(1);
    expect(proposalAttributeProblems(SCHEMA, { size: '2440x1220 mm' })).toEqual([]);
  });

  it('starts a draft product with the product-level values that fit (Q9)', () => {
    expect(productAttributesFrom(SCHEMA, { water_resistant: true, finish: 'glossy' })).toEqual({
      water_resistant: true,
    });
    expect(productAttributesFrom(SCHEMA, { water_resistant: 'perhaps' })).toEqual({});
  });
});

describe('the price check (L2)', () => {
  const T = { ratio: 3, minSellers: 3 };
  const KEYS = comparableKeys(SCHEMA);
  const tile = { finish: 'glossy', size: '600x600' };
  const offer = (
    sellerOrgId: string,
    rupees: number,
    attributes: Record<string, string> = tile,
  ) => ({
    sellerOrgId,
    pricePaise: BigInt(rupees * 100),
    attributes,
  });
  const others = [offer('org_b', 1000), offer('org_c', 1100), offer('org_d', 1200)];

  it('compares on the attributes that are both required and facets', () => {
    expect(KEYS).toEqual(['finish', 'size']);
    expect(sameOn(KEYS, tile, { finish: 'Glossy', size: '600 x 600', colour: 'red' })).toBe(true);
    expect(sameOn(KEYS, tile, { finish: 'matt', size: '600x600' })).toBe(false);
  });

  it('gives the database the scalar axes’ values in the normalised form', () => {
    expect(
      comparableMatch(['finish', 'size', 'room'], {
        finish: 'Glossy',
        size: '600 x 600',
        room: ['living'],
      }),
    ).toEqual({
      finish: 'glossy',
      size: '600x600',
    });
    expect(comparableMatch(['finish', 'thickness'], { thickness: 9.5 })).toEqual({
      finish: '',
      thickness: '9.5',
    });
  });

  it('takes the lower middle as the median, in whole paise', () => {
    expect(medianPaise([300n, 100n, 200n])).toBe(200n);
    expect(medianPaise([400n, 100n, 300n, 200n])).toBe(200n);
    expect(() => medianPaise([])).toThrow();
  });

  it('flags a price 3× the median of three other sellers, and not one just under', () => {
    expect(priceFinding(offer('org_a', 3300), others, KEYS, T)).toEqual({
      check: 'price_far_above',
      medianPaise: 110_000n,
      sellers: 3,
    });
    expect(priceFinding(offer('org_a', 3299), others, KEYS, T)).toBeNull();
    expect(priceFinding(offer('org_a', 1100), others, KEYS, T)).toBeNull();
  });

  it('flags a price a third of the median or less', () => {
    expect(priceFinding(offer('org_a', 366), others, KEYS, T)).toMatchObject({
      check: 'price_far_below',
    });
    expect(priceFinding(offer('org_a', 367), others, KEYS, T)).toBeNull();
  });

  it('does not flag below the sample size', () => {
    expect(priceFinding(offer('org_a', 9000), others.slice(0, 2), KEYS, T)).toBeNull();
    expect(
      priceFinding(offer('org_a', 9000), others.slice(0, 2), KEYS, { ...T, minSellers: 2 }),
    ).not.toBeNull();
  });

  it('counts each seller once at its lowest, ignores the seller’s own and other variants', () => {
    const crowded = [
      ...others,
      offer('org_b', 9000),
      offer('org_a', 50),
      offer('org_e', 10, { finish: 'matt', size: '600x600' }),
    ];
    expect(priceFinding(offer('org_a', 3300), crowded, KEYS, T)).toMatchObject({
      medianPaise: 110_000n,
      sellers: 3,
    });
  });
});

describe('the photo checks', () => {
  const T = { minShortSide: 600, minSharpness: 40 };

  it('passes a sharp photo of a product’s size and shape', () => {
    expect(photoFindings({ width: 1600, height: 1200, sharpness: 250 }, T)).toEqual([]);
  });

  it('flags a small, a strip-shaped and a blurred photo', () => {
    expect(photoFindings({ width: 480, height: 360, sharpness: 250 }, T)).toEqual([
      'photo_low_resolution',
    ]);
    expect(photoFindings({ width: 3000, height: 900, sharpness: 250 }, T)).toEqual([
      'photo_odd_shape',
    ]);
    expect(photoFindings({ width: 1600, height: 1200, sharpness: 12.5 }, T)).toEqual([
      'photo_blurry',
    ]);
    expect(photoFindings({ width: 0, height: 0, sharpness: 0 }, T)).toEqual([
      'photo_low_resolution',
      'photo_odd_shape',
      'photo_blurry',
    ]);
  });
});

describe('the prompt', () => {
  it('mocks every required attribute in a seller’s words, and one key no category has', () => {
    const input = {
      ...LISTING_EXTRACT_PROMPT.sample,
      attributes: SCHEMA,
      jargon: [{ attributeKey: 'finish', term: 'MT', value: 'matt' }],
    };
    const mocked = LISTING_EXTRACT_PROMPT.mock(input);
    expect(LISTING_EXTRACT_PROMPT.output.safeParse(mocked).success).toBe(true);
    expect(mocked.attributes.map((a) => [a.key, a.values[0]])).toEqual([
      ['finish', 'MT'],
      ['size', '2x2'],
      ['warranty_years', '10'],
    ]);
    const mapped = mapSuggestion(mocked, SCHEMA, GLOBAL, 'cat_tiles');
    expect(mapped.attributes.map((a) => [a.key, a.value])).toEqual([
      ['finish', 'matt'],
      ['size', '600x600'],
    ]);
    expect(mapped.refused.map((r) => r.reason)).toEqual(['unknown_attribute']);
  });

  it('sends photos as images and a brochure as a document, after the labelled text', () => {
    const parts = LISTING_EXTRACT_PROMPT.render({
      ...LISTING_EXTRACT_PROMPT.sample,
      photos: [{ base64: 'UklG' }],
      brochure: { base64: 'JVBE' },
    });
    expect(parts.map((p) => [p.kind, p.label])).toEqual([
      ['text', 'category'],
      ['text', 'attributes'],
      ['text', 'jargon'],
      ['text', 'seller_note'],
      ['image', 'photo'],
      ['document', 'brochure'],
    ]);
  });
});
