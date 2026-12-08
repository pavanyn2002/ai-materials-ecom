// What a customer typed is kept when a form is refused, and put back into the same form only.
import { describe, expect, it } from 'vitest';
import {
  KEEP_MS,
  keepable,
  nextStep,
  pageSays,
  parseKept,
  toWrite,
  type Kept,
  type KeptField,
  type ShownField,
} from '../src/lib/account/kept-input';

const field = (name: string, value: string): KeptField => ({
  name,
  kind: 'value',
  value,
  checked: false,
});
const kept: Kept = {
  path: '/account/projects/new',
  index: 0,
  fields: [field('serviceCode', 'painting'), field('scope', 'Two bedrooms, walls and ceiling')],
  at: 1_000,
  refused: false,
};
const here = { path: '/account/projects/new', hasError: false, hasNotice: false, now: 2_000 };

describe('what was typed into a refused form', () => {
  it('is never a secret, a file, a hidden value, a button or a one-time code', () => {
    expect(keepable('text', 'scope')).toBe(true);
    expect(keepable('textarea', 'description')).toBe(true);
    expect(keepable('select-one', 'stateCode')).toBe(true);
    expect(keepable('password', 'secret')).toBe(false);
    expect(keepable('hidden', 'attempt')).toBe(false);
    expect(keepable('file', 'upload')).toBe(false);
    expect(keepable('submit', 'decision')).toBe(false);
    expect(keepable('text', '')).toBe(false);
    expect(keepable('text', '$ACTION_ID_1')).toBe(false);
    expect(keepable('text', 'code', 'one-time-code')).toBe(false);
  });

  it('waits for the refusal, then goes back into the form', () => {
    // The action has not answered yet: nothing is put back.
    expect(nextStep(kept, here)).toEqual({ kept, restore: false });
    // The page comes back with the refusal: marked and restored.
    expect(nextStep(kept, { ...here, hasError: true })).toEqual({
      kept: { ...kept, refused: true },
      restore: true,
    });
  });

  it('is forgotten when the form was accepted, the page left, or after ten minutes', () => {
    expect(nextStep(kept, { ...here, hasNotice: true }).kept).toBeNull();
    expect(nextStep(kept, { ...here, path: '/account/projects', hasError: true }).kept).toBeNull();
    expect(nextStep(kept, { ...here, hasError: true, now: 1_000 + KEEP_MS + 1 }).kept).toBeNull();
  });

  it('is written only into the same fields, and never over something typed since', () => {
    const shown = (name: string, value: string, untouched = true): ShownField => ({
      ...field(name, value),
      untouched,
    });
    expect(toWrite(kept.fields, [shown('serviceCode', ''), shown('scope', '')])).toEqual([0, 1]);
    expect(toWrite(kept.fields, [shown('serviceCode', 'x', false), shown('scope', '')])).toEqual([
      1,
    ]);
    expect(toWrite(kept.fields, [shown('serviceCode', 'painting'), shown('scope', '')])).toEqual([
      1,
    ]);
    // Another form: nothing.
    expect(toWrite(kept.fields, [shown('serviceCode', ''), shown('reason', '')])).toEqual([]);
    expect(toWrite(kept.fields, [shown('serviceCode', '')])).toEqual([]);
    // A box is ticked as it was.
    const box: KeptField = { name: 'consent', kind: 'check', value: 'on', checked: true };
    expect(toWrite([box], [{ ...box, checked: false, untouched: true }])).toEqual([0]);
    expect(toWrite([box], [{ ...box, untouched: true }])).toEqual([]);
  });

  it('hears a refusal or an acceptance in a page’s own parameter as well', () => {
    const says = (query: string) => pageSays(new URLSearchParams(query));
    expect(says('')).toEqual({ hasError: false, hasNotice: false });
    expect(says('error=GENERIC')).toEqual({ hasError: true, hasNotice: false });
    expect(says('notice=saved')).toEqual({ hasError: false, hasNotice: true });
    // An order's shortfall credit: refused, then accepted.
    expect(says('returns=invalid')).toEqual({ hasError: true, hasNotice: false });
    expect(says('returns=credited')).toEqual({ hasError: false, hasNotice: true });
    expect(says('receiving=reason').hasError).toBe(true);
    expect(says('handover=disputed').hasNotice).toBe(true);
    expect(says('term=failed').hasError).toBe(true);
    // Another parameter says nothing of a form.
    expect(says('view=rooms')).toEqual({ hasError: false, hasNotice: false });
  });

  it('reads back only what it wrote', () => {
    expect(parseKept(JSON.stringify(kept))).toEqual(kept);
    expect(parseKept(null)).toBeNull();
    expect(parseKept('{')).toBeNull();
    expect(parseKept(JSON.stringify({ ...kept, fields: [{ name: 1 }] }))).toBeNull();
    expect(parseKept(JSON.stringify({ path: '/x' }))).toBeNull();
  });
});
