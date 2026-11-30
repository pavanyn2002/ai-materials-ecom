// The app's faces (ADR-0025 D6; TB-02), vendored under packages/design-tokens/fonts (SIL OFL 1.1),
// so no request leaves for a font host, not even at build time. Each sets a `--font-face-<role>`
// variable on <html>, which @brand/tokens' stacks (`--ds-font-sans`, `--ds-font-heading`,
// `--ds-font-mono`) put first. IBM Plex Sans carries text, figures and headings (the heading stack
// names the same variable, so one set of files serves both), Latin and Latin Extended with the rupee
// sign; Hindi and Kannada come from the Noto faces after it where the app loads them.
import localFont from 'next/font/local';

// Preloaded and `optional`: on a slow first visit the metric-matched fallback stays rather than
// swapping late, which would repaint the largest text past the 2.5 s LCP budget (public-site.md
// W7); the faces are cached for the next page.
export const sans = localFont({
  src: [
    {
      path: '../../../../packages/design-tokens/fonts/IBMPlexSans-Regular.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: '../../../../packages/design-tokens/fonts/IBMPlexSans-Medium.woff2',
      weight: '500',
      style: 'normal',
    },
    {
      path: '../../../../packages/design-tokens/fonts/IBMPlexSans-SemiBold.woff2',
      weight: '600',
      style: 'normal',
    },
    {
      path: '../../../../packages/design-tokens/fonts/IBMPlexSans-Bold.woff2',
      weight: '700',
      style: 'normal',
    },
  ],
  variable: '--font-face-sans',
  display: 'optional',
  // i18n-ignore: a font's name
  adjustFontFallback: 'Arial',
});

// Hindi and Kannada: declared with their scripts' ranges, so English pages never download them,
// not preloaded, and swapped in when they arrive (ADR-0025 D6).
export const devanagari = localFont({
  src: '../../../../packages/design-tokens/fonts/NotoSansDevanagari-Variable.woff2',
  weight: '400 700',
  style: 'normal',
  variable: '--font-face-devanagari',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: 'unicode-range',
      value: 'U+0900-097F, U+1CD0-1CF9, U+200C-200D, U+20F0, U+25CC, U+A830-A839, U+A8E0-A8FF',
    },
  ],
});
export const kannada = localFont({
  src: '../../../../packages/design-tokens/fonts/NotoSansKannada-Variable.woff2',
  weight: '400 700',
  style: 'normal',
  variable: '--font-face-kannada',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: 'unicode-range',
      value:
        'U+0964-0965, U+0C80-0CF3, U+1CD0, U+1CD2-1CD3, U+1CDA, U+1CF2, U+1CF4, U+200C-200D, U+25CC, U+A830-A835',
    },
  ],
});

/** The faces' variables, for <html>'s class. */
export const fontVariables = [sans.variable, devanagari.variable, kannada.variable].join(' ');
