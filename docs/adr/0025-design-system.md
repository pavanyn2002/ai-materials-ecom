# ADR-0025: The design system

| | |
|---|---|
| **Status** | **Accepted** (owner, 2026-10-31: "11 ui tasks approve them and unblock them"). Q1 to Q10 and the manifest colours are answered with this ADR's recommendations; see "Owner's decision" at the end. TB-02 (2026-11-28) later replaced the palette, fonts, glass and chrome with a neutral set on the same tokens, packages and components; the decisions below stand |
| **Date** | 2026-10-30 |
| **Deciders** | Product owner (F-5, F-6, F-7, F-9); Claude Code, TF-UI-02 |
| **Plan / design refs** | `PRODUCT_PLAN.md` §1 (configuration-first rule, `Generic: yes`), §3.1 F-5 to F-9, §3.3 (brand facts), §4 Phase F0-UI (TF-UI-01 to TF-UI-50); ADR-0001 S6 and S11; ADR-0014 (tokens and `@brand/ui`); ADR-0015 (Ops shell); ADR-0024 U12 (Ops dark theme); `docs/design/ui-direction.md`, `ops-dark-theme.md`, `configuration.md` §6 and §10 S4 (runtime `brand.*`); `R1_IMPLEMENTATION_PLAN.md` §5.6 (budgets) |

## Summary for the owner (one screen)

**Recommendation.** Build the product's design system from scratch on four things:
1. **Tailwind CSS 4** as the styling engine (CSS-first, zero runtime), fed only by our own generated tokens. Tailwind's default palette is switched off.
2. **React Aria Components** (Adobe) as the headless layer for everything interactive: dialogs, selects, date and time pickers, tabs, accordion, switch, number and currency fields. **TanStack Table** for Ops' server-paginated tables, **Embla** for the carousel, **Lexical** (already in the repo through the CMS) for rich text, **lucide** icons.
3. **One token source**, `@brand/tokens`, in typed TypeScript. It generates the CSS variables, the Tailwind theme, the TS constants and the literal values that emails and PDFs need. Runtime `brand.*` colours override one layer of variables, and every component follows. Contrast is tested on every text and background pair, and the Settings console refuses brand colours that would fail it.
4. **A new package `@brand/site-ui`** for the components and the chrome. `@brand/ui` is restyled to the same tokens on day one, so the ~316 existing pages take the new look before they are rebuilt, and it is retired screen by screen.

No ready-made component kit is adopted: the components, token names and variants are this product's own. Tailwind is chosen because its scale (radius, shadow, spacing and type steps) gives every app and every agent one vocabulary, and the same class means the same pixels everywhere, which keeps TF-UI-50's visual checks stable. The other engines that would suit us (vanilla-extract, StyleX) do not yet work with Next 16's default bundler, Turbopack.

**Decisions the owner needs to make** (each has a recommended answer in §9):

