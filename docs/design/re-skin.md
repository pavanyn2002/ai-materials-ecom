# Re-skin with new chrome — design

| | |
|---|---|
| **Status** | Built v1.0, 2026-11-28 (chrome and tokens half; the landing pages half adds its own section below) |
| **Plan task** | TB-02 (`PRODUCT_PLAN.md` §4, Phase FN) |
| **Inputs** | ADR-0025 (the design system's stack: tokens, React Aria, Tailwind 4, the chrome package); `ui-direction.md`; `ops-dark-theme.md` (R2-65); `configuration.md` §10 S4 (runtime `brand.*` colours) |
| **Deployable** | `packages/brand-config` (theme seeds), `packages/design-tokens` (`@brand/tokens`: generated tokens, fonts), `packages/site-ui` (`src/chrome/*`), and the frames of `apps/web`, `apps/pro`, `apps/seller` and `apps/ops` |

---

## 1. Purpose and boundary

The product is being made neutral (owner, 2026-11-25). TB-02 replaces the old glass look with a neutral construction-industry one: new palette and open fonts in the design tokens, no see-through ("glass") surfaces, and a new header, navigation bar, mobile bar, footer and Ops sidebar in place of the docks. Every screen keeps its flow: routes, links, accessible names, landmarks, skip links and keyboard paths are unchanged unless this note says so.

**Not here:** the brand name, legal identity, logos and package names (TB-01 renames them); the home and service landing pages (the other half of TB-02, below); the screens themselves, which take the new look through the tokens and the legacy aliases with no edit.

| # | Invariant |
|---|---|
| I1 | Every declared text and background pair reaches WCAG AA (4.5:1 text, 3:1 large text and focus) on both surfaces, light and dark; `@brand/tokens` and `@brand/config` tests enforce it |
| I2 | No surface is see-through: no `backdrop-filter`, no glass tokens, no `Glass` component |
| I3 | Fonts are open-licence (SIL OFL 1.1), self-hosted and loaded with `next/font/local`; nothing is fetched from a font host at build or run time |
| I4 | The current page is marked in words (`aria-current="page"`) and by shape (a 3 px rule), never by colour alone (WCAG 1.4.1) |
| I5 | No horizontal page overflow at 320 px: a long navigation scrolls inside its own bar |

## 2. Palette

Seeds in `packages/brand-config/src/brand.config.ts`; the token build derives the roles (ADR-0025 D3). Every fill carries its text unshaded (no capped shading), which a test now asserts.

| Seed | Site (web, Pro, Seller Hub) | Console (Ops) | Role it drives |
|---|---|---|---|
| primary | `#1f5f8b` steel blue | `#1f5f8b` | `brand`: buttons, links, focus ring, current-page rule |
| secondary | `#c2561a` safety orange | `#c2561a` | `signal`: calls to act, counts |
| tertiary | `#e8a317` safety ochre | `#e8a317` | `highlight`: ratings, the 4 px rule atop the header, footer and sidebar |
| neutral | `#6b6a66` warm concrete | `#646b72` cool concrete | borders, sunken greys, dark-theme grounds |
| success / warning / danger | `#2f7a45` / `#b7791f` / `#b42318` | `#23794a` / `#a76200` / `#b42318` | status |
| clay | `#a0522d` brick | `#1f5f8b` | material and current place, as text and lines |
| paper (page) | `#f5f4f1` light concrete | `#f4f5f6` | page |
| surface (sunken) | `#e9e7e2` concrete | `#e8eaec` | panels, wells, the footer and the Ops sidebar |
| ink body / muted / subtle | `#1d2125` / `#4a4f54` / `#61666b` | `#16191c` / `#454b51` / `#5b6168` | text |

Contrast of the pairs the chrome leans on (WCAG 2 ratio, light theme):

| Pair | Site | Console |
|---|---|---|
| ink on page | 14.73 | 16.17 |
| ink-muted on page | 7.52 | 8.09 |
| ink-muted on surface-sunken (footer, sidebar) | 6.70 | 7.32 |
| ink-subtle on page | 5.27 | 5.73 |
| white on brand (`#1f5f8b`) | 6.84 | 6.84 |
| white on signal (`#c2561a`) | 4.53 | 4.53 |
| ink on highlight (`#e8a317`) | 7.47 | 8.14 |
| brand-ink (links, focus) on page | 6.22 | 6.27 |
| brand-ink on surface-sunken | 5.54 | 5.68 |
| signal-ink (`#a94b17`, orange text) on page | 5.15 | 5.00 |
| danger-fg on page | 5.98 | 6.02 |

The focus ring is the focus colour at 75% composited over the ground; the token test checks it keeps 3:1 on the page and on a card, both surfaces, light and dark. Ops' opt-in dark theme is derived from the console seeds as before and passes every pair.

Shape: radius seed `0.375rem` on both surfaces, so controls are 4 px and containers 10 px (squarer than before). Shadows keep Tailwind's hueless steps.

Runtime colours (R2-75) still apply to the site surface; the Settings console's AA refusal is unchanged. The shipped `brand.theme.colors.*` defaults follow the new seeds.

## 3. Fonts

| Face | Use | Files (`packages/design-tokens/fonts`) | Licence |
|---|---|---|---|
| IBM Plex Sans | text, figures and headings | `IBMPlexSans-{Regular,Medium,SemiBold,Bold}.woff2` (Latin and Latin Extended, the rupee sign included; restored from the repository's own history, commit `37d69253`'s parent) | SIL OFL 1.1 (`OFL-IBMPlex.txt`) |
| IBM Plex Mono | codes and amounts in Ops tables | `IBMPlexMono-{Regular,Medium}.woff2` | SIL OFL 1.1 (`OFL-IBMPlex.txt`) |
| Noto Sans Devanagari, Noto Sans Kannada | Hindi and Kannada, by `unicode-range` | unchanged | SIL OFL 1.1 |

Inter and Poppins and their licence files are removed. Headings use the text face: when `fonts.heading` equals `fonts.sans`, the token build points the heading stack at `--font-face-sans`, so each app loads one set of files (`src/app/fonts.ts` no longer declares a heading face). Web keeps `display: optional` with preload (the LCP rule, W7); the other apps swap.

## 4. Chrome

All in `packages/site-ui/src/chrome/`; `docks.tsx` and `indicator.ts` are deleted, `primitives/glass.tsx` became `primitives/icon.tsx` (the `Icon` component only).

| Piece | Module | What it is |
|---|---|---|
| `SiteHeader` | `site-header.tsx` (server) | Opaque, `sticky top-0`, 3.5 rem on a phone and 4 rem from `md` including its 4 px ochre top rule, so the apps' `scroll-padding-top` and `lg:top-24` rails keep their measures. Brand first (the e2e reads the banner's first link) |
| `SiteNav` | `site-nav.tsx` (server-safe, no hooks) | From `md`, a bar of text links under the header; it scrolls away with the page. Current link: `aria-current`, semibold, 3 px steel rule beneath. A long list scrolls inside the bar (thin scrollbar, inset focus ring). Optional "More" disclosure at its end, outside the scroll box so its panel is never clipped. Replaces `LeftDock` and `RightDockNav` |
| `MobileBottomBar` | `site-nav.tsx` | Below `md`, fixed, opaque, 4.5 rem plus the safe area; current item has a steel rule above it and a soft steel fill. No travelling indicator |
| `MenuDisclosure` | `site-header.tsx` | `<details>` that opens without scripts: the phone's "Menu" and the bar's "More" (`variant`). `DisclosureDismiss` (client) closes it on Escape (focus back on the summary), a press outside, or a link chosen |
| `SiteFrame` | `site-header.tsx` | Orders header, nav bar, content, footer, overlays; pads the content above the bottom bar. The `dock` prop is gone; `nav` takes its place |
| `ProfileMenu`, `FloatingAction` | `menus.tsx` (client, React Aria) | Same behaviour; a square outlined account button and a square signal-orange help button |
| `SiteFooter` | `site-footer.tsx` (server) | A concrete band under the ochre rule: brand, line and contact (with a steel-grey edge) in the first column, link columns beside them from `lg`, the legal row last. Ink and muted ink only (AA on the sunken surface) |
| `ConsoleLayout`, `ConsoleSidebar` | `console.tsx` (client) | The Ops and Seller Hub sidebar on the sunken concrete under the ochre rule; the current link is a white tab with a 3 px steel edge at the start side; each section's list is named by its title (`aria-labelledby`). Header and drawer as before (`shell__bar`, "Ops modules", "Open the menu", "Close the menu" unchanged) |

