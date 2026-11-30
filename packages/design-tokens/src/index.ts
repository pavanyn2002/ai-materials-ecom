// @brand/tokens: design tokens built from the brand's theme seeds (plan §5.9, ADR-0025 D3). CSS
// consumers import `@brand/tokens/tokens.css` (and, with Tailwind, `@brand/tokens/tailwind.css`);
// code that needs raw values imports `theme`; emails and PDFs take literal values from `print` or
// `printFor`; root layouts put `themeCssFor(brand)` in a style tag for the colours a deployment
// set at runtime (R2-75). The colour maths and roles live in @brand/config and are re-exported.
export { hexToOklch, scaleFor } from '@brand/config';
export {
  buildTheme,
  buildTokens,
  FOCUS_RING_PERCENT,
  fontCss,
  SCRIPT_FACES,
  TEXT_STEPS,
  toCss,
  toTs,
  type FontRole,
  type FontStack,
  type RadiusStep,
  type TextStep,
  type ShadowStep,
  type Surface,
  type SurfaceSeeds,
  type SurfaceTokens,
  type Theme,
  type Tokens,
} from './build';
export { shadowToken, toDtcg } from './dtcg';
export { theme } from './generated/theme';
export { print } from './generated/print';
export { printFor, toPrintTs, type PrintTokens } from './print';
export { themeCssFor } from './runtime';
export { toTailwind } from './tailwind';
