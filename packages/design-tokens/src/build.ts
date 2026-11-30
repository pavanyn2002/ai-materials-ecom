// Seeds to tokens (plan §5.9, ADR-0025 D3). Three tiers: each seed's anchored 11-step scale (the
// palette), the semantic roles (from @brand/config, which also refuses runtime colours that would
// break them), and component tokens (radius, shadow, motion; no glass since TB-02). Two surfaces
// share the role names: `site` (web, Pro, Seller Hub) and `console` (Ops), and the console alone
// has a dark map.
// Every value is a `--ds-*` custom property; the names the apps' CSS already uses are aliases of
// them. Pure and deterministic: the same seeds always give the same output.
import {
  anchorStep,
  COLOUR_SEEDS,
  colourRoles,
  darkColourRoles,
  ROLES,
  SCALE_STEPS,
  scaleFor,
  SHADOW_STEPS,
  type BrandConfig,
  type ColourRoles,
  type ColourSeed,
  type Step,
} from '@brand/config';

export type Theme = BrandConfig['theme'];
/** One surface's seeds: the console's shape, which the site's top level shares. */
export type SurfaceSeeds = Theme['console'];
export type Surface = 'site' | 'console';
export type ShadowStep = (typeof SHADOW_STEPS)[number];
export type RadiusStep = 'base' | 'sm' | 'md' | 'lg' | 'xl' | 'control' | 'container';
export type FontRole = 'sans' | 'heading' | 'mono';
export type TextStep = (typeof TEXT_STEPS)[number][0];

/**
 * A font stack: the faces the apps load, each under its next/font variable `--font-face-<slot>`
 * with the family's own name as the fallback (Storybook, emails, PDFs with installed fonts), then
 * the system fallbacks.
 */
export interface FontStack {
  faces: readonly { slot: string; family: string }[];
  fallback: readonly string[];
}

/**
 * Tailwind 4's type scale (ADR-0025 D1): size and line height. Tokens of
 * their own (`--ds-text-*`), so Tailwind's `text-*` utilities never read a `--text-*` variable,
 * which the legacy CSS names differently (`--text-md`, a 13px `--text-sm` before TF-UI-02 (c)).
 */
export const TEXT_STEPS = [
  ['xs', '0.75rem', 'calc(1 / 0.75)'],
  ['sm', '0.875rem', 'calc(1.25 / 0.875)'],
  ['base', '1rem', 'calc(1.5 / 1)'],
  ['lg', '1.125rem', 'calc(1.75 / 1.125)'],
  ['xl', '1.25rem', 'calc(1.75 / 1.25)'],
  ['2xl', '1.5rem', 'calc(2 / 1.5)'],
  ['3xl', '1.875rem', 'calc(2.25 / 1.875)'],
  ['4xl', '2.25rem', 'calc(2.5 / 2.25)'],
] as const;

/**
 * The faces for the scripts the apps' languages need beside Latin (Hindi and Kannada, R3-34),
 * after the brand's own face in the text and heading stacks: the brand's faces carry Latin only,
 * and these carry their script only (ADR-0025 D6), so English pages never download them.
 */
export const SCRIPT_FACES = [
  { slot: 'devanagari', family: 'Noto Sans Devanagari' },
  { slot: 'kannada', family: 'Noto Sans Kannada' },
] as const;

export interface SurfaceTokens {
  /** Each seed's anchored scale: the seed itself stands at its nearest step. */
  palette: Record<ColourSeed, Record<Step, string>>;
  /** The step each seed stands at. */
  anchors: Record<ColourSeed, Step>;
  roles: ColourRoles;
  /** The opt-in dark roles (console only, ADR-0025 Q4). */
  dark: ColourRoles | null;
  radius: Record<RadiusStep, string>;
  shadow: Record<ShadowStep, string>;
}

export interface Tokens {
  surfaces: Record<Surface, SurfaceTokens>;
  font: Record<FontRole, FontStack>;
  /** The type scale: each step's size and line height. */
  text: Record<TextStep, { size: string; leading: string }>;
  /** The focus ring (ADR-0025 D7): 3px of the focus colour at 75%, which keeps 3:1 on the page. */
  focusRing: { colour: string; width: string };
  motion: {
    fast: string;
    normal: string;
    spring: string;
    'ease-out': string;
    'ease-spring': string;
  };
  /** The non-colour names the apps' CSS used before ADR-0025, repointed at the tokens. */
  legacy: Record<'space' | 'radius' | 'text' | 'shadow' | 'motion', Record<string, string>>;
}

