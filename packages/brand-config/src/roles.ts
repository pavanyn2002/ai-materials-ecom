// The colour roles a surface's seeds give (ADR-0025 D3, tier 2), and the contrast rule for them.
// Each role is a literal `#rrggbb`, so the build, the runtime theme, emails and this rule all see
// the same values. Where a seed cannot carry AA text as it is, the role is a shade of it, 1% at a
// time (Q2): `#ED3F27` takes white text as `#DA3A24`, and `#667781` reads on the cream as
// `#657680`. A deployment's colours go through the same derivation, and the Settings console
// refuses a colour the apps would have to change by more than `MAX_SHADE` percent (Q5). Pure.
import {
  AA_LARGE,
  AA_TEXT,
  awayFrom,
  contrast,
  fillFor,
  hoverOf,
  normalHex,
  scaleFor,
  shadeFor,
  tone,
  WHITE,
  type Shade,
  type Step,
} from './colour';

export const COLOUR_SEEDS = [
  'primary',
  'secondary',
  'tertiary',
  'neutral',
  'success',
  'warning',
  'danger',
  'clay',
] as const;
export type ColourSeed = (typeof COLOUR_SEEDS)[number];

/** The colour seeds of one surface (`site` or `console`). */
export interface SurfaceColourSeeds {
  colors: Readonly<Record<ColourSeed, string>>;
  /** The page. */
  paper: string;
  /** Panels and wells that sit on the page (role `surface-sunken`); cards stay white. */
  surface: string;
  /** The text greys: body, secondary and meta text. */
  ink: Readonly<{ body: string; muted: string; subtle: string }>;
}

/** Fills that carry text, and the seed each comes from. */
const ACCENTS = [
  ['brand', 'primary'],
  ['signal', 'secondary'],
  ['highlight', 'tertiary'],
] as const;
/** Status text, tints and borders, and the seed each comes from (info is the brand's hue). */
const STATUSES = [
  ['success', 'success'],
  ['warning', 'warning'],
  ['danger', 'danger'],
  ['info', 'primary'],
] as const;

type Accent = (typeof ACCENTS)[number][0];
type Status = (typeof STATUSES)[number][0];
type Fill = Accent | 'danger';

export type Role =
  | 'page'
  | 'surface'
  | 'surface-sunken'
  | 'border'
  | 'border-strong'
  | 'ink'
  | 'ink-muted'
  | 'ink-subtle'
  | Fill
  | `on-${Fill}`
  | `${Fill}-hover`
  | `${Accent}-${'soft' | 'ink'}`
  | 'focus'
  | 'clay'
  | `${Status}-${'fg' | 'bg' | 'border'}`;

/** Every role, in the order the outputs list them. */
export const ROLES: readonly Role[] = [
  'page',
  'surface',
  'surface-sunken',
  'border',
  'border-strong',
  'ink',
  'ink-muted',
  'ink-subtle',
  ...ACCENTS.flatMap(([name]) => [
    name,
    `on-${name}` as const,
    `${name}-hover` as const,
    `${name}-soft` as const,
    `${name}-ink` as const,
  ]),
  'danger',
  'on-danger',
  'danger-hover',
  'focus',
  'clay',
  ...STATUSES.flatMap(([name]) => [
    `${name}-fg` as const,
    `${name}-bg` as const,
    `${name}-border` as const,
  ]),
];

export type ColourRoles = Readonly<Record<Role, string>>;

/** Where a role's colour comes from in the seeds. */
export type SeedPath = `colors.${ColourSeed}` | `ink.${'body' | 'muted' | 'subtle'}`;

export interface RoleShade extends Shade {
  role: Role;
  seed: SeedPath;
  /** The seed's own look (a fill or a text grey), so it may move at most `MAX_SHADE` percent. */
  capped: boolean;
}

/** How far the apps may move a colour that is the seed's own look (Q2: 8% for `#ED3F27`). */
export const MAX_SHADE = 10;

/** A text role and the background it is declared on, with the ratio it must reach. */
export interface ContrastPair {
  text: Role;
  on: Role;
  min: number;
}

const GROUNDS: readonly Role[] = ['page', 'surface', 'surface-sunken'];
const pairs = (texts: readonly Role[], grounds: readonly Role[], min = AA_TEXT): ContrastPair[] =>
  texts.flatMap((text) => grounds.map((on) => ({ text, on, min })));

/**
 * Every text and background pair the roles promise (WCAG 1.4.3, 1.4.11), in light and dark: the
 * tests check them and the derivation shades toward them. `ink-subtle` (meta text) is declared on
 * the page and cards only: Q2's `#657680` is AA on the cream page, not on the darker sunken
 * surface, where meta text takes `ink-muted`.
 */
