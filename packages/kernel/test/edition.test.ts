import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AppError,
  assertPartOn,
  DEFAULT_EDITION,
  EDITION_PART_NAMES,
  EDITION_PARTS,
  parseEdition,
  partOn,
  partsOf,
  PLATFORM_EDITIONS,
  productOn,
} from '../src/index';

describe('parseEdition (editions.md E1)', () => {
  it('defaults to materials', () => {
    expect(DEFAULT_EDITION).toBe('materials');
  });

  it('reads unset and empty as the default', () => {
    expect(parseEdition(undefined)).toBe(DEFAULT_EDITION);
    expect(parseEdition('')).toBe(DEFAULT_EDITION);
    expect(parseEdition('  ')).toBe(DEFAULT_EDITION);
  });

  it('reads each edition, trimmed', () => {
    expect(parseEdition('materials')).toBe('materials');
    expect(parseEdition(' projects ')).toBe('projects');
    expect(parseEdition('combined')).toBe('combined');
  });

  it('refuses anything else rather than falling back', () => {
    for (const bad of ['Materials', 'PROJECTS', 'both', 'all', 'on', '1']) {
      expect(() => parseEdition(bad)).toThrow(
        /PLATFORM_EDITION must be one of combined, materials, projects/,
      );
    }
  });

  it('never accepts a value that is not an edition (property)', () => {
    fc.assert(
      fc.property(fc.string(), (value) => {
        let parsed: string | null;
        try {
          parsed = parseEdition(value);
        } catch {
          parsed = null;
        }
        const trimmed = value.trim();
        if (parsed !== null) {
          expect(trimmed === '' || (PLATFORM_EDITIONS as readonly string[]).includes(trimmed)).toBe(
            true,
          );
        }
      }),
    );
  });
});

describe('the parts table', () => {
  it('turns every part on in combined (E4: the whole platform, unchanged)', () => {
    expect(Object.values(partsOf('combined')).every(Boolean)).toBe(true);
  });

  it('keeps the shared base in every edition (E6)', () => {
    for (const edition of PLATFORM_EDITIONS) {
      for (const part of EDITION_PART_NAMES.filter((p) => EDITION_PARTS[p] === 'shared')) {
        expect(partOn(edition, part)).toBe(true);
      }
    }
  });

  it('turns a link on only when both products are (editions.md §5)', () => {
    for (const part of EDITION_PART_NAMES.filter((p) => EDITION_PARTS[p] === 'both')) {
      expect(partOn('combined', part)).toBe(true);
      expect(partOn('materials', part)).toBe(false);
      expect(partOn('projects', part)).toBe(false);
    }
  });

  it('gives each single product its own parts and none of the other', () => {
    for (const part of EDITION_PART_NAMES) {
      const owner = EDITION_PARTS[part];
      if (owner === 'materials') {
        expect([partOn('materials', part), partOn('projects', part)]).toEqual([true, false]);
      }
      if (owner === 'projects') {
        expect([partOn('materials', part), partOn('projects', part)]).toEqual([false, true]);
      }
    }
  });

  it('runs Pro only with Projects and Seller Hub only with Materials', () => {
    expect(partOn('materials', 'app.pro')).toBe(false);
    expect(partOn('projects', 'app.seller')).toBe(false);
    expect(partOn('projects', 'service.search')).toBe(false);
    expect(partOn('materials', 'app.seller')).toBe(true);
    expect(partOn('projects', 'app.pro')).toBe(true);
  });

  it('says which products an edition has', () => {
    expect([productOn('combined', 'materials'), productOn('combined', 'projects')]).toEqual([
      true,
      true,
    ]);
    expect([productOn('materials', 'materials'), productOn('materials', 'projects')]).toEqual([
      true,
      false,
    ]);
    expect([productOn('projects', 'materials'), productOn('projects', 'projects')]).toEqual([
      false,
      true,
    ]);
  });
});

describe('assertPartOn', () => {
  it('passes a part that is on', () => {
    expect(() => assertPartOn('materials', 'commerce')).not.toThrow();
    expect(() => assertPartOn('projects', 'settings')).not.toThrow();
  });

  it('refuses a part the edition leaves out with FEATURE_OFF, naming it', () => {
    try {
      assertPartOn('projects', 'commerce');
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      const err = e as AppError;
      expect(err.code).toBe('FEATURE_OFF');
      expect(err.status).toBe(403);
      expect(err.details).toEqual({ part: 'commerce' });
    }
  });
});