const SANS_FALLBACK = ['system-ui', '-apple-system', 'Segoe UI', 'sans-serif'];
const MONO_FALLBACK = ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'];

/**
 * A role's stack. A role whose family is the text face's (headings in the text face, TB-02) names
 * the text face's variable, so the apps load one set of files for both.
 */
const fontStack = (
  role: FontRole,
  family: string,
  scripts: FontStack['faces'],
  fallback: string[],
  sansFamily: string,
): FontStack => ({
  faces: [{ slot: role !== 'sans' && family === sansFamily ? 'sans' : role, family }, ...scripts],
  fallback,
});

/** The focus ring's share of the focus colour, composited over the page or a card. */
export const FOCUS_RING_PERCENT = 75;

/** A rem length, with float noise removed: `0.6250rem` is `0.625rem`. */
const rem = (value: number) => `${Number(Math.max(0, value).toFixed(4))}rem`;

/**
 * Radius steps from the seed (shadcn's derivation): sm, md and xl
 * are 4px less, 2px less and 4px more than the base; controls take md and containers xl.
 */
function radiusFor(base: string): Record<RadiusStep, string> {
  const r = Number.parseFloat(base);
  const steps = {
    base: rem(r),
    sm: rem(r - 0.25),
    md: rem(r - 0.125),
    lg: rem(r),
    xl: rem(r + 0.25),
  };
  return { ...steps, control: steps.md, container: steps.xl };
}

const paletteFor = (colors: SurfaceSeeds['colors']) =>
  Object.fromEntries(COLOUR_SEEDS.map((name) => [name, scaleFor(colors[name])])) as Record<
    ColourSeed,
    Record<Step, string>
  >;

function surfaceTokens(seeds: SurfaceSeeds, withDark: boolean): SurfaceTokens {
  return {
    palette: paletteFor(seeds.colors),
    anchors: Object.fromEntries(
      COLOUR_SEEDS.map((name) => [name, anchorStep(seeds.colors[name])]),
    ) as Record<ColourSeed, Step>,
    roles: colourRoles(seeds).roles,
    dark: withDark ? darkColourRoles(seeds).roles : null,
    radius: radiusFor(seeds.shape.radius),
    shadow: { ...seeds.shape.shadows },
  };
}

const siteSeeds = (theme: Theme): SurfaceSeeds => ({
  colors: theme.colors,
  paper: theme.paper,
  surface: theme.surface,
  ink: theme.ink,
  shape: theme.shape,
});

export function buildTokens(theme: Theme): Tokens {
  return {
    surfaces: {
      site: surfaceTokens(siteSeeds(theme), false),
      console: surfaceTokens(theme.console, true),
    },
    font: {
      sans: fontStack('sans', theme.fonts.sans, SCRIPT_FACES, SANS_FALLBACK, theme.fonts.sans),
      heading: fontStack(
        'heading',
        theme.fonts.heading,
        SCRIPT_FACES,
        SANS_FALLBACK,
        theme.fonts.sans,
      ),
      mono: fontStack('mono', theme.fonts.mono, [], MONO_FALLBACK, theme.fonts.sans),
    },
    text: Object.fromEntries(
      TEXT_STEPS.map(([step, size, leading]) => [step, { size, leading }]),
    ) as Tokens['text'],
    focusRing: {
      colour: `color-mix(in srgb, var(--ds-focus) ${FOCUS_RING_PERCENT}%, transparent)`,
      width: '3px',
    },
    motion: {
      fast: '120ms',
      normal: '200ms',
      spring: '900ms',
      'ease-out': 'cubic-bezier(0.16, 1, 0.3, 1)',
      'ease-spring': 'cubic-bezier(0.22, 1.25, 0.32, 1)',
    },
    legacy: {
      space: {
        '1': '0.25rem',
        '2': '0.5rem',
        '3': '0.75rem',
        '4': '1rem',
        '5': '1.25rem',
        '6': '1.5rem',
        '8': '2rem',
        '10': '2.5rem',
        '12': '3rem',
        '16': '4rem',
      },
      // TF-UI-02 (c): the legacy steps take the surface's radius, the type steps (13px small text
      // becomes 14px, 26px becomes 24px) and its shadows, so @brand/ui and the apps' CSS take the
      // current shape and type with no edit to them.
      radius: {
        sm: 'var(--ds-radius-sm)',
        md: 'var(--ds-radius-md)',
        lg: 'var(--ds-radius-lg)',
        pill: '999px',
      },
      text: {
        xs: 'var(--ds-text-xs)',
        sm: 'var(--ds-text-sm)',
        md: 'var(--ds-text-sm)',
        lg: 'var(--ds-text-base)',
        xl: 'var(--ds-text-xl)',
        '2xl': 'var(--ds-text-2xl)',
        display: 'clamp(1.75rem, 1.2rem + 1.8vw, 2.5rem)',
      },
      shadow: {
        1: 'var(--ds-shadow-xs)',
        2: 'var(--ds-shadow-md)',
        3: 'var(--ds-shadow-lg)',
      },
      motion: {
        fast: 'var(--ds-motion-fast)',
        normal: 'var(--ds-motion-normal)',
        'ease-out': 'var(--ds-ease-out)',
      },
    },
  };
}