export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  ...pairs(['ink', 'ink-muted'], GROUNDS),
  ...pairs(['ink-subtle'], ['page', 'surface']),
  ...ACCENTS.flatMap(([name]) => [
    ...pairs([`on-${name}`], [name, `${name}-hover`]),
    ...pairs([`${name}-ink`, 'ink'], [`${name}-soft`]),
    ...pairs([`${name}-ink`], GROUNDS),
  ]),
  ...pairs(['on-danger'], ['danger', 'danger-hover']),
  ...pairs(['clay'], GROUNDS),
  ...STATUSES.flatMap(([name]) => pairs([`${name}-fg`], [`${name}-bg`, ...GROUNDS])),
  ...pairs(['focus'], GROUNDS, AA_LARGE),
];

/** The declared pairs that fall short, as `text on background: ratio`. */
export function pairProblems(
  roles: ColourRoles,
  declared: readonly ContrastPair[] = CONTRAST_PAIRS,
): string[] {
  return declared.flatMap(({ text, on, min }) => {
    const ratio = contrast(roles[text], roles[on]);
    return ratio >= min
      ? []
      : [`${text} ${roles[text]} on ${on} ${roles[on]}: ${ratio.toFixed(2)}:1, needs ${min}:1`];
  });
}

/** What differs between the light map and the dark one. */
interface Mode {
  page: string;
  surface: string;
  sunken: string;
  /** The dark text a fill takes when white does not read on it. */
  darkText: (ink: string) => string;
  /** Where fills and coloured text start: the seed (light) or a scale step (dark). */
  fillBase: (seed: string, scale: Record<Step, string>) => string;
  textBase: (seed: string, scale: Record<Step, string>) => string;
  soft: Step;
  statusBg: Step;
  statusBorder: Step;
  border: readonly [Step, Step];
  inks: (
    seeds: SurfaceColourSeeds,
    neutral: Record<Step, string>,
  ) => readonly [string, string, string];
}

const light = (seeds: SurfaceColourSeeds): Mode => ({
  page: normalHex(seeds.paper),
  surface: WHITE,
  sunken: normalHex(seeds.surface),
  darkText: (ink) => ink,
  fillBase: (seed) => seed,
  textBase: (seed) => seed,
  soft: 50,
  statusBg: 50,
  statusBorder: 300,
  border: [200, 300],
  inks: ({ ink }) => [ink.body, ink.muted, ink.subtle],
});

/** Dark (the console's opt-in theme, Q4; R2-65): deep neutral grounds, light text, lifted fills. */
const dark = (seeds: SurfaceColourSeeds): Mode => {
  const ground = (lightness: number, keep: number) => tone(seeds.colors.neutral, lightness, keep);
  const page = ground(0.16, 0.5);
  return {
    page,
    surface: ground(0.21, 0.55),
    sunken: ground(0.18, 0.5),
    darkText: () => page,
    fillBase: (_, scale) => scale[400],
    textBase: (_, scale) => scale[300],
    soft: 900,
    statusBg: 950,
    statusBorder: 700,
    border: [800, 700],
    inks: (_, neutral) => [neutral[50], neutral[300], neutral[400]],
  };
};

export interface DerivedRoles {
  roles: ColourRoles;
  /** How far each shaded role moved from where it started. */
  shades: readonly RoleShade[];
}

function derive(seeds: SurfaceColourSeeds, mode: Mode): DerivedRoles {
  const shades: RoleShade[] = [];
  const keep = (role: Role, seed: SeedPath, shade: Shade, capped: boolean) => {
    shades.push({ ...shade, role, seed, capped });
    return shade.hex;
  };
  const grounds = [mode.page, mode.surface, mode.sunken];
  const away = awayFrom(mode.page);
  const text = (role: Role, seed: SeedPath, from: string, against: string[], capped = false) =>
    keep(role, seed, shadeFor(from, against, AA_TEXT, away), capped);
  const scales = Object.fromEntries(
    COLOUR_SEEDS.map((name) => [name, scaleFor(seeds.colors[name])]),
  ) as Record<ColourSeed, Record<Step, string>>;
  const [body, muted, subtle] = mode.inks(seeds, scales.neutral);
  const ink = text('ink', 'ink.body', body, grounds, true);

  const fill = (role: Fill, seed: ColourSeed): [Role, string][] => {
    const base = mode.fillBase(seeds.colors[seed], scales[seed]);
    const { fill: shade, on } = fillFor(base, mode.darkText(ink));
    const hex = keep(role, `colors.${seed}`, shade, true);
    return [
      [role, hex],
      [`on-${role}`, on],
      [`${role}-hover`, hoverOf(hex, on)],
    ];
  };
  const accents = ACCENTS.flatMap(([role, seed]): [Role, string][] => {
    const soft = scales[seed][mode.soft];
    const from = mode.textBase(seeds.colors[seed], scales[seed]);
    const coloured = text(`${role}-ink`, `colors.${seed}`, from, [...grounds, soft]);
    return [...fill(role, seed), [`${role}-soft`, soft], [`${role}-ink`, coloured]];
  });
  const statuses = STATUSES.flatMap(([role, seed]): [Role, string][] => {
    const bg = scales[seed][mode.statusBg];
    const from = mode.textBase(seeds.colors[seed], scales[seed]);
    return [
      [`${role}-fg`, text(`${role}-fg`, `colors.${seed}`, from, [bg, ...grounds])],
      [`${role}-bg`, bg],
      [`${role}-border`, scales[seed][mode.statusBorder]],
    ];
  });
  const clay = text('clay', 'colors.clay', mode.textBase(seeds.colors.clay, scales.clay), grounds);
  const found = new Map<Role, string>([
    ['page', mode.page],
    ['surface', mode.surface],
    ['surface-sunken', mode.sunken],
    ['border', scales.neutral[mode.border[0]]],
    ['border-strong', scales.neutral[mode.border[1]]],
    ['ink', ink],
    ['ink-muted', text('ink-muted', 'ink.muted', muted, grounds, true)],
    ['ink-subtle', text('ink-subtle', 'ink.subtle', subtle, [mode.page, mode.surface], true)],
    ...accents,
    ...fill('danger', 'danger'),
    ['clay', clay],
    ...statuses,
  ]);
  // The focus ring is the brand's text colour: AA on every ground, so well past 3:1.
  found.set('focus', found.get('brand-ink')!);
  return {
    roles: Object.fromEntries(ROLES.map((role) => [role, found.get(role)!])) as ColourRoles,
    shades,
  };
}