`styles.css` loses the glass rules and the dock indicator's spring and squash; the overlays', popovers', toasts', skeletons' and drawer's motion stay, all under `prefers-reduced-motion: no-preference`.

Forced colours: every current-page mark is a border, which forced-colours mode draws in the system colour while transparent borders stay transparent, so the mark survives.

## 5. What changed per app

| App | Change |
|---|---|
| web | `site-chrome.tsx`: `SiteShell` passes `nav={<SiteNavBar …/>}` (the old dock's items, and the old right dock's cart, payment, help and addresses behind "More"); the header, phone menu, bottom bar, floating action and footer keep their items and words. `chrome-client.tsx`: `SiteNavBar` replaces `SiteDock` and `SiteMoreDock`. `fonts.ts`: Plex Sans. `globals.css`, `app.css`: comments only |
| Pro | `(app)/layout.tsx`: `nav={<ProNavBar …/>}` with team, performance and referrals behind "More" (were the right dock); the business chip squared. `chrome.tsx`: `ProNavBar` replaces `ProDock` and `ProMoreDock`. `fonts.ts`: Plex Sans |
| Seller Hub | Takes the new sidebar through `ConsoleLayout`; `fonts.ts`: Plex Sans; comments |
| Ops | Takes the new sidebar and header through `ConsoleLayout`; `fonts.ts`: Plex Sans and Mono; comments |
| CMS | No change: Payload's admin uses none of the chrome or tokens |

