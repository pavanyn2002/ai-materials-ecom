// The app's faces (ADR-0025 D6; TB-02), vendored under packages/design-tokens/fonts (SIL OFL 1.1),
// so no request leaves for a font host, not even at build time. Each sets a `--font-face-<role>`
// variable on <html>, which @brand/tokens' stacks (`--ds-font-sans`, `--ds-font-heading`,
// `--ds-font-mono`) put first. IBM Plex Sans carries text, figures and headings (the heading stack
// names the same variable, so one set of files serves both), Latin and Latin Extended with the rupee
// sign; Hindi and Kannada come from the Noto faces after it where the app loads them.
import localFont from 'next/font/local';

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
  display: 'swap',
  // i18n-ignore: a font's name
  adjustFontFallback: 'Arial',
});

// Plex Mono for codes, references and amounts in the console's tables.
export const mono = localFont({
  src: [
    {
      path: '../../../../packages/design-tokens/fonts/IBMPlexMono-Regular.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: '../../../../packages/design-tokens/fonts/IBMPlexMono-Medium.woff2',
      weight: '500',
      style: 'normal',
    },
  ],
  variable: '--font-face-mono',
  display: 'swap',
  adjustFontFallback: false,
});

/** The faces' variables, for <html>'s class. */
export const fontVariables = [sans.variable, mono.variable].join(' ');
