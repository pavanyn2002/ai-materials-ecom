import { describe, expect, it } from 'vitest';
import { isSitePath } from '../src/content';

describe('isSitePath (R1-52)', () => {
  it('accepts a page on the public site', () => {
    expect(isSitePath('/services/floor-tiling')).toBe(true);
    expect(isSitePath('/bengaluru/indira-nagar')).toBe(true);
    expect(isSitePath('/')).toBe(true);
  });

  it('refuses other origins, protocol-relative paths, queries and non-strings', () => {
    for (const value of ['https://phish.example', '//phish.example', '/a//b', '/x?y=1', 'x', 1]) {
      expect(isSitePath(value)).toBe(false);
    }
  });
});
