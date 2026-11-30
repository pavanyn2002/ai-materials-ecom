import { readFileSync } from 'node:fs';
import {
  AA_LARGE,
  brand,
  brandWith,
  contrast,
  CONTRAST_PAIRS,
  mix,
  pairProblems,
  ROLES,
  type ColourRoles,
  type Role,
} from '@brand/config';
import { describe, expect, it } from 'vitest';
import {
  buildTheme,
  buildTokens,
  FOCUS_RING_PERCENT,
  TEXT_STEPS,
  toCss,
  toTs,
  type Tokens,
} from '../src/build';
import { shadowToken, toDtcg } from '../src/dtcg';
import { printFor, toPrintTs } from '../src/print';
import { themeCssFor } from '../src/runtime';
import { toTailwind } from '../src/tailwind';

const generated = (name: string) =>
  readFileSync(new URL(`../src/generated/${name}`, import.meta.url), 'utf8');

const tokens: Tokens = buildTokens(brand.theme);
const css = toCss(tokens);
/** The declarations of the first block a selector opens. */
const block = (selector: string) => {
  const start = css.indexOf(`${selector} {`);
  return css.slice(start, css.indexOf('}', start));
};
const declared = (selector: string, name: string) =>
  block(selector)
    .split('\n')
    .filter((line) => line.trimStart().startsWith(`--${name}:`))
    .map((line) => line.trim());

/** The shadow steps the seeds ship: Tailwind's values, which carry no hue. */
const SHADOWS = {
  '2xs': '0 1px rgb(0 0 0 / 0.05)',
  xs: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
  sm: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)',
  md: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)',
  lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
  xl: '0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)',
  '2xl': '0 25px 50px -12px rgb(0 0 0 / 0.25)',
};

/**
 * The re-skin's palette as docs/design/re-skin.md records it (TB-02): concrete greys, steel blue,
 * safety orange and ochre for `site`; the same blue on cooler greys for `console`. Every role
 * here is the seed itself: no fill or text grey needs an AA shade.
 */
const DOCUMENTED = {
  site: {
    palette: { primary: '#1F5F8B', secondary: '#C2561A', tertiary: '#E8A317' },
    roles: {
      page: '#F5F4F1',
      surface: '#FFFFFF',
      'surface-sunken': '#E9E7E2',
      ink: '#1D2125',
      'ink-muted': '#4A4F54',
      'ink-subtle': '#61666B',
      brand: '#1F5F8B',
      'on-brand': '#FFFFFF',
      signal: '#C2561A',
      'on-signal': '#FFFFFF',
      highlight: '#E8A317',
      'on-highlight': '#1D2125',
      danger: '#B42318',
      'on-danger': '#FFFFFF',
    },
    radius: '0.375rem',
  },
  console: {
    palette: { primary: '#1F5F8B' },
    roles: {
      page: '#F4F5F6',
      surface: '#FFFFFF',
      'surface-sunken': '#E8EAEC',
      ink: '#16191C',
      'ink-muted': '#454B51',
      'ink-subtle': '#5B6168',
      brand: '#1F5F8B',
      'on-brand': '#FFFFFF',
      danger: '#B42318',
      'on-danger': '#FFFFFF',
    },
    radius: '0.375rem',
  },
} as const;

describe('generated tokens', () => {
  it('match the brand seeds (run `pnpm tokens:build` if this fails)', () => {
    expect(generated('tokens.css')).toBe(css);
    expect(generated('tailwind.css')).toBe(toTailwind());
    expect(generated('theme.ts')).toBe(toTs(tokens));
    expect(generated('print.ts')).toBe(toPrintTs(printFor(brand.theme)));
    expect(generated('tokens.json')).toBe(toDtcg(tokens));
  });

  it('are deterministic', () => {
    expect(toCss(buildTokens(brand.theme))).toBe(css);
    expect(toDtcg(buildTokens(brand.theme))).toBe(toDtcg(tokens));
  });
});