const decl = (indent: string, name: string, value: string) => `${indent}--${name}: ${value};`;

/** A surface's palette and roles: what a runtime colour change rewrites. */
function colourLines(surface: Pick<SurfaceTokens, 'palette' | 'roles'>, indent: string): string[] {
  return [
    ...COLOUR_SEEDS.flatMap((name) =>
      SCALE_STEPS.map(([step]) => decl(indent, `ds-${name}-${step}`, surface.palette[name][step])),
    ),
    ...ROLES.map((role) => decl(indent, `ds-${role}`, surface.roles[role])),
  ];
}

function surfaceLines(surface: SurfaceTokens, indent: string): string[] {
  return [
    ...colourLines(surface, indent),
    ...Object.entries(surface.radius).map(([step, v]) =>
      decl(indent, step === 'base' ? 'ds-radius' : `ds-radius-${step}`, v),
    ),
    ...SHADOW_STEPS.map((step) => decl(indent, `ds-shadow-${step}`, surface.shadow[step])),
  ];
}

const roleLines = (roles: ColourRoles, indent: string) => [
  `${indent}color-scheme: dark;`,
  ...ROLES.map((role) => decl(indent, `ds-${role}`, roles[role])),
];

/** The six seeds the apps' CSS knew before ADR-0025, whose scales keep their names. */
const LEGACY_SEEDS = ['primary', 'neutral', 'success', 'warning', 'danger', 'clay'] as const;

/** Today's colour names (ADR-0014) as aliases of the roles, so legacy CSS takes the new look. */
const LEGACY_ROLES: Record<string, string> = {
  bg: 'page',
  paper: 'page',
  surface: 'surface',
  'surface-sunken': 'surface-sunken',
  border: 'border',
  'border-strong': 'border-strong',
  text: 'ink',
  'text-muted': 'ink-muted',
  'text-subtle': 'ink-subtle',
  accent: 'brand',
  'accent-hover': 'brand-hover',
  'accent-soft': 'brand-soft',
  'on-accent': 'on-brand',
  focus: 'focus',
  // Clay and danger were bare seeds; clay is drawn as text and lines, danger as a fill.
  clay: 'clay',
  danger: 'danger',
  'danger-hover': 'danger-hover',
  ...Object.fromEntries(
    ['success', 'warning', 'danger', 'info'].flatMap((status) =>
      ['fg', 'bg', 'border'].map((part) => [`${status}-${part}`, `${status}-${part}`]),
    ),
  ),
};

function legacyLines(tokens: Tokens, indent: string): string[] {
  const site = tokens.surfaces.site;
  const lines = [
    ...LEGACY_SEEDS.flatMap((name) =>
      SCALE_STEPS.map(([step]) =>
        decl(indent, `color-${name}-${step}`, `var(--ds-${name}-${step})`),
      ),
    ),
    // The other bare seeds name the step the shipped seed stands at.
    ...(['primary', 'neutral', 'success', 'warning'] as const).map((name) =>
      decl(indent, `color-${name}`, `var(--ds-${name}-${site.anchors[name]})`),
    ),
    ...Object.entries(LEGACY_ROLES).map(([legacy, role]) =>
      decl(indent, `color-${legacy}`, `var(--ds-${role})`),
    ),
    decl(indent, 'font-sans', 'var(--ds-font-sans)'),
    decl(indent, 'font-heading', 'var(--ds-font-heading)'),
    decl(indent, 'font-mono', 'var(--ds-font-mono)'),
  ];
  for (const [group, values] of Object.entries(tokens.legacy)) {
    for (const [key, value] of Object.entries(values))
      lines.push(decl(indent, `${group}-${key}`, value));
  }
  return lines;
}

