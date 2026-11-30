// A category's interchangeable attributes (docs/design/alternatives.md §2, §3, A3): the attributes it
// has, own and inherited; the editor's reading of the ticked ones; the whole category sent back
// with them; the keys in words; and the categories list's rows.
import { describe, expect, it } from 'vitest';
import type { Category } from '../src/lib/catalogue';
import { errorText, noticeText } from '../src/lib/messages';
import {
  attributeNote,
  categoryAttributes,
  categoryBody,
  categoryRows,
  MAX_SPEC_KEYS,
  readSpecKeys,
  specKeysText,
  type CategoryAttribute,
} from '../src/lib/spec-keys';

const FLOOR = 'cat_01JZ0000000000000000000001';
const TILES = 'cat_01JZ0000000000000000000002';
const VITRIFIED = 'cat_01JZ0000000000000000000003';
const LOOSE = 'cat_01JZ0000000000000000000009';

type Attribute = Category['attributes'][number];
const attr = (key: string, label: string, over: Partial<Attribute> = {}): Attribute => ({
  key,
  label,
  type: 'text',
  level: 'product',
  required: false,
  facet: false,
  ...over,
});

const category = (
  id: string,
  name: string,
  parentId: string | null,
  over: Partial<Category> = {},
): Category => ({
  id,
  parentId,
  slug: name.toLowerCase().replaceAll(' ', '-'),
  name,
  position: 0,
  status: 'active',
  attributes: [],
  legalMetrology: false,
  installationPackageId: null,
  bisScheme: null,
  bisStandard: null,
  bis: null,
  specKeys: [],
  updatedAt: '2026-10-01T00:00:00Z',
  ...over,
});

const TREE: Category[] = [
  category(FLOOR, 'Flooring', null, { attributes: [attr('finish', 'Finish')] }),
  category(TILES, 'Tiles', FLOOR, {
    attributes: [attr('size_mm', 'Size', { unit: 'mm', level: 'variant', type: 'enum' })],
  }),
  category(VITRIFIED, 'Vitrified tiles', TILES, {
    attributes: [attr('grade', 'Grade')],
    specKeys: ['size_mm', 'finish', 'grade'],
    legalMetrology: true,
    bisScheme: 'licence',
    bisStandard: 'IS 15622',
    position: 3,
  }),
  // A broken tree: its parent is not in the list.
  category(LOOSE, 'Loose', 'cat_01JZ0000000000000000000099', { status: 'archived' }),
];

describe('a category’s attributes', () => {
  it('lists the inherited ones from the top down, then its own, saying where each comes from', () => {
    expect(categoryAttributes(TREE, VITRIFIED)).toEqual<CategoryAttribute[]>([
      { key: 'finish', label: 'Finish', unit: null, level: 'product', from: 'Flooring' },
      { key: 'size_mm', label: 'Size', unit: 'mm', level: 'variant', from: 'Tiles' },
      { key: 'grade', label: 'Grade', unit: null, level: 'product', from: null },
    ]);
    expect(categoryAttributes(TREE, FLOOR).map((a) => a.from)).toEqual([null]);
  });

  it('has none for a category the tree lacks, and only its own when its parent is missing', () => {
    expect(categoryAttributes(TREE, 'cat_01JZ0000000000000000000077')).toEqual([]);
    expect(categoryAttributes(TREE, LOOSE)).toEqual([]);
  });

  it('notes the unit, where it is inherited from and whether variants set it', () => {
    const [finish, size, grade] = categoryAttributes(TREE, VITRIFIED);
    expect(attributeNote(finish!)).toBe('from Flooring');
    expect(attributeNote(size!)).toBe('in mm · from Tiles · set per variant');
    expect(attributeNote(grade!)).toBe('');
  });
});

