import { describe, expect, it } from 'vitest';
import { brand } from '../src/index';
import { contrast } from '../src/colour';
import {
  COLOUR_SEEDS,
  colourProblems,
  colourRoles,
  CONTRAST_PAIRS,
  darkColourRoles,
  MAX_SHADE,
  pairProblems,
  ROLES,
  type SurfaceColourSeeds,
} from '../src/roles';

const site: SurfaceColourSeeds = brand.theme;
const ops: SurfaceColourSeeds = brand.theme.console;
const withColour = (name: (typeof COLOUR_SEEDS)[number], hex: string): SurfaceColourSeeds => ({
  ...site,
  colors: { ...site.colors, [name]: hex },
});

describe('colour roles (ADR-0025 D3)', () => {
  it('declare every role once, and pairs only between declared roles', () => {
    expect(new Set(ROLES).size).toBe(ROLES.length);
    for (const { text, on } of CONTRAST_PAIRS) {
      expect(ROLES).toContain(text);
      expect(ROLES).toContain(on);
    }
    expect(Object.keys(colourRoles(site).roles)).toEqual([...ROLES]);
  });

  it('keep every declared pair at AA for the shipped site and console, light and dark', () => {
    expect(pairProblems(colourRoles(site).roles)).toEqual([]);
    expect(pairProblems(colourRoles(ops).roles)).toEqual([]);
    expect(pairProblems(darkColourRoles(ops).roles)).toEqual([]);
    expect(colourProblems(site)).toEqual([]);
    expect(colourProblems(ops)).toEqual([]);
  });

  it('need no shading of a fill or a text grey in the shipped palette (TB-02)', () => {
    for (const seeds of [site, ops]) {
      const { shades } = colourRoles(seeds);
      expect(shades.filter((s) => s.capped && s.steps > 0)).toEqual([]);
    }
  });

  it('shade only where text would miss AA, by Q2’s amounts', () => {
    // Seeds that miss AA as they are: white on #ed3f27 is 3.93:1, #667781 on #fef9f5 4.44:1.
    const missing: SurfaceColourSeeds = {
      ...site,
      colors: { ...site.colors, secondary: '#ed3f27' },
      paper: '#fef9f5',
      ink: { ...site.ink, subtle: '#667781' },
    };
    const { roles, shades } = colourRoles(missing);
    expect([roles.signal, roles['on-signal'], roles['ink-subtle']]).toEqual([
      '#da3a24',
      '#ffffff',
      '#657680',
    ]);
    const capped = shades.filter((s) => s.capped && s.steps > 0);
    expect(capped.map((s) => [s.role, s.steps])).toEqual([
      ['signal', 8],
      ['ink-subtle', 1],
    ]);
    expect(roles.focus).toBe(roles['brand-ink']);
  });

  it('report a declared pair that falls short', () => {
    const roles = { ...colourRoles(site).roles, ink: '#cccccc' };
    expect(pairProblems(roles)[0]).toMatch(
      new RegExp(`^ink #cccccc on page ${site.paper}: 1\\.\\d\\d:1, needs 4\\.5:1$`),
    );
  });
});

describe('the contrast rule for runtime colours (ADR-0025 Q5)', () => {
  it('accepts colours the apps shade by at most 10%, and refuses more', () => {
    expect(colourProblems(withColour('secondary', '#ef4444'))).toEqual([]);
    expect(colourProblems(withColour('primary', '#7a2e8e'))).toEqual([]);
    expect(colourProblems(withColour('tertiary', '#ffcc00'))).toEqual([]);
    expect(colourProblems(withColour('secondary', '#ff5a36'))).toEqual([
      {
        seed: 'colors.secondary',
        message:
          '#ff5a36 gives its white text 3.10:1; the apps would make it 19% darker to reach 4.5:1, and change a colour by at most 10%. Choose a darker colour.',
      },
    ]);
    expect(colourProblems(withColour('danger', '#2f9e44')).map((p) => p.seed)).toEqual([
      'colors.danger',
    ]);
  });

  it('names the page colour when the text greys would have to move too far', () => {
    expect(colourProblems({ ...site, paper: '#e9e9e9' })).toEqual([]);
    const greyPaper = colourProblems({ ...site, paper: '#c8c8c8' });
    expect(greyPaper.map((p) => p.seed)).toEqual(['paper']);
    expect(greyPaper[0]!.message).toContain(
      `#c8c8c8 leaves the text grey ${site.ink.subtle} short of 4.5:1`,
    );
    expect(colourProblems({ ...site, surface: '#a8a8a8' }).map((p) => p.seed)).toEqual(['surface']);
    expect(colourProblems({ ...site, paper: '#333333' }).map((p) => p.seed)).toContain('paper');
  });

  it('refuses page colours no text can read on together', () => {
    const problems = colourProblems({ ...site, paper: '#ffffff', surface: '#000000' });
    expect(problems.map((p) => p.seed)).toEqual(expect.arrayContaining(['paper', 'surface']));
  });

  // 150 deterministic cases: about 5 s on a shared CI runner with coverage on, so not the default.
  it('holds for random colours: what it accepts keeps every pair at AA (property)', () => {
    // Park and Miller's generator: the same colours on every run.
    let state = 20261031;
    const random = () => {
      state = (state * 48271) % 2147483647;
      return state / 2147483647;
    };
    const hex = () =>
      `#${Math.floor(random() * 0xffffff)
        .toString(16)
        .padStart(6, '0')}`;
    let accepted = 0;
    let refused = 0;
    for (let i = 0; i < 150; i += 1) {
      const name = COLOUR_SEEDS[i % COLOUR_SEEDS.length]!;
      const seeds = i % 5 === 0 ? { ...site, paper: hex() } : withColour(name, hex());
      const { roles, shades } = colourRoles(seeds);
      if (colourProblems(seeds).length > 0) {
        refused += 1;
        continue;
      }
      accepted += 1;
      expect(pairProblems(roles)).toEqual([]);
      for (const shade of shades.filter((s) => s.capped)) {
        expect(shade.steps).toBeLessThanOrEqual(MAX_SHADE);
      }
      expect(contrast(roles['on-brand'], roles.brand)).toBeGreaterThanOrEqual(4.5);
    }
    expect(accepted).toBeGreaterThan(50);
    expect(refused).toBeGreaterThan(5);
  }, 30_000);
});