/** A stack as CSS: each loaded face's variable, falling back to the family by name. */
export const fontCss = (stack: FontStack): string =>
  [
    ...stack.faces.map(({ slot, family }) => `var(--font-face-${slot}, '${family}')`),
    ...stack.fallback,
  ].join(', ');

const SITE = ':root';
const CONSOLE = ":root[data-surface='console']";

/**
 * The tokens as CSS custom properties. `site` is the plain `:root`; Ops' root says
 * `data-surface="console"` (on `<html>`, where the aliases are declared). The console's dark map
 * applies only under `data-theme="dark"`, or `data-theme="system"` on a device that prefers dark,
 * so an app that never sets the attribute looks exactly as before (R2-65).
 */
export function toCss(tokens: Tokens): string {
  const { site, console: ops } = tokens.surfaces;
  const shared = [
    ...(['sans', 'heading', 'mono'] as const).map((role) =>
      decl('  ', `ds-font-${role}`, fontCss(tokens.font[role])),
    ),
    ...Object.entries(tokens.text).flatMap(([step, { size, leading }]) => [
      decl('  ', `ds-text-${step}`, size),
      decl('  ', `ds-leading-${step}`, leading),
    ]),
    decl('  ', 'ds-focus-ring', tokens.focusRing.colour),
    decl('  ', 'ds-focus-ring-width', tokens.focusRing.width),
    ...Object.entries(tokens.motion).map(([k, v]) =>
      decl('  ', k.startsWith('ease') ? `ds-${k}` : `ds-motion-${k}`, v),
    ),
  ];
  return [
    '/* Generated by `pnpm tokens:build` from brand.config.ts theme seeds. Do not edit. */',
    `${SITE} {`,
    ...surfaceLines(site, '  '),
    ...shared,
    '  /* The names the apps used before ADR-0025, as aliases. */',
    ...legacyLines(tokens, '  '),
    '}',
    '',
    `${CONSOLE} {`,
    ...surfaceLines(ops, '  '),
    '}',
    '',
    `${CONSOLE}[data-theme='dark'] {`,
    ...roleLines(ops.dark!, '  '),
    '}',
    '',
    '@media (prefers-color-scheme: dark) {',
    `  ${CONSOLE}[data-theme='system'] {`,
    ...roleLines(ops.dark!, '    '),
    '  }',
    '}',
    '',
    '@media (prefers-reduced-motion: reduce) {',
    `  ${SITE} {`,
    '    --ds-motion-fast: 0ms;',
    '    --ds-motion-normal: 0ms;',
    '    --ds-motion-spring: 0ms;',
    '  }',
    '}',
    '',
  ].join('\n');
}

/**
 * The site colours a deployment set in the Settings console (configuration.md §6, R2-75), as CSS
 * the apps put in their root layout: the palette and the roles, derived as the build derives them.
 * `:root:root` outranks the build's `:root`, so stylesheet order does not matter, and the console
 * surface is left alone: Ops' colours are fixed (ADR-0025 Q5).
 */
export function buildTheme(theme: Pick<Theme, 'colors' | 'paper' | 'surface' | 'ink'>): string {
  const seeds = {
    colors: theme.colors,
    paper: theme.paper,
    surface: theme.surface,
    ink: theme.ink,
  };
  const lines = colourLines(
    { palette: paletteFor(seeds.colors), roles: colourRoles(seeds).roles },
    '  ',
  );
  return [`:root:root:not([data-surface='console']) {`, ...lines, '}'].join('\n');
}

/** The tokens as a typed TS module, for code that needs values (charts, canvas, tests). */
export function toTs(tokens: Tokens): string {
  return [
    '// Generated by `pnpm tokens:build` from brand.config.ts theme seeds. Do not edit.',
    `export const theme = ${JSON.stringify(tokens, null, 2)} as const;`,
    '',
  ].join('\n');
}