## 6. Tests

- `@brand/config`: the shipped palette needs no capped shading (new); the Q2 shading test now uses its own seeds; the refusal tests use page colours the new greys fail on.
- `@brand/tokens`: the tokens fixture checks the palette above; radius steps from `0.375rem`; the heading stack names the text face; glass tokens gone.
- `@brand/site-ui`: chrome tests for the navigation bar (current mark, count, "More" outside the scroll box, the given link), the bottom bar, the disclosures' dismissal, the frame's order and stickiness; stories updated (`Icons` replaces "Glass and icons").
- e2e: no locator changed. The specs read the banner's first link, the phone's "Menu" summary and its navigation, "Policies", "Ops modules", "Settings sections" and the `shell__bar` class, all kept.
- Visual baselines (`packages/site-ui/visual/baselines/`): every story changes colour, so the baselines are removed and the visual gate's run writes new ones as a patch to review (the config's `updateSnapshots: 'missing'`).

## 7. Decisions taken unattended

| # | Decision | Why |
|---|---|---|
| D1 | Steel blue for actions, safety orange for calls to act, ochre as the accent rule, on concrete greys | Reads as construction without a hazard-stripe cliché; blue keeps links and focus conventional; every fill passes AA unshaded |
| D2 | Same blue in Ops; cooler greys there | One product family; Ops stays a calmer working surface |
| D3 | IBM Plex Sans for text and headings; Plex Mono kept | OFL, engineered and legible at small sizes; already in the repository's history (no download); one family means one set of files to load |
| D4 | Radius 0.375 rem on both surfaces | A firmer, more industrial shape; one value to maintain |
| D5 | Header sticky, navigation bar under it scrolls away | Keeps the sticky part at the old 3.5/4 rem, so no page's scroll padding or sticky rail moves; no fixed-header padding |
| D6 | "More" and the phone menu stay `<details>` (with a small script for Escape and outside presses) | Works without scripts and in older browsers; a popover needs a polyfill this repo does not ship; the e2e reads the summary. A summary is announced less consistently than a button: accepted |
| D7 | The floating help button kept, squared | Its call-us and help shortcuts are a flow; removing it would change Pro's pinned-action spacing |
| D8 | Visual baselines deleted rather than kept stale | They can only be written on the gate VM (Linux fonts); a deleted baseline is the documented way to have the gate write it |
| D9 | No old product name added; existing names (the UI package, story titles) left for TB-01 | The plan splits the rename into TB-01 |

