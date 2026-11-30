# ADR-0014: Design tokens from seeds, and the component library

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-01) |
| **Plan / design refs** | `R0_IMPLEMENTATION_PLAN.md` §5.9, R0-01; PRD §13.3; ADR-0001 (S6, S11) |

## Context

The product name is not decided yet (D1). A rename must change configuration and assets only, never code (§5.9). R0-09 needs a component set for the Ops console now, and R1 builds four apps on the same set.

## Decision

**Seeds live in `brand.config.ts`.**
- Five colours (primary, neutral, success, warning, danger) and a font pair are part of the validated brand config, next to the names and senders.
- Assets are referenced by key (`logo.primary`, `logo.mark`, `favicon`, `app.icon.512`). The file behind each key is config, and `assetUrl(key, env)` resolves `<assets domain>/brand/<file>`.
- A rename is therefore one file plus the asset files.

**Tokens are generated in OKLCH.**
- `@brand/tokens` turns each seed into an 11-step scale with fixed perceived lightness per step (0.975 down to 0.22) and the seed's hue. Chroma tapers at the extremes.
- Every brand therefore gets the same contrast steps, so text and button contrast holds after a rename without re-checking each colour.
- Semantic tokens name roles: background, surface, text, muted text, accent, focus, and status foreground, background and border.
- Components use only semantic tokens and scale steps, never raw colours.
- **Generated files:** `pnpm tokens:build` writes `src/generated/tokens.css` and `theme.ts`, only when the content changes, so a second run reports "up to date". A test fails if the committed files differ from the seeds, and Prettier skips the folder so formatting cannot make them drift.
- **Gamut:** browsers map out-of-gamut OKLCH values themselves, so no back-conversion to sRGB is needed.

**`@brand/ui` is plain React with one stylesheet.**
- Ten components: Button, Input, Select, Badge with SLA variants, Card, Table, EmptyState, ErrorState, Skeleton and Toast.
- Styling is one `styles.css` with `ui-` classes on token variables. There is no CSS-in-JS, so the same CSS serves Next.js server components and Storybook.
- **Visual direction:** a Swiss, information-first console. Hairline structure, tabular figures, one accent for action and focus, and radius that grows with size.
- **Accessibility:**
  - Every state has a word or glyph as well as a colour.
  - Fields wire up labels, hints and errors with `aria-describedby` and `aria-invalid`.
  - Errors use `role="alert"`.
  - Error toasts stay until dismissed; other toasts are announced politely.
  - Motion stops under `prefers-reduced-motion`.
- **Storybook 10** (Vite builder) holds every state in one stories file. The tests run each story through `composeStories`, so "Storybook renders every state" is a CI check, not a manual one. The Storybook config lives in `storybook/`, not `.storybook/`, so the boundary linter sees it.

**Formatting.** The kernel gains `formatInrCompact` for dashboards: `₹95,000`, `₹1.2 L`, `₹3.45 Cr`. Amounts round half up. A value that rounds to 100 L reads as `₹1 Cr`.

## Alternatives considered

| Option | Why not |
|---|---|
| Tailwind with a brand preset | A second styling system for four apps to learn; the token set already gives every value a name |
| Hand-picked scales per brand | Each rename would need a designer to re-check every contrast pair |
| CSS-in-JS | Runtime cost and friction with React Server Components in Next.js 15 |
| Storybook test-runner in a browser | Needs Playwright in the package's CI; composed stories in jsdom catch render failures for a fraction of the cost. Visual checks happen in R0-09's Playwright suite |

## Verification

- `@brand/config`: 3 tests (assets, theme seed validation).
- `@brand/tokens`: 5 tests (OKLCH maths against known values, scale ordering and hue, generated files current, determinism, rename behaviour). `pnpm tokens:build` run twice: the second run writes nothing.
- `@brand/ui`: 16 tests (every story renders, loading button, field wiring, select, SLA words, table active row and states, error retry, toast timing and dismissal, provider guard). Coverage: 100% lines, 96% branches. `storybook build` succeeds.
- Kernel: 9 compact-format cases.

## Consequences

- Apps import `@brand/tokens/tokens.css`, then `@brand/ui/styles.css`, and wrap their root in `.ui-root`.
- The fonts load from Google Fonts in Storybook. The Next.js apps should self-host them through `next/font` (R0-09).
- Dark mode is not built. Adding it means a second semantic map over the same scales.