describe('the tokens keep the re-skin palette (TB-02, ADR-0025 D7)', () => {
  for (const surface of ['site', 'console'] as const) {
    it(`gives the ${surface} surface the documented values, unshaded`, () => {
      const documented = DOCUMENTED[surface];
      const built = tokens.surfaces[surface];
      for (const [seed, hex] of Object.entries(documented.palette)) {
        expect(Object.values(built.palette[seed as 'primary'])).toContain(hex.toLowerCase());
      }
      for (const [role, hex] of Object.entries(documented.roles)) {
        const key = `${surface}.${role}`;
        expect([key, built.roles[role as Role]]).toEqual([key, hex.toLowerCase()]);
      }
      expect(built.radius.base).toBe(documented.radius);
      expect(built.shadow).toEqual(SHADOWS);
    });
  }

  it('derives the radius steps from the seed (4px less, 2px less, 4px more)', () => {
    expect(tokens.surfaces.site.radius).toEqual({
      base: '0.375rem',
      sm: '0.125rem',
      md: '0.25rem',
      lg: '0.375rem',
      xl: '0.625rem',
      control: '0.25rem',
      container: '0.625rem',
    });
    expect(tokens.surfaces.console.radius).toEqual(tokens.surfaces.site.radius);
  });
});

describe('contrast (WCAG AA, ADR-0025 D7)', () => {
  it('holds on every declared text and background pair, both surfaces, light and dark', () => {
    expect(CONTRAST_PAIRS.length).toBeGreaterThan(40);
    expect(pairProblems(tokens.surfaces.site.roles)).toEqual([]);
    expect(pairProblems(tokens.surfaces.console.roles)).toEqual([]);
    expect(tokens.surfaces.site.dark).toBeNull();
    expect(pairProblems(tokens.surfaces.console.dark!)).toEqual([]);
  });
});

describe('the focus ring (ADR-0025 D7, WCAG 1.4.11)', () => {
  /** The ring composited over a ground, as the browser paints `color-mix(… transparent)`. */
  const ring = (roles: ColourRoles, ground: string) =>
    mix(roles.focus, ground, 100 - FOCUS_RING_PERCENT);

  it('keeps 3:1 against the page and a card, both surfaces, light and dark', () => {
    const sets = [
      tokens.surfaces.site.roles,
      tokens.surfaces.console.roles,
      tokens.surfaces.console.dark!,
    ];
    for (const roles of sets) {
      for (const ground of [roles.page, roles.surface]) {
        expect(contrast(ring(roles, ground), ground)).toBeGreaterThanOrEqual(AA_LARGE);
      }
    }
    expect(declared(':root', 'ds-focus-ring')).toEqual([
      `--ds-focus-ring: color-mix(in srgb, var(--ds-focus) ${FOCUS_RING_PERCENT}%, transparent);`,
    ]);
  });
});

describe('fonts and type (ADR-0025 D6)', () => {
  it('stacks each loaded face before its name, then the Indic faces, then the system', () => {
    const { sans, heading } = brand.theme.fonts;
    // Headings are set in the text face (TB-02), so they name the text face's variable.
    expect(heading).toBe(sans);
    const indic =
      "var(--font-face-devanagari, 'Noto Sans Devanagari'), var(--font-face-kannada, 'Noto Sans Kannada')";
    expect(declared(':root', 'ds-font-sans')).toEqual([
      `--ds-font-sans: var(--font-face-sans, '${sans}'), ${indic}, system-ui, -apple-system, Segoe UI, sans-serif;`,
    ]);
    expect(declared(':root', 'ds-font-heading')).toEqual([
      `--ds-font-heading: var(--font-face-sans, '${heading}'), ${indic}, system-ui, -apple-system, Segoe UI, sans-serif;`,
    ]);
    expect(declared(':root', 'ds-font-mono')[0]).toContain(
      `var(--font-face-mono, '${brand.theme.fonts.mono}'), ui-monospace`,
    );
  });

  it('declares Tailwind’s type scale as tokens, and the legacy names point at them', () => {
    for (const [step, size, leading] of TEXT_STEPS) {
      expect(declared(':root', `ds-text-${step}`)).toEqual([`--ds-text-${step}: ${size};`]);
      expect(declared(':root', `ds-leading-${step}`)).toEqual([
        `--ds-leading-${step}: ${leading};`,
      ]);
    }
    expect(declared(':root', 'text-sm')).toEqual(['--text-sm: var(--ds-text-sm);']);
    expect(declared(':root', 'text-md')).toEqual(['--text-md: var(--ds-text-sm);']);
    expect(declared(':root', 'text-lg')).toEqual(['--text-lg: var(--ds-text-base);']);
  });
});

