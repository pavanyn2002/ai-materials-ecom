import { describe, expect, it } from 'vitest';
import {
  anchorStep,
  awayFrom,
  BLACK,
  contrast,
  fillFor,
  hexToOklch,
  hoverOf,
  luminance,
  mix,
  normalHex,
  oklchToHex,
  SCALE_STEPS,
  scaleFor,
  shadeFor,
  tone,
  WHITE,
} from '../src/colour';

describe('WCAG contrast', () => {
  it('measures the extremes and Q2’s colours (ADR-0025 Q2)', () => {
    expect(contrast(WHITE, BLACK)).toBeCloseTo(21, 5);
    expect(contrast(BLACK, WHITE)).toBeCloseTo(21, 5);
    expect(contrast('#ED3F27', WHITE)).toBeCloseTo(3.93, 2);
    expect(contrast('#667781', '#FEF9F5')).toBeCloseTo(4.44, 2);
    expect(luminance(WHITE)).toBeCloseTo(1, 5);
  });

  it('derives Q2’s AA shades by scaling the channels toward black', () => {
    expect(mix('#ED3F27', BLACK, 8)).toBe('#da3a24');
    expect(mix('#667781', BLACK, 1)).toBe('#657680');
    expect(mix('#000000', WHITE, 50)).toBe('#808080');
    expect(normalHex('#7A2E8E')).toBe('#7a2e8e');
  });

  it('finds the least shade that reaches a ratio, or says none does', () => {
    expect(shadeFor('#ed3f27', [WHITE], 4.5, BLACK)).toEqual({
      hex: '#da3a24',
      steps: 8,
      reached: true,
    });
    expect(shadeFor('#667781', ['#fef9f5', WHITE], 4.5, BLACK)).toEqual({
      hex: '#657680',
      steps: 1,
      reached: true,
    });
    expect(shadeFor('#134686', [WHITE], 4.5, BLACK).steps).toBe(0);
    expect(shadeFor('#777777', [BLACK, WHITE], 7, BLACK)).toEqual({
      hex: BLACK,
      steps: 100,
      reached: false,
    });
  });

  it('keeps white text on fills it reads on at large size, and dark text on light ones', () => {
    expect(fillFor('#ed3f27', '#111b21')).toEqual({
      fill: { hex: '#da3a24', steps: 8, reached: true },
      on: WHITE,
    });
    expect(fillFor('#FEB21A', '#111B21')).toEqual({
      fill: { hex: '#feb21a', steps: 0, reached: true },
      on: '#111b21',
    });
    // A hover only moves away from its text.
    expect(contrast(hoverOf('#134686', WHITE), WHITE)).toBeGreaterThan(contrast('#134686', WHITE));
    expect(contrast(hoverOf('#feb21a', '#111b21'), '#111b21')).toBeGreaterThan(
      contrast('#feb21a', '#111b21'),
    );
    expect(awayFrom('#fef9f5')).toBe(BLACK);
    expect(awayFrom('#0b0d12')).toBe(WHITE);
  });
});

describe('OKLCH and the anchored scale', () => {
  it('converts known sRGB colours to OKLCH and back', () => {
    const [white] = hexToOklch('#ffffff');
    expect(white).toBeCloseTo(1, 3);
    const [black, blackChroma] = hexToOklch('#000000');
    expect(black).toBeCloseTo(0, 3);
    expect(blackChroma).toBeCloseTo(0, 3);
    // Pure red is about oklch(0.628 0.258 29.2).
    const [l, c, h] = hexToOklch('#ff0000');
    expect(l).toBeCloseTo(0.628, 2);
    expect(c).toBeCloseTo(0.258, 2);
    expect(h).toBeCloseTo(29.2, 0);
    for (const hex of ['#134686', '#ed3f27', '#feb21a', '#fdf4e3', '#54656f', '#ffffff']) {
      expect(oklchToHex(...hexToOklch(hex))).toBe(hex);
    }
  });

  it('maps colours outside sRGB by chroma, keeping lightness and hue', () => {
    const hex = oklchToHex(0.7, 0.4, 150);
    expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    const [l, , h] = hexToOklch(hex);
    expect(l).toBeCloseTo(0.7, 2);
    expect(h).toBeCloseTo(150, 0);
    expect(tone('#134686', 0.975, 0.12)).toBe(scaleFor('#134686')[50]);
  });

  it('puts each seed at its nearest step, exactly, and stays monotonic (ADR-0025 D3)', () => {
    expect(anchorStep('#134686')).toBe(800);
    expect(scaleFor('#134686')[800]).toBe('#134686');
    expect(scaleFor('#ED3F27')[500]).toBe('#ed3f27');
    for (const seed of [
      '#134686',
      '#ed3f27',
      '#feb21a',
      '#54656f',
      '#ffffff',
      '#000000',
      '#1f5c4a',
    ]) {
      const scale = scaleFor(seed);
      expect(Object.values(scale)).toContain(normalHex(seed));
      const lightness = SCALE_STEPS.map(([step]) => hexToOklch(scale[step])[0]);
      expect(lightness).toEqual([...lightness].sort((a, b) => b - a));
      expect(new Set(lightness).size).toBe(lightness.length);
    }
  });

  it('keeps the seed’s hue on its chromatic steps', () => {
    const [, , hue] = hexToOklch('#1f5c4a');
    for (const value of Object.values(scaleFor('#1f5c4a'))) {
      const [, chroma, h] = hexToOklch(value);
      if (chroma > 0.03) expect(Math.abs(h - hue)).toBeLessThan(2);
    }
  });
});
