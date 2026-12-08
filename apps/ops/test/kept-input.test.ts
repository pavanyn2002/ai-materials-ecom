// What staff typed is kept when a form is refused, and put back into the same form only.
import { describe, expect, it } from 'vitest';
import {
  KEEP_MS,
  keepable,
  nextStep,
  parseKept,
  toWrite,
  type Kept,
  type KeptField,
  type ShownField,
} from '../src/lib/kept-input';

const field = (name: string, value: string): KeptField => ({
  name,
  kind: 'value',
  value,
  checked: false,
});
const kept: Kept = {
  path: '/admin/cities',
  dialog: 'add',
  index: 0,
  fields: [field('slug', 'navi-mumbai'), field('name', 'Navi Mumbai')],
  at: 1_000,
  refused: false,
};
const here = { path: '/admin/cities', dialog: null, hasError: false, hasNotice: false, now: 2_000 };

describe('what was typed into a refused form', () => {
  it('is never a secret, a file, a hidden value or a button', () => {
    expect(keepable('text', 'name')).toBe(true);
    expect(keepable('select-one', 'stateCode')).toBe(true);
    expect(keepable('password', 'secret')).toBe(false);
    expect(keepable('hidden', 'version')).toBe(false);
    expect(keepable('file', 'upload')).toBe(false);
    expect(keepable('text', '')).toBe(false);
    expect(keepable('text', '$ACTION_ID_1')).toBe(false);
  });

  it('waits for the refusal, then goes back into the dialog it was typed in', () => {
    // The action has not answered yet: nothing is put back.
    expect(nextStep(kept, here)).toEqual({ kept, restore: false });
    // The list comes back with the refusal and the dialog closed: marked, not yet restored.
    const refused = nextStep(kept, { ...here, hasError: true });
    expect(refused).toEqual({ kept: { ...kept, refused: true }, restore: false });
    // The dialog opened again (its link drops the error): restored.
    expect(nextStep(refused.kept!, { ...here, dialog: 'add' }).restore).toBe(true);
    // Another record's dialog is another form.
    expect(nextStep(refused.kept!, { ...here, dialog: 'edit:pune' }).restore).toBe(false);
  });

  it('goes back at once into a form on the page itself', () => {
    const inline = { ...kept, dialog: null };
    expect(nextStep(inline, { ...here, hasError: true }).restore).toBe(true);
  });

  it('is forgotten when the form was accepted, the page left, or after ten minutes', () => {
    expect(nextStep(kept, { ...here, hasNotice: true }).kept).toBeNull();
    expect(nextStep(kept, { ...here, path: '/admin/trades', hasError: true }).kept).toBeNull();
    expect(nextStep(kept, { ...here, hasError: true, now: 1_000 + KEEP_MS + 1 }).kept).toBeNull();
  });

  it('is written only into the same fields, and never over something typed since', () => {
    const shown = (name: string, value: string, untouched = true): ShownField => ({
      ...field(name, value),
      untouched,
    });
    expect(toWrite(kept.fields, [shown('slug', ''), shown('name', '')])).toEqual([0, 1]);
    expect(toWrite(kept.fields, [shown('slug', 'x', false), shown('name', '')])).toEqual([1]);
    expect(toWrite(kept.fields, [shown('slug', 'navi-mumbai'), shown('name', '')])).toEqual([1]);
    // Another form: nothing.
    expect(toWrite(kept.fields, [shown('slug', ''), shown('title', '')])).toEqual([]);
    expect(toWrite(kept.fields, [shown('slug', '')])).toEqual([]);
    // A box is ticked as it was.
    const box: KeptField = { name: 'active', kind: 'check', value: 'on', checked: true };
    expect(toWrite([box], [{ ...box, checked: false, untouched: true }])).toEqual([0]);
    expect(toWrite([box], [{ ...box, untouched: true }])).toEqual([]);
  });

  it('reads back only what it wrote', () => {
    expect(parseKept(JSON.stringify(kept))).toEqual(kept);
    expect(parseKept(null)).toBeNull();
    expect(parseKept('{')).toBeNull();
    expect(parseKept(JSON.stringify({ ...kept, fields: [{ name: 1 }] }))).toBeNull();
    expect(parseKept(JSON.stringify({ path: '/x' }))).toBeNull();
  });
});