describe('the CSS', () => {
  it('declares every role and palette step for both surfaces', () => {
    for (const selector of [':root', ":root[data-surface='console']"]) {
      for (const role of ROLES) expect(declared(selector, `ds-${role}`)).toHaveLength(1);
      expect(declared(selector, 'ds-primary-800')).toHaveLength(1);
      expect(declared(selector, 'ds-shadow-sm')).toHaveLength(1);
      expect(declared(selector, 'ds-radius-control')).toHaveLength(1);
    }
    expect(declared(':root', 'ds-brand')).toEqual(['--ds-brand: #1f5f8b;']);
    expect(declared(":root[data-surface='console']", 'ds-brand')).toEqual(['--ds-brand: #1f5f8b;']);
  });

  it('keeps every name the apps used before, as an alias of the roles', () => {
    const legacy = [
      ...['primary', 'neutral', 'success', 'warning', 'danger', 'clay'].flatMap((seed) =>
        [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((s) => `color-${seed}-${s}`),
      ),
      ...['primary', 'neutral', 'success', 'warning', 'danger', 'clay', 'paper', 'bg'].map(
        (n) => `color-${n}`,
      ),
      ...['surface', 'surface-sunken', 'border', 'border-strong', 'text', 'text-muted'].map(
        (n) => `color-${n}`,
      ),
      ...['text-subtle', 'accent', 'accent-hover', 'accent-soft', 'on-accent', 'focus'].map(
        (n) => `color-${n}`,
      ),
      ...['success', 'warning', 'danger', 'info'].flatMap((s) =>
        ['fg', 'bg', 'border'].map((p) => `color-${s}-${p}`),
      ),
      'color-danger-hover',
      'font-sans',
      'font-mono',
      ...['1', '2', '3', '4', '5', '6', '8', '10', '12', '16'].map((n) => `space-${n}`),
      ...['sm', 'md', 'lg', 'pill'].map((n) => `radius-${n}`),
      ...['xs', 'sm', 'md', 'lg', 'xl', '2xl', 'display'].map((n) => `text-${n}`),
      'shadow-1',
      'shadow-2',
      'shadow-3',
      'motion-fast',
      'motion-normal',
      'motion-ease-out',
    ];
    for (const name of legacy) expect([name, declared(':root', name).length]).toEqual([name, 1]);
    expect(declared(':root', 'color-accent')).toEqual(['--color-accent: var(--ds-brand);']);
    expect(declared(':root', 'color-text-muted')).toEqual([
      '--color-text-muted: var(--ds-ink-muted);',
    ]);
    expect(declared(':root', 'color-clay')).toEqual(['--color-clay: var(--ds-clay);']);
    expect(declared(':root', 'color-primary')).toEqual(['--color-primary: var(--ds-primary-700);']);
  });

  it('points the legacy radius and shadow steps at the surface’s tokens (TF-UI-02 (c))', () => {
    for (const step of ['sm', 'md', 'lg']) {
      expect(declared(':root', `radius-${step}`)).toEqual([
        `--radius-${step}: var(--ds-radius-${step});`,
      ]);
    }
    expect(declared(':root', 'shadow-1')).toEqual(['--shadow-1: var(--ds-shadow-xs);']);
    expect(declared(':root', 'shadow-2')).toEqual(['--shadow-2: var(--ds-shadow-md);']);
    expect(declared(':root', 'shadow-3')).toEqual(['--shadow-3: var(--ds-shadow-lg);']);
    expect(declared(':root', 'font-heading')).toEqual(['--font-heading: var(--ds-font-heading);']);
  });

  it('gives dark roles only to the console, under an opt-in data-theme (R2-65, Q4)', () => {
    const root = block(':root');
    expect(root).not.toContain('color-scheme');
    expect(css).toContain(
      ":root[data-surface='console'][data-theme='dark'] {\n  color-scheme: dark;",
    );
    expect(css).toContain(
      "@media (prefers-color-scheme: dark) {\n  :root[data-surface='console'][data-theme='system'] {\n    color-scheme: dark;",
    );
    expect(css).not.toMatch(/^:root\[data-theme/m);
    expect(css).toContain('prefers-reduced-motion');
  });
});

describe('the runtime theme (R2-75, ADR-0025 Q5)', () => {
  it('rewrites the site palette and roles only, outranking the build', () => {
    const theme = buildTheme({
      ...brand.theme,
      colors: { ...brand.theme.colors, primary: '#7a2e8e' },
    });
    expect(theme.startsWith(":root:root:not([data-surface='console']) {")).toBe(true);
    expect(theme).toContain('--ds-brand: #7a2e8e;');
    expect(theme).not.toContain('--color-');
    // The shipped seeds give exactly the build's site colours.
    const site = block(':root');
    for (const line of buildTheme(brand.theme)
      .split('\n')
      .filter((l) => l.startsWith('  --'))) {
      expect(site).toContain(line);
    }
  });

  it('gives an app no theme for the shipped colours, or for colours the rule refuses', () => {
    expect(themeCssFor(brand)).toBeNull();
    expect(themeCssFor(brandWith(brand, { 'brand.theme.colors.secondary': '#ff5a36' }))).toBeNull();
    const recoloured = brandWith(brand, { 'brand.theme.colors.surface': '#fff7f2' });
    expect(themeCssFor(recoloured)).toContain('--ds-surface-sunken: #fff7f2;');
  });
});

describe('the other outputs', () => {
  it('Tailwind: our roles and palette only, each a variable', () => {
    const tailwind = toTailwind();
    expect(tailwind).toContain('@theme {\n  --color-*: initial;\n  --shadow-*: initial;\n}');
    for (const role of ROLES) expect(tailwind).toContain(`  --color-${role}: var(--ds-${role});`);
    expect(tailwind).toContain('  --color-secondary-500: var(--ds-secondary-500);');
    expect(tailwind).toContain('  --radius-control: var(--ds-radius-control);');
    expect(tailwind).toContain('  --shadow-raised: var(--ds-shadow-sm);');
    expect(tailwind).toContain('  --color-focus-ring: var(--ds-focus-ring);');
    expect(tailwind).toContain('  --text-sm: var(--ds-text-sm);');
    expect(tailwind).toContain('  --text-sm--line-height: var(--ds-leading-sm);');
    expect(tailwind).toContain('  --font-heading: var(--ds-font-heading);');
    expect(tailwind).not.toMatch(/#[0-9a-f]{6}(?!;)|oklch/);
  });

  it('print: literal values only, for a deployment’s colours too', () => {
    const print = printFor(brand.theme);
    expect(JSON.stringify(print)).not.toMatch(/var\(|url\(/);
    expect(print.colour.brand).toBe('#1f5f8b');
    expect(print.font.body).toBe(`'${brand.theme.fonts.sans}', Arial, sans-serif`);
    expect(print.font.heading).toBe(`'${brand.theme.fonts.heading}', Arial, sans-serif`);
    const renamed = brandWith(brand, { 'brand.theme.colors.primary': '#7a2e8e' });
    expect(printFor(renamed.theme).colour.brand).toBe('#7a2e8e');
  });

  it('DTCG: typed colours, dimensions and shadows', () => {
    const doc = JSON.parse(toDtcg(tokens)) as {
      site: { role: Record<string, { $type: string; $value: { hex: string } }> };
      console: { dark: { role: Record<string, unknown> }; radius: { lg: { $value: unknown } } };
    };
    expect(doc.site.role.brand).toMatchObject({ $type: 'color', $value: { hex: '#1f5f8b' } });
    expect(Object.keys(doc.console.dark.role)).toEqual([...ROLES]);
    expect(doc.console.radius.lg.$value).toEqual({ value: 0.375, unit: 'rem' });
    expect(shadowToken(SHADOWS.sm)).toEqual({
      $type: 'shadow',
      $value: [
        {
          color: { colorSpace: 'srgb', components: [0, 0, 0], alpha: 0.1 },
          offsetX: { value: 0, unit: 'px' },
          offsetY: { value: 1, unit: 'px' },
          blur: { value: 3, unit: 'px' },
          spread: { value: 0, unit: 'px' },
          inset: false,
        },
        {
          color: { colorSpace: 'srgb', components: [0, 0, 0], alpha: 0.1 },
          offsetX: { value: 0, unit: 'px' },
          offsetY: { value: 1, unit: 'px' },
          blur: { value: 2, unit: 'px' },
          spread: { value: -1, unit: 'px' },
          inset: false,
        },
      ],
    });
    expect(() => shadowToken('0 1px red')).toThrow('Not a seed shadow');
  });
});