## Landing pages

The customer web's home page (`/`) and its service landing pages (`/services`, a group's page and a
service's page under `/services/<slug>`) redone as a neutral construction-industry marketplace. The
pages are built only from the semantic tokens (`bg-surface`, `bg-surface-sunken`, `text-ink*`,
`border-border*`, `brand`, `signal`, `highlight`, `success`, `rounded-container`,
`rounded-control`, `shadow-raised`) and the existing `@brand/site-ui` / web components, so the new
palette, fonts and radii from the design tokens apply without a change here. No colour, font or
radius value is written in these pages.

### Direction

"Site ledger": solid surfaces, hairline rules and numbered rows rather than floating cards; large
tabular numbers for facts; the drawn material swatches (`showroom.css`) as the only texture; one
highlight rule as the accent (under the hero's emphasis and on top of the call-to-action band). No
glass or frosted surfaces, no gradient or blob decoration, no stock photography. This keeps
`ui-direction.md` §1 ("material first, money in plain words") and §7's refusals.

### Home page structure (top to bottom)

| # | Section | Content source | Leads into |
|---|---|---|---|
| 1 | Hero (`h1#hero-title`): city eyebrow, title, line, service search, two calls to action, facts | CMS `homepage.heroTitle` / `heroText` (ours when absent or only the product name); home city from the city registry; facts are counts the page already read | `/services?q=`, `/#lead`, `/#how` |
| 1b | Example project (decorative, `aria-hidden`) | Catalogue words only: three milestones with released / held / next states and a paid in → held → released track | none |
| 2 | Trust strip | The escrow policy's facts (R1 plan §5.3, D18) | none |
| 3 | What you can do here (`#offer`): four pillars | Catalogue words | `/#lead`, `/products`, `/pros`, `/#how` |
| 4 | Services (`#services`) | Ops' published service pages plus the CMS pages the homepage features (`homeServices`) | each service page, `/services` |
| 5 | Materials (`#materials`) | Catalogue's top categories (first 8 roots) | each category, `/products` |
| 6 | Featured collections (`#collections`) | CMS slugs, ordered by the visitor's style (unchanged component) | each collection |
| 7 | Quick jobs as a rate card | `offeredPackages(..., { quickJobs: true })`, first 6, price and duration | each quick job, `/quick-jobs`, `/estimate` |
| 8 | How payment works (`#how`) | Catalogue words, five numbered steps in a column beside the head | `/#lead` |
| 9 | How the money works (FAQ) | Catalogue words, native disclosures | none |
| 10 | Cities we serve | City registry, `live` only | each city page, `/cities` |
| 11 | Ready when you are | Catalogue words, support phone from brand config | `/#lead`, `tel:` |
| 12 | Lead form (`#lead`) | Unchanged | the enquiry flow |

Facts in the hero (`lib/home.ts`, `homeFacts`): services open (`services().length`), cities live,
material categories (all Catalogue roots), fixed-price quick jobs. A count of zero, a missing count or
a non-number is left out; with no counts the row is not drawn. No fixed, hashed or invented number
appears.

The `WebSite` JSON-LD, the page metadata and alternates, the lead form, the service search and
every link target are as before.

### Service landing pages

- `/services`: unchanged head and search. With more than one group, a row of links jumps to each
  group's heading, with the group's service count; each group section is ruled, its heading still
  links to the group page, and shows its count and summary.
- Group page: the cover sits wider (`21:9` from `sm`), the cards' titles are `h2` there (they sit
  directly under the page's `h1`), and the empty state is unchanged.
- Service page (Ops' and the CMS's): the same sections in the same order, plus "How your money is
  kept safe" (the escrow policy's three facts) under the story and work items. Highlights become
  a ruled list, steps a numbered rule, "What we price" a panel with a brand top rule.
- Service card: one link around an `<article>` (no other action inside), picture, the name as a
  heading, a line, and "See the service".
- Shared sections (`components/public/sections.tsx`): the eyebrow is spaced capitals after a short
  rule; `StepCards` gains a `column` layout; `CtaBanner` is a solid brand panel under a highlight
  rule (the two decorative blobs are gone); `TrustStrip` is a quiet sunken band with ticks; FAQ and
  feature cards use the container radius without shadows. These also restyle the other pages that
  use them (about, cities, estimate, trade, pros and others), with no change to their structure.

### i18n

Every new string is in `public-home` or `public-services`, in English, Hindi and Kannada (Hindi
and Kannada as machine drafts for review, as the other catalogues). Keys for the old hero cards
and the "difference" section were removed with them. The web i18n manifest in
`@platform/contracts` was regenerated with `pnpm --filter @app/web i18n:manifest`.

### Accessible names the e2e specs rely on

Kept: the home `h1`, the search landmark in `main` with "Search services" and "Search", the "How
the money works" heading, `#collections` and its shelf titles, `#lead`, the `/services` `h1` "The
work we take on", each group as a region named by its heading, the group link by its exact name,
service links named by their title, "What we price" as a complementary region, step headings at
level 3, the breadcrumb. Added to the specs: the pillars region with its `/pros` and `/products`
links (`public-pages.spec.ts`), and the "How your money is kept safe" region on a service page
(`service-pages.spec.ts`).

### Tests

`apps/web/test/home.test.tsx` (facts, hero, example project, pillars, materials, rate card, cities,
re-skinned shared sections) and new cases in `apps/web/test/service-pages.test.tsx` (card link and
heading level, group jump links and counts, the assurance panel). The i18n source, catalogue and
client-pack tests cover the strings.

### Decisions taken unattended

| Decision | Why |
|---|---|
| New hero title "Home building work, paid for as it gets done." replaces the old three-part tagline | The old line was the previous brand's tagline; the new one says what the platform does in plain words. The CMS title still wins when set. |
| Facts are counts the page already reads, shown only above zero | Trust from real data without new API calls; never a fixed or invented number. |
| The hero's example project stays decorative (`aria-hidden`) and has no amounts | The same facts are said in words in "How payment works"; leaving out rupee amounts avoids presenting invented figures. |
| The "difference" six-card section is replaced by four pillars that link into existing flows | The six cards repeated the trust strip and the FAQ; the brief asks to show what the platform does (projects, materials, professionals, held milestones) with calls into existing flows. |
| Pillar "Checked professionals" links to `/pros` | The public professionals directory already exists; no new route. |
| Quick jobs become a ruled rate card; materials keep the swatch tiles | A price list reads as a trade rate card and scans faster; the swatches are the site's only real texture. |
| Shared `sections.tsx` and `service-parts.tsx` were restyled in place rather than copied | One look across the public pages; the structure, props and markup order the tests rely on are kept (`StepCards` only gains an optional `layout`). |
| `PageFrame`'s head is left as it is | It frames every content page (policies, guides, cities); its look follows the tokens, and changing its structure would reach well past the landing pages. |
| Group cards use `h2` titles; elsewhere `h3` | Keeps the heading order without skipped levels under the group page's `h1`. |
| No new motion | `ui-direction.md` §6 motion lives in `@brand/ui`, which is the other half of TB-02; the pages keep hover and focus states only and respect reduced motion. |
