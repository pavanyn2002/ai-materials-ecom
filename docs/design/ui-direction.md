# UI direction for R1

| | |
|---|---|
| **Status** | v1.1, 2026-10-14: motion-led (§6) |
| **Applies to** | `apps/web` (storefront and customer area), `apps/pro`, `apps/seller`, new `apps/ops` modules |
| **Inputs** | PRD §13 (principles, design system); `rules/ecc/web/design-quality.md`; ECC `frontend-design-direction` (the owner's "taste" ask); ADR-0014 (tokens and components) |

Decide the direction before the first screen; then defend it on every one. Coherence beats novelty: one brand, one token set, one component library, with a different **tone per surface** because the jobs differ.

## 1. One idea that ties it together

**"Material first, money in plain words."** This is a business about real surfaces (tile, veneer, stone) and about trust with money.
- Every surface shows the actual material or the actual amount before anything else.
- Every amount says where it is and what happens next, e.g. "₹40,000 held for Milestone 2, released when you approve".

## 2. Tone per surface

| Surface | Job | Tone | Signature detail |
|---|---|---|---|
| **Storefront** (`web`) | Browse, compare and buy materials; follow a project | **Editorial showroom**: calm, generous, image-led, like a good materials library | The **swatch tile**: product cards lead with a true-to-texture crop at a fixed 4:5 ratio, a scale bar (`600 × 600 mm`) and price per box with coverage (`₹2,480 / box · 1.44 m²`) |
| **Customer project home** | Know what to do next; trust the escrow | **Calm and certain**: one next-action card, then a timeline | The **money line**: every milestone shows its money state as a sentence plus a three-step track (funded → held → released) |
| **Pro** (vendors, designers) | Run jobs from a phone on site | **Field tool**: high contrast, thumb-reachable, big numbers | The **Today stack**: a single column of due actions with the primary action pinned at the bottom of the screen |
| **Seller Hub** | Keep catalogue, stock and orders right | **Ledger-dense**: tables first, quiet chrome, SLA badges | The **quality meter**: each listing's score with the exact fix next to it |
| **Ops** (existing) | Clear queues fast | **Swiss console** (R0-09, ADR-0015): hairlines, tabular numbers, keyboard-first | Unchanged; new modules reuse the work-queue primitive |

## 3. Typography

Two families at most (`rules/ecc/web/performance.md`):
- **IBM Plex Sans** for interface text and numbers (tabular figures on).
- **IBM Plex Serif** for editorial display only: storefront headings, collection titles, the project home's greeting.

Same family, so the pair agrees on metrics while the serif signals "showroom, not dashboard". Display sizes come from a fluid scale (`clamp`). Body is never below 16 px on mobile, and Indian number formatting (lakh/crore) is used everywhere.

## 4. Colour

The brand seeds stay the source (ADR-0014): **deep green** primary (trust, money safe) and **warm stone** neutral. R1 adds one seed, a **clay accent** (`#b4532a`, terracotta), so the palette is not one hue family. Each colour has one job:

| Colour | Meaning |
|---|---|
| Green | Money safe or held; primary action |
| Clay | Material and editorial emphasis: collection labels, the swatch scale bar, the storefront's highlight |
| Amber (`warning`) | "Waiting for you" |
| Red (`danger`) | A problem: dispute, failed payment, damage |

Status never relies on colour alone: an icon and a word accompany it. Both light and dark themes must feel intentional. Dark is required for Ops in R2 and optional elsewhere.

## 5. Layout and imagery

- **Storefront:** a 12-column editorial grid with deliberate asymmetry. Collection pages alternate a full-bleed room photograph with a dense swatch grid, rather than uniform cards. Fixed aspect ratios (4:5 swatch, 3:2 room) prevent layout shift. Images come from Media variants (320 and 1280 WebP, R1-01) with explicit dimensions.
- **Real imagery only:** product and room photographs, never stock blobs or gradients standing in for content. Empty states use a real line illustration of the object involved (a tile, a box, a site) plus the next step.
- **Pro and Seller:** a single column on mobile; tables collapse into labelled rows below 640 px, with no horizontal scroll.
- **No cards inside cards.** Hierarchy comes from scale and spacing rhythm, not from nested borders.

## 6. Motion

Motion-led, at the owner's request (2026-10-14): motion carries the idea in §1 rather than decorating it. Every movement must show where something comes from, what changed, or what happens next; nothing loops in a working view.

- **CSS only**: keyframes and scroll-driven animations (`animation-timeline`), with no animation library. It costs no script, cannot disagree with server rendering, and works under the strict CSP. The shared keyframes, timing tokens (`--motion-slow`, `--motion-slower`, `--motion-ease-spring`) and utilities (`.ui-enter`, `.ui-reveal`) live in `@brand/ui`.
- **Storefront**: tiles are laid one by one in the hero (the brand's material), and the example money line runs funded → held → released once. The header firms up as the page scrolls, sections arrive as they scroll in, and "How payment works" fills its meter as the steps go by. Hover lifts cards and slides arrows.
- **Ops**: fast and about state. The page arrives in reading order, table rows land in sequence (the first dozen only), the current module's marker settles, and focus glows. The sign-in board plays once, clearing a queue.
- **Transform and opacity only** (plus `clip-path`); never width, height or position.
- **`prefers-reduced-motion`**: every animation sits inside `no-preference`, so with reduced motion content is simply there. Browsers without scroll timelines show everything in place.

## 7. Anti-patterns (refuse in review)

- Purple or blue gradients, decorative blobs, generic hero copy ("Transform your home").
- Uniform card grids with equal emphasis, and stock "atmosphere" photos.
- A one-hue palette.
- Describing features inside the UI instead of letting controls speak.
- Money without its state, or a total without a breakdown on demand (PRD §13.1 rule 2).

## 8. Review checklist (every UI task)

- The first viewport shows the product, material or next action, not marketing.
- Hierarchy supports scanning; numbers are tabular; Indian formatting is used.
- Text fits at 320, 375, 768 and 1440 px; no overflow or horizontal scroll.
- Contrast passes WCAG 2.1 AA; focus is visible; touch targets are at least 44 px; axe finds no serious violations.
- LCP is under 2.5 s on the mobile profile; images are sized and lazy below the fold.
- Every empty, loading, error and success state is designed, with a next step.
- Reduced motion is respected; both themes are checked where both exist.
