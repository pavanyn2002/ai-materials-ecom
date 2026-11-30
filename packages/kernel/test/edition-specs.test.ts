import { describe, expect, it } from 'vitest';
import { DEFAULT_EDITION, specEdition, specsLeftOut } from '../src/index';

/** What Playwright matches `grepInvert` against: the title path, then the tags. */
const runs = (edition: 'combined' | 'materials' | 'projects', tags: string[]) => {
  const leftOut = specsLeftOut(edition);
  return !leftOut || !leftOut.test(['mobile', 'trade.spec.ts', 'a title', ...tags].join(' '));
};

describe('specEdition (editions.md §7)', () => {
  it('reads PLATFORM_EDITION, else EDITION, else the default', () => {
    expect(specEdition({})).toBe(DEFAULT_EDITION);
    expect(specEdition({ EDITION: 'projects' })).toBe('projects');
    expect(specEdition({ PLATFORM_EDITION: 'materials', EDITION: 'projects' })).toBe('materials');
    expect(specEdition({ PLATFORM_EDITION: '', EDITION: 'materials' })).toBe('materials');
  });

  it('stops on a value that is not an edition (E1)', () => {
    expect(() => specEdition({ PLATFORM_EDITION: 'both' })).toThrow(/PLATFORM_EDITION/);
  });
});

describe('specsLeftOut (editions.md §7)', () => {
  it('leaves nothing out in Combined (E4)', () => {
    expect(specsLeftOut('combined')).toBeUndefined();
    for (const tags of [[], ['@materials'], ['@projects'], ['@combined']]) {
      expect(runs('combined', tags)).toBe(true);
    }
  });

  it('runs a single product its own and the untagged specs only', () => {
    expect(runs('materials', [])).toBe(true);
    expect(runs('materials', ['@materials'])).toBe(true);
    expect(runs('materials', ['@projects'])).toBe(false);
    expect(runs('materials', ['@combined'])).toBe(false);
    expect(runs('projects', [])).toBe(true);
    expect(runs('projects', ['@projects'])).toBe(true);
    expect(runs('projects', ['@materials'])).toBe(false);
    expect(runs('projects', ['@combined'])).toBe(false);
  });

  it('reads an email in a title as no tag', () => {
    expect(runs('projects', ['vendor@example.com'])).toBe(true);
  });
});
