// Configuration versions' pure rules (docs/design/adaptability.md §10.3; R3-38): a version's label,
// what a rollback to version N restores (each slot's state just before its first later change),
// statutory values never restored, no override a scope never had, and when a rollback's dated
// drafts start.
import { describe, expect, it } from 'vitest';
import { SETTING_DEFINITIONS } from '../src/app';
import {
  followedFallback,
  MAX_VERSION_LABEL,
  restoreTargets,
  ROLLBACK_DATED_LEAD_MS,
  rollbackStart,
  statutoryValue,
  versionLabel,
  type VersionedItem,
} from '../src/modules/customise';
import type { VersionedValue } from '../src/modules/settings';

const value = (
  key: string,
  scope: string,
  v: unknown,
  before: VersionedValue['before'],
): VersionedValue => ({
  rowId: `cfv_${key}_${String(v)}`,
  key,
  scope,
  value: v,
  validFrom: '2026-10-13T06:00:00.000Z',
  before,
});
const item = (
  kind: string,
  key: string,
  revision: number,
  before: VersionedItem['before'],
  action: VersionedItem['action'] = 'activated',
): VersionedItem => ({ itemId: `cfi_${key}_${revision}`, kind, key, revision, action, before });

describe('versionLabel', () => {
  it('names what one activation changed, and how many more', () => {
    expect(versionLabel({ values: [value('a.b.c', 'default', 1, null)], items: [] })).toBe('a.b.c');
    expect(versionLabel({ values: [value('a.b.c', 'state:29', 1, null)], items: [] })).toBe(
      'a.b.c (state:29)',
    );
    expect(
      versionLabel({
        values: [value('a.b.c', 'default', 1, null)],
        items: [item('stage_template', 'default:project', 2, null)],
      }),
    ).toBe('a.b.c and 1 more');
    expect(
      versionLabel({
        values: [],
        items: [item('custom_field', 'projects.site_floor', 3, null, 'retired')],
      }),
    ).toBe('custom_field "projects.site_floor" retired');
  });

  it('keeps the caller’s label, cut to its length', () => {
    expect(versionLabel({ values: [], items: [], label: '  Import of package x  ' })).toBe(
      'Import of package x',
    );
    const long = versionLabel({ values: [], items: [], label: 'x'.repeat(300) });
    expect(long).toHaveLength(MAX_VERSION_LABEL);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('restoreTargets', () => {
  it('takes each slot’s first change after the version: its before is what was in force then', () => {
    const later = [
      {
        values: [value('a.b.c', 'default', 2, { rowId: 'cfv_1', value: 1 })],
        items: [item('stage_template', 'default:project', 2, { itemId: 'cfi_1', revision: 1 })],
      },
      {
        values: [
          value('a.b.c', 'default', 3, { rowId: 'cfv_2', value: 2 }),
          value('a.b.c', 'state:29', 9, { rowId: 'cfv_1', value: 1 }),
        ],
        items: [
          item('stage_template', 'default:project', 3, { itemId: 'cfi_2', revision: 2 }),
          item('custom_field', 'projects.site_floor', 1, null),
        ],
      },
    ];
    const { values, items } = restoreTargets(later);
    expect(values.map((v) => [v.key, v.scope, v.before?.value])).toEqual([
      ['a.b.c', 'default', 1],
      ['a.b.c', 'state:29', 1],
    ]);
    expect(items.map((i) => [i.kind, i.key, i.before?.revision ?? null])).toEqual([
      ['stage_template', 'default:project', 1],
      ['custom_field', 'projects.site_floor', null],
    ]);
  });

  it('restores nothing when nothing changed after it', () => {
    expect(restoreTargets([])).toEqual({ values: [], items: [] });
  });
});

describe('statutoryValue (A8)', () => {
  it('is true for statutory keys and brand.legal.*, false for commercial ones', () => {
    const statutory = SETTING_DEFINITIONS.find((d) => d.kind === 'statutory')!;
    const commercial = SETTING_DEFINITIONS.find((d) => d.kind === 'commercial')!;
    expect(statutoryValue(statutory)).toBe(true);
    expect(statutoryValue({ kind: 'brand', key: 'brand.legal.name' })).toBe(true);
    expect(statutoryValue(commercial)).toBe(false);
    expect(statutoryValue({ kind: 'brand', key: 'brand.support.email' })).toBe(false);
  });
});

describe('followedFallback', () => {
  it('is a scope that read another scope’s value, or the shipped one, at the version', () => {
    expect(followedFallback('party:mock', 'default')).toBe(true);
    expect(followedFallback('party:mock', null)).toBe(true);
    expect(followedFallback('party:mock', 'party:mock')).toBe(false);
    // The default scope's shipped value is restored as a row with that value.
    expect(followedFallback('default', null)).toBe(false);
    expect(followedFallback('default', 'default')).toBe(false);
  });
});

describe('rollbackStart (C4)', () => {
  it('is the start asked for, else an hour on', () => {
    const now = new Date('2026-10-13T06:00:00.000Z');
    expect(rollbackStart(now).getTime()).toBe(now.getTime() + ROLLBACK_DATED_LEAD_MS);
    const asked = new Date('2026-10-14T00:00:00.000Z');
    expect(rollbackStart(now, asked)).toBe(asked);
  });
});
