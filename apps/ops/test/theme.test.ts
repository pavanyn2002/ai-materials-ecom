import { describe, expect, it } from 'vitest';
import { parseTheme, THEMES } from '../src/lib/theme';

describe('the Ops theme cookie', () => {
  it('keeps each of the three choices', () => {
    for (const theme of THEMES) expect(parseTheme(theme)).toBe(theme);
  });

  it('falls back to system for a missing, unknown or tampered value', () => {
    for (const value of [
      undefined,
      null,
      '',
      'Dark',
      ' dark',
      'sepia',
      'dark;light',
      1,
      ['dark'],
    ]) {
      expect(parseTheme(value), String(value)).toBe('system');
    }
  });
});