| # | Question | Recommended |
|---|---|---|
| Q1 | Approve the stack above | Yes |
| Q2 | Where the brand's exact colours fail WCAG AA (white on `#ED3F27` is 3.93:1; grey `#667781` on cream is 4.44:1) | Keep the exact colours for fills, large text and decoration; use AA shades (`#DA3A24`, `#657680`) for small text |
| Q3 | The Ops look | A blue and slate "console" theme (F-7's default) |
| Q4 | Ops' dark theme (R2-65) | Keep it, opt-in, derived from the console theme |
| Q5 | Runtime brand colours | Keep them for web, Pro and Seller Hub, with the contrast check; Ops fixed |
| Q6 | New colour seeds: `secondary`, `tertiary`, `surface` | Add them (generic change) |
| Q7 | Package: `@brand/site-ui` (product) or `@brand/ui` v2 (core) | `@brand/site-ui`, with its primitives marked `Generic: yes` |
| Q8 | Fonts | Inter and Poppins, plus Noto Sans Devanagari and Kannada; TF-UI-01 checks what the live pages render |
| Q9 | Motion | CSS only; no framer-motion |
| Q10 | Rich text | Lexical |

## Context

**The requirement.** The owner wants one consistent, well-built UI across every app (2026-10-29). F-5 rejected both adopting a ready-made Tailwind and shadcn kit as it is and restyling the existing CSS: "A well-architected approach with a proper and good tech stack … design it from scratch … in a suitable tech stack." Time is not a constraint; the result must work well.

**The target design** (F-5 to F-7).
- Customer and vendor web: about 17 components, plus the chrome: a header, a frosted left dock with a "liquid" indicator, a right dock nav, a mobile bottom bar, a floating action, a profile menu and a footer.
- The brand's colours: deep blue `#134686`, orange-red `#ED3F27`, amber `#FEB21A`, cream surfaces `#FDF4E3` and the page cream `#FEF9F5`, soft text greys. Generously rounded (radius 0.625rem), soft shadows, frosted glass and spring motion that honours reduced motion.
- The date picker, time picker and rich-text editor must be accessible and localised, not hand-rolled.
- Staff console (Ops): about 23 components, a slate palette with a blue primary (`#2563EB`), radius 0.5rem, a sidebar, header and content layout, server-paginated tables, modals for create and edit, and toasts. F-7: Ops takes this look.
- Fonts: Inter for text and Poppins for headings. TF-UI-01 checks what the live pages render.

**The product today** (facts that constrain the choice).
- **Next 16.4 and React 19.2**, App Router. `next build` uses Turbopack by default, and no app has a webpack configuration. Only 132 of 727 app `.tsx` files are client components; pages are server components.
- **Styling.** `@brand/tokens` turns seeds in `brand.config.ts` into OKLCH scales with fixed lightness per step (ADR-0014). `@brand/ui` (715 lines of `ui-` classes) has ten components. The apps carry 12,637 lines of global CSS on top: `storefront.css` alone is 2,214 lines, `ops/globals.css` 2,025. `@brand/ui` is imported in 257 files: Card 149×, Badge 121×, Button 116×. The apps also use its classes directly: `ui-field` 191×, `ui-table` 145×, `ui-control` 84×, `ui-button` 78×.
- **Runtime brand (R2-75).** The Settings console sets `brand.theme.colors.*`. Each root layout fetches the brand per request and, when the colours differ from the shipped ones, writes `buildTheme(colours)` into a nonced `<style>` that overrides the variables with `:root:root`. Every page is `force-dynamic` because of the CSP nonce.
- **CSP** (`apps/*/src/proxy.ts`): `script-src` uses a nonce with `strict-dynamic`; `style-src 'self' 'unsafe-inline'` (next/font and style props need it); `font-src 'self'`.
- **The fixed-lightness scale cannot reproduce exact brand colours.** `#134686` has OKLCH lightness 0.399. The scale's action colour, `accent`, is step 600 at lightness 0.52, a visibly lighter blue. Exact colours therefore need the seed itself as a token, not only its scale.
- **Contrast.** The scale's guarantee was "every brand gets the same contrast steps". With exact brand colours that guarantee becomes a test plus a validation rule.
- **Ops has a dark theme** (R2-65, ADR-0024 U12): opt-in per browser through a cookie, and `data-theme` on `<html>` written by the server.
- **Server-rendered output.** PDFs come from headless Chromium in `workers`, offline and with JavaScript off. Email and document templates pass a sanitiser that removes `@font-face`, `var()` and `url()` (CD-14). Emails and PDFs therefore need literal colour values and installed or embedded fonts. Today they use `system-ui` or `sans-serif` and `#222`, and the inspection report takes `brand.theme.colors.primary`.
- **Languages.** English, Hindi and Kannada, and more can be added at runtime (R3-34). No Devanagari or Kannada web font is loaded today; IBM Plex has neither script.
- **Tests.** Vitest with Testing Library; Storybook 10 stories composed into tests (ADR-0014); Playwright e2e in every app, with selectors mostly by role (1,292), label (656) and text (392) and 343 CSS locators; `@axe-core/playwright` in web, Pro, Ops and Seller. There are no screenshot baselines yet. Budgets: LCP under 2.5 s on mobile, JS under 300 KB gzipped per route, Lighthouse accessibility ≥ 95.
- **Boundaries.** `eslint-plugin-boundaries` knows `brand-config` and `brand-ui` (`packages/{design-tokens,ui}`). A new package needs an element type, which this ADR provides.

## Decision

### D1. Styling engine: Tailwind CSS 4, CSS-first, on our tokens only

- Each app has one entry stylesheet with explicit cascade layers. Utilities override the legacy CSS, and the legacy CSS overrides Tailwind's reset, whatever order Next bundles them in:

  ```css
  /* apps/web/src/app/app.css: the only stylesheet the root layout imports */
  @layer theme, base, legacy, components, utilities;
  @import 'tailwindcss/theme.css' layer(theme);
  @import 'tailwindcss/preflight.css' layer(base);
  @import '@brand/tokens/tokens.css';            /* --ds-* values and the legacy aliases */
  @import '@brand/tokens/tailwind.css';          /* @theme inline: role names → --ds-* */
  @import '@brand/site-ui/styles.css' layer(components); /* glass, dock, keyframes */
  @import '@brand/ui/styles.css' layer(legacy);
  @import './storefront.css' layer(legacy);       /* …each existing app stylesheet, until its screens are rebuilt */
  @import 'tailwindcss/utilities.css' layer(utilities);
  @source '../../../../packages/site-ui/src';
  ```

- `@brand/tokens/tailwind.css` begins with `--color-*: initial; --shadow-*: initial;` and so on, so `bg-blue-500` does not exist. Only our roles and scales do (`bg-brand`, `text-ink-muted`, `rounded-control`, `shadow-raised`).
- Spacing, type sizes and radius steps keep Tailwind's scale, so a measurement in a design translates one to one.
- **Rules, enforced by lint** (TF-UI-02 adds them):
  - no arbitrary colour values (`bg-[#…]`, `text-[rgb(…)]`) anywhere;
  - no unknown classes;
  - class order sorted by `prettier-plugin-tailwindcss`;
  - repeated class sets become a component variant, not a copy.
- **Server Components:** Tailwind is plain static CSS. A non-interactive component (Card, Badge, Separator, Alert, Skeleton) is a server component and ships no JavaScript.
- **CSP:** nothing is injected at runtime, so no `style-src` change is needed.
- **Budget:** one CSS file per app, at most 50 KB gzipped (`rules/web/performance.md`, app pages), measured in TF-UI-02's gate.
- **This supersedes ADR-0014's "Tailwind with a brand preset: why not" row for the product.** That row was right when the earlier Swiss look was the target. The target is now a design expressed in Tailwind's scale, and four apps × ~300 screens are to be rebuilt on it.

### D2. Components: React Aria Components underneath, our own design on top

| Need | Built on | Why |
|---|---|---|
| Button, link-as-button, checkbox, switch, radio, text field, textarea, number field, search field | React Aria Components (RAC) | Press, hover and focus-visible handled the same on touch, mouse and keyboard; native `name` and form validation, so server actions and progressive enhancement keep working |
| Dialog, alert dialog, confirmation modal, popover, menu, tooltip | RAC `Modal`, `Dialog`, `Popover`, `Menu` | Focus trap and return, scroll lock, `inert` outside, Escape, and dismissal rules |
| Select, combobox (searchable select, the header's search) | RAC `Select`, `ComboBox` | Typeahead and virtual focus that screen readers announce |
| Date picker, date range, time picker | RAC `DatePicker`, `DateRangePicker`, `Calendar`, `TimeField` with `@internationalized/date` | Locale-aware segments and calendars for `en-IN`, `hi-IN` and `kn-IN`; no hand-rolled pickers |
| Tabs, accordion | RAC `Tabs`, `DisclosureGroup` | Arrow-key roving focus; ARIA disclosure |
| Toast | The existing `ToastProvider`, restyled | Already meets ADR-0014's timing and announcement rules; RAC's toast is used only if it is stable when TF-UI-02 is built |
| Data tables (server-paginated lists, pagination) | TanStack Table (headless state) rendering a semantic `<table>`; sorting, filters and page in the URL, read by the server | Ops lists stay server-rendered; the j/k work-queue keys (ADR-0015) stay |
| Carousel | Embla, plus our own ARIA (`aria-roledescription="carousel"`, labelled slides, pause on focus) | Small and headless; no autoplay under reduced motion |
| Rich text | Lexical, at the version Payload already pins | One editor in the repo; JSON state, with HTML produced server-side and passed through the sanitiser |
| Icons | lucide-react, imported one icon at a time | A broad icon set; tree-shaken SVG, renders in server components |
| Variants | `tailwind-variants` (`tv()` with slots) | Variants and multi-part slots (Dialog: overlay, panel, title) typed, with class conflicts merged |

- RAC components are client components. Every file in `@brand/site-ui` that uses one starts with `'use client'`; everything else stays server-rendered.
- RAC exposes state as data attributes (`data-pressed`, `data-focus-visible`, `data-selected`), which Tailwind 4 targets directly (`data-focus-visible:ring-3`).
- **Hindi and Kannada:** dates, numbers and calendars come from `Intl` and do not depend on RAC's bundled strings. RAC ships translations for its own (mostly invisible) accessible labels in about 30 locales, and Hindi and Kannada are not confirmed among them. TF-UI-02 checks this, and where they are missing it supplies the labels from the product's message catalogues through the components' label props.

### D3. Tokens: one typed source, three tiers, five outputs

`@brand/tokens` stays the only source. It is extended, not replaced, so the token pipeline, its tests and the runtime theme keep working.

```
brand.config.ts (seeds; validated by zod)  ──►  @brand/tokens build (pure TS, deterministic)
   theme.site    { colors, paper, surface, fonts, shape }      │
   theme.console { colors, paper, fonts, shape }  (Ops, F-7)   ├─► generated/tokens.css    --ds-* values per surface, light and dark; legacy aliases
                                                               ├─► generated/tailwind.css  @theme inline: utility names → var(--ds-*)
Settings console: brand.theme.colors.*  (runtime, R2-75)       ├─► generated/theme.ts      typed values (charts, canvas, tests)
   └─► themeCssFor(brand) ─► <style nonce> :root:root{--ds-*}  ├─► generated/print.ts      literal hex and font stacks for emails and PDFs
                                                               └─► generated/tokens.json   W3C DTCG export, for review and design tools (read-only)
```

- **Tier 1, palette.** Each seed and an 11-step scale. The scale is now **anchored**: the step whose lightness is nearest the seed's *is* the seed (`#134686` becomes `brand-800` exactly), and the other steps keep ADR-0014's fixed lightness and the seed's hue. The scale stays monotonic, and the brand colour appears unaltered.
- **Tier 2, semantic roles.** `page`, `surface`, `surface-sunken`, `surface-glass`, `ink`, `ink-muted`, `ink-subtle`, `border`, `brand`, `on-brand`, `brand-hover`, `signal` (orange-red), `highlight` (amber), `focus`, and status `success|warning|danger|info` with `-fg`, `-bg` and `-border`.
  - Each `on-*` colour is computed, not chosen: white or ink, whichever contrasts more with its background. It must reach 4.5:1.
  - Hover and pressed shades are derived in CSS (`color-mix(in oklch, var(--ds-brand) 88%, black)`), so runtime colours derive them too. The build mirrors the same maths in TS so the contrast test sees the resolved values.
- **Tier 3, component tokens.** Only where a component has a look the roles cannot name: the glass (`--ds-glass-bg`, `-border`, `-highlight`, `-blur`), the dock indicator, and the control and container radii.
- **Surfaces.** `site` (web, Pro, Seller Hub) and `console` (Ops, F-7) are two value sets for the same roles. Ops' root sets `data-surface="console"`. Components are written once.
- **Dark.** The roles get a dark map only for `console`, keeping R2-65 (Q4). Under `site`, `data-theme` is ignored, because the customer apps have no dark design yet.
- **Legacy aliases.** The existing names (`--color-accent`, `--color-surface`, `--color-text-muted` and the others) are emitted as aliases of the new roles. `@brand/ui` and the 12,637 lines of app CSS therefore take the new colours with no edit to them.
- **Runtime override.** `buildTheme` writes only `--ds-*` palette values and the computed `on-*` colours under `:root:root`, as today. Roles, aliases and Tailwind utilities all point at `--ds-*`, so a colour changed in the console reaches every utility, every legacy class, the manifest's theme colour and the next email.
- **Contrast enforced in three places:**
  1. **Build:** a test walks the declared pairs (each `ink*` on each surface, each `on-*` on its fill, each status fg on its bg, focus ring on its surfaces) in light and dark, for both surfaces. It requires 4.5:1 for text and 3:1 for large text and UI boundaries (WCAG 1.4.3, 1.4.11).
  2. **Settings:** a rule in `@brand/config` (one function, used by core-api, the console and the apps) refuses a `brand.theme.colors.*` value whose computed `on-*` falls below 4.5:1, with the reason shown in the console.
  3. **Pages:** axe in e2e (§D7).
- **Seeds change** (Q6, generic):
  - `colors` gains `secondary` (`#ED3F27`) and `tertiary` (`#FEB21A`), and the theme gains `surface` (`#FDF4E3`) beside `paper` (`#FEF9F5`);
  - `clay` stays and maps to `secondary` in the shipped config;
  - a `shape` group (`radius` 0.625rem; shadow set) and the font pair become seeds too;
  - three new `brand.theme.*` settings follow from `BRAND_SETTINGS`;
  - TF-02 sets today's seeds only; the schema change waits for this ADR.

### D4. Package boundaries

| Package | Holds | Generic? |
|---|---|---|
| `@brand/config` | Seeds (now with `secondary`, `tertiary`, `surface`, `shape`, `theme.console`), the contrast rule for runtime colours | Schema and rule: `Generic: yes`; the values are the shipped brand's |
| `@brand/tokens` (`packages/design-tokens`) | The pipeline (anchored scale, roles, surfaces, outputs) and the self-hosted font files | `Generic: yes` |
| `@brand/site-ui` (new, `packages/site-ui`) | `src/primitives/`: the components of §D5, styled only through roles. `src/chrome/`: header, docks, bottom bar, Ops layout. `src/styles.css`: glass, dock and keyframes | `primitives/`: `Generic: yes` (they hold no brand value); `chrome/`: product-specific |
| `@brand/ui` | Unchanged API. Restyled through the aliases and a small CSS pass (radius, shadow, focus ring) in TF-UI-02; frozen for new work; deleted once nothing imports it | Restyle: product-specific |

- The boundary linter gains an element `site-ui` (`packages/site-ui`). It may import `brand-config`, `brand-ui` (for tokens) and `platform-shared`; apps may import it.
- **Unported screens look right early.** The aliases recolour every legacy class. The `@brand/ui` restyle gives Buttons, Inputs, Selects, Cards and Tables the new radius, shadow, focus and type. The chrome (TF-UI-03) wraps every page. A legacy screen therefore shows the new colours, fonts, shapes and navigation before its own rebuild.
- **The legacy CSS shrinks monotonically.** Each TF-UI-1x/2x/3x/40 task deletes the app CSS its rebuilt screens no longer use. A CI check records the number of legacy CSS lines per app and fails if it grows.

### D5. The component set (built from scratch)

| `@brand/site-ui` | Built on |
|---|---|
| `Button`, `LinkButton` | RAC `Button`, `Link` (Next routing through RAC's `RouterProvider`) |
| `Badge`, `Card`, `Separator`, `Alert`, `Skeleton`, `SkipLinks` | Server components, no JS |
| `TextField`, `TextArea`, `Label`, `FieldError` | RAC |
| `Checkbox`, `Switch` | RAC |
| `Select`, `ComboBox` | RAC |
| `Dialog`, `ConfirmDialog` | RAC `Modal` and `Dialog` (`role="alertdialog"` for confirmations) |
| `Tabs`, `Accordion` | RAC |
| `DatePicker`, `DateRangePicker`, `TimePicker` | RAC with `@internationalized/date` |
| `MoneyField`, `Money` | RAC `NumberField` in rupees over integer paise; display through the kernel's `formatInr` and `formatInrCompact` |
| `Carousel` | Embla |
| `RichTextEditor` | Lexical, with lists on or off, bold only and paste cleaning as props |
| `DataTable`, `Pagination` | TanStack Table; URL state |
| `Toast` | The existing provider, restyled |
| `Glass` | CSS only (§D6) |
| `Icon` | lucide-react |
| Chrome (TF-UI-03): `SiteHeader`, `LeftDock`, `RightDockNav`, `MobileBottomBar`, `FloatingAction`, `ProfileMenu`, `SiteFooter`, `SearchBar`; `ConsoleLayout`, `ConsoleSidebar`, `ConsoleHeader` | The above |

Forms are not a component: the product's forms use server actions with zod contracts, and RAC fields carry native validation.

**Sketch: Button on this stack.**

```tsx
// packages/site-ui/src/primitives/button.tsx
'use client';
import { Button as AriaButton, type ButtonProps as AriaProps } from 'react-aria-components';
import { tv, type VariantProps } from 'tailwind-variants';

export const button = tv({
  base: [
    'inline-flex items-center justify-center gap-2 rounded-control font-medium whitespace-nowrap',
    'transition-[background-color,box-shadow,scale] duration-fast ease-out motion-reduce:transition-none',
    'outline-none data-focus-visible:ring-3 data-focus-visible:ring-focus/50',
    'data-disabled:opacity-50 data-pressed:scale-98 [&_svg]:size-4 [&_svg]:shrink-0',
  ],
  variants: {
    tone: {
      brand: 'bg-brand text-on-brand shadow-xs data-hovered:bg-brand-hover',
      signal: 'bg-signal text-on-signal shadow-xs data-hovered:bg-signal-hover',
      outline: 'border border-border bg-surface text-ink data-hovered:bg-surface-sunken',
      ghost: 'text-ink data-hovered:bg-surface-sunken',
      danger: 'bg-danger text-on-danger data-hovered:bg-danger-hover',
      link: 'text-brand underline-offset-4 data-hovered:underline',
    },
    size: { sm: 'h-8 px-3 text-sm', md: 'h-9 px-4 text-sm', lg: 'h-10 px-6 text-base', icon: 'size-9' },
  },
  defaultVariants: { tone: 'brand', size: 'md' },
});

export type ButtonProps = AriaProps & VariantProps<typeof button>;

export function Button({ tone, size, className, ...props }: ButtonProps) {
  return (
    <AriaButton
      {...props}
      className={(state) =>
        button({ tone, size, className: typeof className === 'function' ? className(state) : className })
      }
    />
  );
}
```

**Sketch: a runtime brand colour reaching it.**

```css
/* generated/tokens.css (shipped values; abridged) */
:root { --ds-brand: #134686; --ds-on-brand: #ffffff; --ds-signal: #ed3f27; --ds-page: #fef9f5; }
:root[data-surface='console'] { --ds-brand: #2563eb; --ds-page: #f9fafb; }
:root { --color-accent: var(--ds-brand); }            /* legacy alias: @brand/ui and app CSS follow */

/* generated/tailwind.css */
@theme inline {
  --color-*: initial;
  --color-brand: var(--ds-brand);
  --color-on-brand: var(--ds-on-brand);
  --color-brand-hover: color-mix(in oklch, var(--ds-brand) 88%, black);
  --radius-control: var(--ds-radius-control);
}
```

```ts
// @brand/tokens runtime (exists today; it now writes --ds-*): the deployment picked #0f5c8a in Settings.
themeCssFor(brand); // ':root:root{--ds-brand:#0f5c8a;--ds-on-brand:#ffffff;--ds-brand-50:oklch(…);…}'
// The root layout already puts this in <style nonce>; `bg-brand`, `.ui-button` and the manifest all follow.
```

### D6. Fonts, motion and glass

**Fonts.**
- **Families:** Inter for text and figures (tabular figures on) and Poppins for headings (Q8, after TF-UI-01). Both are vendored as WOFF2 under `packages/design-tokens/fonts` (OFL), like Plex today, and loaded with `next/font/local`.
  - Inter is the variable font, subset to Latin and Latin Extended (the rupee sign U+20B9 included).
  - Poppins comes in its 500, 600 and 700 weights only.
- **Indic scripts:** Noto Sans Devanagari and Noto Sans Kannada (variable). They are declared with `unicode-range`, so English pages never download them, and they are not preloaded. Poppins' own Devanagari glyphs are not used, so that one family carries each script.
- **Display:** Latin faces stay `display: optional` and preloaded (W7: no late repaint of the LCP text). Indic faces use `swap`.
- **Runtime languages:** a language added at runtime (R3-34) in another script falls back to the system font until a Noto face for it is vendored.
- **PDFs:** the same files are installed into the `workers` image's font directory (owner's DevOps; ADR-0020), so offline Chromium finds them by name and the document templates need no `@font-face`.
- **Emails:** emails name `Inter, Arial, sans-serif` and `Poppins, Arial, sans-serif` from `print.ts`. Most mail clients will show Arial, which is accepted.

**Motion.**
- CSS only, as `ui-direction.md` §6 already rules: transitions, keyframes, `linear()` spring easings and scroll-driven animations. No framer-motion or `motion` (Q9).
- **Only transform and opacity animate.** The liquid dock never animates `top`, `height` or `width`: it measures the active item once and moves the indicator with `translate` and `scale` (FLIP), using the same spring curve (`cubic-bezier(0.22, 1.25, 0.32, 1)`) and the squash on move.
- Timing tokens: `--ds-motion-fast` 120 ms, `normal` 200 ms, `spring` 900 ms.
- Every animation sits under `prefers-reduced-motion: no-preference`; under `reduce`, state changes are instant. Nothing loops in a working view, so decorative loops (heartbeat, marquee) run only on the public pages and stop under reduced motion.

**Glass.**
- `Glass` is one component with three tokens (fill alpha, blur, border). It is used only on fixed chrome: the header, the left dock, the dock nav and the bottom bar. It is never used on scrolling list items or cards.
- **Performance:** blur is capped at 24 px. Larger blurs (100 px) are expensive on mid-range Android; at 24 px with a 0.78 fill the look holds.
- **Fallbacks:**
  - with `@supports not (backdrop-filter: blur(1px))`, `prefers-reduced-transparency: reduce` or `forced-colors: active`, the surface becomes opaque `surface` with a hairline border;
  - text on glass is tested against the fill composited over both the page cream and the darkest content that can sit behind it (brand blue), and must pass AA on both.

### D7. Testing

| Check | Where | What it proves |
|---|---|---|
| Token build | `@brand/tokens` tests | Anchored scale is monotonic and contains each seed exactly; deterministic output; generated files current (as today) |
| **Tokens fixture** | `@brand/tokens` | A fixture of the design's values (the palette, the creams, the text greys, radius 0.625rem and 0.5rem, the shadow set, the console palette) equals the generated `site` and `console` values, except the AA shades the owner approves under Q2, which are listed |
| **Contrast** | `@brand/tokens`, `@brand/config` | Every declared pair, both surfaces, light and dark: ≥ 4.5:1 for text, ≥ 3:1 for large text and UI boundaries. The runtime rule refuses failing colours, including random seeds (property test) |
| Components | `@brand/site-ui`, Vitest, jsdom, Testing Library | Every story renders (composed stories, ADR-0014's pattern); keyboard paths (dialog focus trap and return, select typeahead, date segments, tabs arrows); form submission with native `name`; server components render with no client JS |
| Visual (components) | Playwright on the Storybook build, on the gate VM (Linux, fixed fonts) | `toHaveScreenshot` per story at 390 and 1440 px; baselines reviewed once by the owner |
| Visual (screens), TF-UI-50 | Playwright | The key screens at 390 and 1440 px; the owner reviews the captures |
| Accessibility | axe on every story; axe in each app's e2e (exists) | No serious or critical violations; Lighthouse accessibility ≥ 95 on key pages |
| Budgets | Gate | CSS ≤ 50 KB gzipped per app; client JS ≤ 300 KB gzipped per route; LCP < 2.5 s on mobile (W7) |
| Legacy shrink | CI script | Legacy CSS lines per app never grow |

The e2e suites keep role and label selectors. The 343 class locators are moved to roles or `data-testid` as their screens are rebuilt, in the screen's own task.

### D8. Rollout onto TF-UI tasks, with estimates

Estimates are agent-days of build and focused checks, excluding gate waits.

| Task | Content on this stack | Estimate |
|---|---|---|
| TF-UI-02 (a) | Tokens: anchored scale, roles, surfaces, `--ds-*` and aliases, `tailwind.css`, `print.ts`, DTCG export; seed schema and three `brand.theme.*` settings; contrast rule; tokens-fixture and contrast tests | 2–3 |
| TF-UI-02 (b) | Tailwind 4 wired into web, Pro, Ops and Seller (entry stylesheet with layers, `@source`, lint and Prettier plugins, the arbitrary-colour ban); fonts (Inter, Poppins, Noto) through `next/font/local`; a before-and-after screenshot sweep of 20 legacy pages to catch reset regressions | 2 |
| TF-UI-02 (c) | `@brand/ui` restyle to the new look (radius, shadow, focus, type) through the aliases | 1–2 |
| TF-UI-02 (d) | `@brand/site-ui` simple primitives: Button, Badge, Card, Separator, Alert, Skeleton, SkipLinks, TextField, TextArea, Label, Checkbox, Switch, Select, ComboBox, Dialog, ConfirmDialog, Tabs, Accordion, Toast, Glass, Icon; stories and tests | 4–5 |
| TF-UI-02 (e) | Complex primitives: DatePicker, DateRangePicker, TimePicker, MoneyField and Money, Carousel, RichTextEditor, DataTable and Pagination; stories and tests; Storybook visual baselines and axe | 4–5 |
| **TF-UI-02 total** | One batch gate | **13–17 (L)** |
| TF-UI-03 | Chrome: header, left dock with the liquid indicator, right dock nav, bottom bar, floating action, profile menu, footer, search; Ops console layout | 4–5 (M–L) |
| TF-UI-10 / 11 / 12 | Customer web screens, deleting their legacy CSS | 4–5 / 5–7 / 6–8 |
| TF-UI-20 | Pro | 6–8 |
| TF-UI-30 / 31 | Ops screens; master data in the list-and-modal pattern | 7–9 / 4–5 |
| TF-UI-40 | Product-specific screens (Seller Hub, marketplace, R3 console) | 5–7 |
| TF-UI-50 | Visual and axe sweep, e2e markup updates, the owner's review of the captures | 3–4 |

Order:
1. Nothing is built before the owner approves this ADR (F-9).
2. TF-UI-02 (a) to (c) together give every existing screen the new colours and shapes: the first visible result.
3. TF-UI-02 (d) and (e) can then run as two parallel worktrees.
4. TF-UI-03 starts once (d) has Button, Dialog and Glass.

## Alternatives considered

| Option | Why not |
|---|---|
| **CSS Modules over the same tokens** (no utility engine) | The closest runner-up: native, zero dependency, Turbopack-native. But every design value (radius, shadow and spacing across about 300 screens) has to be re-expressed by hand with no shared scale, the hand restyling F-5 rejected in option (B). About 300 screens would add thousands of lines of per-screen CSS with no compile-time check of token names |
| **vanilla-extract** | Typed tokens, zero runtime and a theme contract would suit us well. But its Next plugin is a webpack plugin, which Next 16's default Turbopack build does not run (vanilla-extract issue #1367). Opting the four apps out of Turbopack to use it is the wrong trade |
| **StyleX** | The same bundler problem (a Babel or unplugin step); runtime colours would need inline variables; a small ecosystem outside Meta |
| **Panda CSS** | Viable: build-time, typed recipes, PostCSS so Turbopack is fine. Not chosen because its vocabulary is less widely known, it adds a generated `styled-system` folder per app, and its ecosystem and agent familiarity are much smaller than Tailwind's for the same output |
| **Radix Primitives** | Good dialogs and selects, but no date picker, time field, number field or combobox, and Radix's pace slowed after 2024. RAC covers the whole set with stronger internationalisation |
| **Base UI** | A stable, well-maintained Radix successor, but it also lacks date and time pickers; mixing two headless libraries is worse than one complete one |
| **Ark UI** (zag.js) | Complete, including the date picker, but paired mainly with Panda, and its state-machine model adds weight with no gain over RAC for us |
| **Hand-rolled primitives** | The existing native `<dialog>` and `<input type="date">` (23 files) are honest but cannot produce accessible, localised pickers and searchable selects. Re-implementing focus management, typeahead and date segments is where accessibility bugs live; a hand-rolled rich-text editor runs to well over a thousand lines |
| **Tiptap** for rich text | Fine, but Lexical is already in the repo (Payload); one editor is better |
| **framer-motion / `motion`** | Client JS on every chrome page for effects CSS can do; the product's motion rule is already CSS-only |
| **Dark mode on the customer apps** | No dark design exists for them yet; the roles allow it later for `site` without touching components |
| **A separate design-system repository or a published package** | One monorepo, one consumer; workspace packages already give versioning by commit |

## Consequences

**Easier.**
- Building screens: the design's spacing, radius, shadow and type steps are Tailwind's, so agents build every screen with one vocabulary.
- Accessibility of every complex control comes from one maintained library.
- Brand colours stay runtime-configurable, now with a contrast guarantee checked where they are set.
- Emails and PDFs share the apps' values through `print.ts`.

**Harder, or ruled out.**
- Two styling systems coexist until TF-UI-40 ends. Cascade layers keep them ordered, and the shrink check keeps the legacy one from growing.
- Tailwind's reset (preflight) can change unported legacy pages (heading margins, list styles, `img` display). TF-UI-02 (b)'s screenshot sweep and the existing e2e catch these; the fix goes in the legacy layer.
- Runtime colours can no longer be any hex: the console refuses colours that fail AA.
- ADR-0014's "no Tailwind" stands for the configurable core's own packages (`@brand/ui`). This ADR applies to the product's apps and `@brand/site-ui` until the owner chooses otherwise.

**Risks.**
- **RAC's weight on public pages.** Only interactive parts are client components, and the gate's budget check is the guard.
- **Hindi and Kannada built-in strings.** Checked in TF-UI-02; the props carry our labels where RAC lacks them.
- **Glass on low-end phones.** Capped blur and opaque fallbacks.
- **The fonts may change once the first screens are built.** Q8 waits for TF-UI-01.

**Revisit when:**
- vanilla-extract runs under Turbopack and Tailwind proves hard to govern (lint violations or class drift in review);
- RAC's bundle breaks a route budget;
- the owner wants dark mode on the customer apps.

## Questions for the owner (with recommendations)

1. **Q1. The stack:** Tailwind CSS 4 with our tokens, React Aria Components, TanStack Table, Embla, Lexical, lucide; a new `@brand/site-ui`. **Recommended: approve.**
2. **Q2. Exact colour vs AA.** White text on `#ED3F27` is 3.93:1, and `#667781` text on `#FEF9F5` is 4.44:1; both fail AA for normal-size text. **Recommended:** keep `#ED3F27` for fills behind large or bold text (≥ 18.66 px bold or 24 px), icons and decoration. Use `#DA3A24` (4.55:1 with white) for small-text buttons and links, and `#657680` (4.51:1) for muted small text. The difference is barely visible, and the tokens fixture lists both.
3. **Q3. Ops look** (F-7): **recommended:** a console theme (blue `#2563EB`, slate, radius 0.5rem, light greys), as a second surface of the same tokens and components.
4. **Q4. Ops dark theme** (R2-65): **recommended: keep it**, opt-in per browser, derived from the console theme; the default stays light, so the light design is unaffected.
5. **Q5. Runtime colours:** **recommended:** keep `brand.theme.colors.*` for web, Pro and Seller Hub, with the new AA refusal. Ops' console theme stays configuration-only.
6. **Q6. Seeds:** **recommended:** add `secondary`, `tertiary` and `surface` seeds and a `shape` group as a generic schema change (`Generic: yes`). `clay` stays and equals `secondary` here.
7. **Q7. Package:** **recommended:** `@brand/site-ui`, as the plan names it. Its `primitives/` hold no brand value and are marked `Generic: yes`; `chrome/` is product-specific.
8. **Q8. Fonts:** **recommended:** Inter and Poppins (self-hosted), plus Noto Sans Devanagari and Kannada, subject to TF-UI-01's check of what the live pages render. If they render system fonts, keep Inter and Poppins anyway, since they are the brand's intent.
9. **Q9. Motion:** **recommended:** CSS only. The dock's spring and squash are reproduced with transforms; tiny differences from framer-motion's physics are accepted.
10. **Q10. Rich text:** **recommended:** Lexical.
11. **Also to confirm:** the installable app's colours: dark (`#111827` and `#000000`) or the page colour. **Recommended:** the cream page colour (`#FEF9F5`), so the splash screen matches the first paint.

## Owner's decision (2026-10-31)

The owner approved this ADR and unblocked the UI tasks on 2026-10-31 ("11 ui tasks approve them and unblock them"). Every question takes its recommended answer:

- **Q1:** the stack as proposed: Tailwind CSS 4 on our tokens only, React Aria Components, TanStack Table, Embla, Lexical, lucide.
- **Q2:** the brand's exact colours for fills, large text and decoration; the AA shades `#DA3A24` and `#657680` for small text.
- **Q3:** the console theme for Ops.
- **Q4:** Ops' dark theme kept, opt-in, derived from the console theme.
- **Q5:** runtime brand colours for web, Pro and Seller Hub, with the contrast refusal; Ops fixed.
- **Q6:** the `secondary`, `tertiary` and `surface` seeds added (`Generic: yes`).
- **Q7:** the package `@brand/site-ui`.
- **Q8:** Inter and Poppins, plus Noto Sans Devanagari and Kannada. The live font check waits for test logins (F-8); the fallback in Q8 already settles it.
- **Q9:** CSS-only motion.
- **Q10:** Lexical.
- **Manifest colours (item 11):** approved as proposed, the cream page colour `#FEF9F5`.