describe('the interchangeable attributes form', () => {
  const available = categoryAttributes(TREE, VITRIFIED);

  it('takes the ticked attributes in the category’s order, each once', () => {
    expect(readSpecKeys(['grade', ' size_mm ', 'grade'], available)).toEqual({
      ok: true,
      specKeys: ['size_mm', 'grade'],
    });
    expect(readSpecKeys(['finish', 'size_mm', 'grade'], available)).toEqual({
      ok: true,
      specKeys: ['finish', 'size_mm', 'grade'],
    });
  });

  it('takes none ticked: the category then offers no alternatives (A3)', () => {
    expect(readSpecKeys([], available)).toEqual({ ok: true, specKeys: [] });
    expect(readSpecKeys(['', '  '], available)).toEqual({ ok: true, specKeys: [] });
  });

  it('refuses an attribute the category does not have', () => {
    expect(readSpecKeys(['colour'], available)).toEqual({
      ok: false,
      error: 'spec_keys_unknown',
    });
    // A child's attribute is not its parent's to match on.
    expect(readSpecKeys(['grade'], categoryAttributes(TREE, TILES))).toEqual({
      ok: false,
      error: 'spec_keys_unknown',
    });
  });

  it(`refuses more than ${MAX_SPEC_KEYS}`, () => {
    const many = Array.from({ length: MAX_SPEC_KEYS + 1 }, (_, i) => ({ key: `k${i}` }));
    expect(
      readSpecKeys(
        many.map((a) => a.key),
        many,
      ),
    ).toEqual({
      ok: false,
      error: 'spec_keys_too_many',
    });
    expect(
      readSpecKeys(
        many.slice(0, MAX_SPEC_KEYS).map((a) => a.key),
        many,
      ),
    ).toMatchObject({ ok: true });
  });

  it('sends the whole category back with the new keys, since a PUT replaces every field', () => {
    const vitrified = TREE[2]!;
    expect(categoryBody(vitrified, ['grade'])).toEqual({
      slug: 'vitrified-tiles',
      name: 'Vitrified tiles',
      position: 3,
      attributes: vitrified.attributes,
      legalMetrology: true,
      bisScheme: 'licence',
      bisStandard: 'IS 15622',
      specKeys: ['grade'],
    });
  });

  it('has words for each refusal and for the save', () => {
    for (const code of [
      'spec_keys_unknown',
      'spec_keys_too_many',
      'SPEC_KEYS_INVALID',
      'category_missing',
    ]) {
      expect(errorText(code), code).not.toBe('That did not work; try again.');
    }
    expect(errorText('SPEC_KEYS_INVALID')).toMatch(/no longer has one of those attributes/);
    expect(noticeText('category_spec_keys_saved')).toMatch(/stand in for each other/);
  });
});

describe('the keys in words', () => {
  const available = categoryAttributes(TREE, VITRIFIED);

  it('names them by label, joined as a sentence', () => {
    expect(specKeysText(['size_mm', 'finish', 'grade'], available)).toBe('Size, Finish and Grade');
    expect(specKeysText(['grade'], available)).toBe('Grade');
  });

  it('says when none are set, and shows a key no longer an attribute as itself', () => {
    expect(specKeysText([], available)).toBe('None set: no alternatives are offered');
    expect(specKeysText(['grade', 'colour'], available)).toBe('Grade and colour');
  });
});

describe('the categories list', () => {
  it('rows each category by its path, with its attributes and keys in words', () => {
    const rows = categoryRows(TREE);
    expect(rows.map((r) => r.path)).toEqual([
      'Flooring',
      'Flooring › Tiles',
      'Flooring › Tiles › Vitrified tiles',
      'Loose',
    ]);
    expect(rows[2]).toEqual({
      id: VITRIFIED,
      path: 'Flooring › Tiles › Vitrified tiles',
      slug: 'vitrified-tiles',
      statusLabel: 'Active',
      tone: 'success',
      attributes: 3,
      interchangeable: 'Size, Finish and Grade',
      hasSpecKeys: true,
    });
    expect(rows[3]).toMatchObject({
      statusLabel: 'Archived',
      tone: 'neutral',
      attributes: 0,
      hasSpecKeys: false,
    });
  });
});