/** The light roles of a surface, and how far each seed was moved to reach them. */
export const colourRoles = (seeds: SurfaceColourSeeds): DerivedRoles => derive(seeds, light(seeds));

/** The dark roles (the console's opt-in theme, Q4), derived from the same seeds. */
export const darkColourRoles = (seeds: SurfaceColourSeeds): DerivedRoles =>
  derive(seeds, dark(seeds));

/** A seed the rule refuses, and why. `paper` and `surface` name the page colours. */
export interface ColourProblem {
  seed: `colors.${ColourSeed}` | 'paper' | 'surface';
  message: string;
}

type Ground = readonly ['paper' | 'surface', string];

/** A text grey that fails is the page colour's doing: name the ground it fails on. */
function groundProblems(grey: string, grounds: readonly Ground[]): ColourProblem[] {
  return grounds.flatMap(([seed, ground]) => {
    const alone = shadeFor(grey, [ground], AA_TEXT, awayFrom(ground));
    if (alone.reached && alone.steps <= MAX_SHADE) return [];
    return [
      {
        seed,
        message: alone.reached
          ? `${ground} leaves the text grey ${normalHex(grey)} short of ${AA_TEXT}:1: the apps would have to change the grey by ${alone.steps}%, and change a colour by at most ${MAX_SHADE}%. Choose a lighter colour.`
          : `no text colour reaches ${AA_TEXT}:1 on ${ground}. Choose a lighter colour.`,
      },
    ];
  });
}

/**
 * Why these seeds do not make an accessible theme (ADR-0025 D3, Q5); empty when they do. A fill or
 * a text grey the apps would have to move by more than `MAX_SHADE` percent is refused, since the
 * deployment would not get the colour it picked. Colours drawn in a seed's hue for text
 * (`brand-ink`, status text, clay) move as far as they must and are never refused for it.
 */
export function colourProblems(seeds: SurfaceColourSeeds): ColourProblem[] {
  const { roles, shades } = colourRoles(seeds);
  const paper: Ground = ['paper', normalHex(seeds.paper)];
  const surface: Ground = ['surface', normalHex(seeds.surface)];
  const problems = shades.flatMap((shade): ColourProblem[] => {
    if (shade.seed.startsWith('ink.')) {
      const grey = seeds.ink[shade.seed.slice('ink.'.length) as keyof SurfaceColourSeeds['ink']];
      const moved = shade.steps > MAX_SHADE || !shade.reached;
      return moved
        ? groundProblems(grey, shade.role === 'ink-subtle' ? [paper] : [paper, surface])
        : [];
    }
    if (!shade.reached) {
      const message = `no text colour reaches ${AA_TEXT}:1 on both the paper and the surface. Choose page colours closer in lightness.`;
      return [
        { seed: 'paper', message },
        { seed: 'surface', message },
      ];
    }
    if (!shade.capped || shade.steps <= MAX_SHADE) return [];
    const seed = shade.seed as `colors.${ColourSeed}`;
    const original = normalHex(seeds.colors[seed.slice('colors.'.length) as ColourSeed]);
    const on = roles[`on-${shade.role as Fill}` as const];
    const white = on === WHITE;
    return [
      {
        seed,
        message: `${original} gives its ${white ? 'white' : 'dark'} text ${contrast(original, on).toFixed(2)}:1; the apps would make it ${shade.steps}% ${white ? 'darker' : 'lighter'} to reach ${AA_TEXT}:1, and change a colour by at most ${MAX_SHADE}%. Choose a ${white ? 'darker' : 'lighter'} colour.`,
      },
    ];
  });
  const unique = new Map(problems.map((p) => [`${p.seed} ${p.message}`, p]));
  return [...unique.values()];
}
