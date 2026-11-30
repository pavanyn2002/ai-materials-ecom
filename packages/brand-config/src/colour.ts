// Colour maths for the brand's seeds (ADR-0025 D3): WCAG 2 contrast, the shades the apps may use so
// that text on or in a colour reaches AA, and OKLCH for the anchored token scales. It lives here,
// beside the seeds, because the rule that refuses runtime colours (`colourProblems`) needs the same
// maths as the token build, and @brand/tokens depends on this package, not the other way round.
// Pure and deterministic: every result is a lowercase `#rrggbb`.

export type Rgb = readonly [number, number, number];

export const WHITE = '#ffffff';
export const BLACK = '#000000';

/** WCAG 1.4.3: normal text. */
export const AA_TEXT = 4.5;
/** WCAG 1.4.3 large text and 1.4.11 user-interface boundaries (the focus ring). */
export const AA_LARGE = 3;

const channel = (value: number) => Math.min(255, Math.max(0, Math.round(value)));

export function rgbOf(hex: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;
}

export const hexOf = (rgb: Rgb): string =>
  `#${rgb.map((c) => channel(c).toString(16).padStart(2, '0')).join('')}`;

/** A seed as the build writes it: lowercase `#rrggbb`. */
export const normalHex = (hex: string): string => hexOf(rgbOf(hex));

const linear = (value: number) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** WCAG 2 relative luminance. */
export function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map(linear) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio, 1 to 21, whichever colour is lighter. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * `hex` moved toward `target` by `percent` of the way, channel by channel in sRGB and rounded.
 * Toward black this is the channels scaled by (100 - percent) / 100: the derivation of Q2's AA
 * shades (`#ED3F27` 8% darker is `#DA3A24`; `#667781` 1% darker is `#657680`).
 */
export function mix(hex: string, target: string, percent: number): string {
  const from = rgbOf(hex);
  const to = rgbOf(target);
  return hexOf(from.map((c, i) => c + ((to[i]! - c) * percent) / 100) as unknown as Rgb);
}

export interface Shade {
  /** The colour used: `hex` itself when it already reaches the ratio. */
  hex: string;
  /** How far it was moved toward its target, in whole percent (0 when unchanged). */
  steps: number;
  /** False when even the target colour does not reach the ratio (`hex` is then the target). */
  reached: boolean;
}

/**
 * The least shade of `hex` toward `target` (1% steps) that reaches `min` against every colour in
 * `against`. A text colour moves away from its backgrounds; a fill moves away from its text.
 */
export function shadeFor(
  hex: string,
  against: readonly string[],
  min: number,
  target: string,
): Shade {
  for (let steps = 0; steps <= 100; steps += 1) {
    const candidate = mix(hex, target, steps);
    if (against.every((other) => contrast(candidate, other) >= min)) {
      return { hex: candidate, steps, reached: true };
    }
  }
  return { hex: normalHex(target), steps: 100, reached: false };
}

/** Darker on a light background, lighter on a dark one: the way text gains contrast. */
export const awayFrom = (background: string): string =>
  luminance(background) > 0.18 ? BLACK : WHITE;

/**
 * A fill and the text on it. White text stays white on any colour it already reads on at large
 * size (3:1), and the fill darkens until white reaches 4.5:1 (Q2: white on `#ED3F27` becomes white
 * on `#DA3A24`); a lighter colour takes the dark text and lightens if it must.
 */
export function fillFor(seed: string, darkText: string): { fill: Shade; on: string } {
  const white = contrast(WHITE, seed) >= AA_LARGE;
  const on = white ? WHITE : normalHex(darkText);
  return { fill: shadeFor(seed, [on], AA_TEXT, white ? BLACK : WHITE), on };
}

/** The hover of a fill: 12% further from its text, so the text only gains contrast. */
export const hoverOf = (fill: string, on: string): string =>
  mix(fill, luminance(on) > 0.18 ? BLACK : WHITE, 12);

// OKLCH (Björn Ottosson's Oklab), for the scales: even perceived lightness per step.

/** sRGB hex to OKLCH, as [lightness 0-1, chroma, hue degrees]. */
export function hexToOklch(hex: string): [number, number, number] {
  const [r, g, b] = rgbOf(hex).map(linear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const hue = (Math.atan2(B, A) * 180) / Math.PI;
  return [L, Math.hypot(A, B), hue < 0 ? hue + 360 : hue];
}

/** OKLCH to linear sRGB, unclamped. */
function oklchToLinear(lightness: number, chroma: number, hue: number): Rgb {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (rgb: Rgb) => rgb.every((c) => c >= -1e-6 && c <= 1 + 1e-6);
const encode = (c: number) => {
  const v = Math.min(1, Math.max(0, c));
  return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
};

/**
 * OKLCH to sRGB hex. A colour outside sRGB keeps its lightness and hue and loses chroma until it
 * fits (CSS Color 4's gamut mapping, by bisection), so a scale step never shifts in hue.
 */
export function oklchToHex(lightness: number, chroma: number, hue: number): string {
  let rgb = oklchToLinear(lightness, chroma, hue);
  if (!inGamut(rgb)) {
    let [lo, hi] = [0, chroma];
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinear(lightness, mid, hue))) lo = mid;
      else hi = mid;
    }
    rgb = oklchToLinear(lightness, lo, hue);
  }
  return hexOf(rgb.map(encode) as unknown as Rgb);
}

/** Lightness per step, and how much of the seed's chroma each step keeps (ADR-0014). */
export const SCALE_STEPS = [
  [50, 0.975, 0.12],
  [100, 0.94, 0.25],
  [200, 0.88, 0.45],
  [300, 0.8, 0.7],
  [400, 0.7, 0.9],
  [500, 0.6, 1],
  [600, 0.52, 1],
  [700, 0.45, 0.95],
  [800, 0.38, 0.85],
  [900, 0.3, 0.7],
  [950, 0.22, 0.55],
] as const;

export type Step = (typeof SCALE_STEPS)[number][0];

/** One seed at a given lightness, keeping that share of its chroma and its hue. */
export function tone(seed: string, lightness: number, keep: number): string {
  const [, chroma, hue] = hexToOklch(seed);
  return oklchToHex(lightness, chroma * keep, hue);
}

/** The step whose fixed lightness is nearest the seed's: the seed itself stands there. */
export function anchorStep(seed: string): Step {
  const [lightness] = hexToOklch(seed);
  let best: (typeof SCALE_STEPS)[number] = SCALE_STEPS[0];
  for (const step of SCALE_STEPS) {
    if (Math.abs(step[1] - lightness) < Math.abs(best[1] - lightness)) best = step;
  }
  return best[0];
}

/**
 * The anchored scale for one seed (ADR-0025 D3): the step nearest the seed's lightness is the
 * seed exactly, and every other step keeps ADR-0014's fixed lightness and the seed's hue. The
 * seed lies between its neighbours' lightness, so the scale stays monotonic.
 */
export function scaleFor(seed: string): Record<Step, string> {
  const anchor = anchorStep(seed);
  return Object.fromEntries(
    SCALE_STEPS.map(([step, lightness, keep]) => [
      step,
      step === anchor ? normalHex(seed) : tone(seed, lightness, keep),
    ]),
  ) as Record<Step, string>;
}
