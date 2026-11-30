# Ops dark theme — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-22: built |
| **Plan task** | R2-65 |
| **Inputs** | R2 plan row R2-65 (depends on R1-41); `ui-direction.md` §4 (dark required for Ops in R2, optional elsewhere) and §8 (both themes checked where both exist) |
| **Deployable** | `packages/design-tokens` (dark semantic tokens, opt-in); `packages/ui` (two rules moved onto tokens); `apps/ops` (the switch, the cookie, CSS onto tokens, `e2e/theme.spec.ts`) |

---

## 1. Purpose and boundary

Staff work in Ops all day, often in the evening. Each staff member chooses **System**, **Light** or **Dark** for their browser; System follows the device. It does **not** change the storefront, Pro or Seller apps, store the choice on the server or follow a person across devices (a staff setting can take over if the settings module asks for it).

| # | Invariant |
|---|---|
| DT1 | Dark is opt-in: its tokens apply only under `:root[data-theme='dark']`, or `:root[data-theme='system']` when the device prefers dark. An app that never sets `data-theme` renders exactly as before |
| DT2 | Dark names every semantic role light does (a token test checks it); screens use roles, not scale steps, wherever the step would differ by theme |
| DT3 | The choice is the `ops_theme` cookie (`system` · `light` · `dark`; anything else reads as `system`), httpOnly, Lax, a year. The server reads it and writes `data-theme` on `<html>`, so the first paint is already in the theme: no script, no flash |
| DT4 | Text meets WCAG AA in both themes; the pressed choice shows by weight and a raised surface as well as `aria-pressed`, never by colour alone |

## 2. Tokens

Dark keeps the roles and turns the scale round: page, well and card at OKLCH lightness 0.16 / 0.18 / 0.21 of the neutral seed (below the scale's darkest step); text on neutral 50 / 300 / 400; borders 800 / 700; the accent lifts to primary 400 (hover 300) with dark text on it (`on-accent` is neutral 950); status colours are their 300 on their 950 with a 700 border. One new role, `danger-hover` (danger 800 light, 200 dark), replaces a raw step in `@brand/ui`. Computed contrast in dark: body text 18:1, subtle text on a card 6.6:1, text on the accent 6.7:1, every status pair above 8.7:1.

## 3. What stays dark in both

The navigation rail, the sign-in board and room numbers are already dark primary with light text; they keep their scale steps. The signature pad stays white: the canvas draws a dark signature on paper, and that is the image saved.

## 4. Tests

- `packages/design-tokens/test/tokens.test.ts`: dark names every light role and appears only under `data-theme`.
- `apps/ops/test/theme.test.ts`: the cookie parses to one of the three choices, anything else to `system`.
- `apps/ops/e2e/theme.spec.ts`: axe on home, a list, a detail page, a form and admin pages in Light and Dark; computed-style checks that ground and text really are dark or light; the cookie is kept, the server HTML carries the theme, System follows an emulated device preference. The repo has no screenshot baselines, so the style check stands in for visual regression.

## 5. Open questions

1. Should the choice follow the staff member across devices (a staff setting) once the settings module lands? Default: no, per browser.
