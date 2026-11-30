# Client boards — design

| | |
|---|---|
| **Status** | Draft v0.2, 2026-10-21: built against the defaults in §9; v0.2: the link goes to the client's phone or email (Q1) |
| **Plan task** | R2-21 |
| **Inputs** | R2 plan §6 row R2-21 and D21 (the designer orders at trade); `storefront.md` (boards, SF6, SF7); `shared-carts.md` (links, H1–H4); `trade-accounts.md` (the cart's buyer T1, tiers T2, a line's discount T4); `procurement.md` (a trade unit price before GST); `templates.md` (the `board` type); `identity.md` (sign-in by OTP); ADR-0013 (contacts are asked, never stored) |
| **Deployable** | `services/core-api` module `boards` (items' specs and quantities, price settings, client links and decisions, templates and duplicates; migration `0087_client_boards`), wired in `app.ts` to Commerce (buy box, trade tiers, the cart's buyer, the cart), Templates (`board` content) and Identity (`/internal/recipients`); `apps/web` (the designer's board, the client's page `/b/{token}`) |

---

## 1. Purpose and boundary

A designer, architect or contractor already keeps **boards** of products (R1-16). A client board is one they present to their **client**: each item gets a **spec** (finish, size, where it goes) and a **quantity**, and a **price**: the designer's **trade price**, and optionally a **client price** with the designer's margin. The designer **shares** a link to the client's phone or email. The client opens it, **verifies that contact** by signing in with a one-time code, and **approves or rejects** each item, with a comment. The designer then **converts** the approved items into their **own cart**, at trade prices, and bills the client themselves (D21).

It does **not**:
- take the client's money, or the designer's margin: no margin money passes through {Brand} (D21);
- show the client the trade price unless the designer chooses to;
- keep the client's phone or email: the link keeps a keyed hash of it and a hint (ADR-0013);
- copy anything into the client's cart: the shared cart (R2-08) does that, and stays separate.

| # | Invariant |
|---|---|
| C1 | A board's specs, quantities, prices, link and decisions are its owner's; the client reaches it only through a live link, and decides only when verified (C4) |
| C2 | An item's **trade unit price** is the buy box winner's price for the link's place and the item's quantity, less the trade tier's discount of the business the designer buys for (T4), before GST, as procurement prices a job. The **client unit price** is the trade price × (1 + the board's margin), rounded up to the rupee. The client sees what the board's `showPrices` says: `none`, `client` or `trade`; an answer to the client never carries a price its mode hides |
| C3 | A link is 32 random bytes (base64url), kept as its SHA-256; it lives 30 days; a board has at most one live link (sharing again revokes the last); a revoked, expired or unknown link answers 404. The client's phone or email is kept as an HMAC under the platform's key, with a hint for the designer's screen (a phone's last four digits; an email's first letter and domain) |
| C4 | Only a signed-in person whose primary verified contact of the link's kind (phone or email) has the link's HMAC decides, and never the board's owner. A decision is per item: `approved` or `rejected`, with an optional comment (≤ 500); it may change while the link is live; each keeps the unit price the client saw (or null when hidden) and when, and the client is shown it again only while the board's mode still shows that kind of price; a change to the item clears its decisions, so the client decides on what is converted |
| C5 | Converting sets each approved item with a variant and a quantity in the owner's cart (it never adds to a line twice), at the link's place, and the cart is bought for the link's business again (T1, checked as the cart checks it), so the lines price at trade. Items the cart refuses and items with no variant or quantity are reported, not lost |
| C6 | A board made from a platform `board` template, or a duplicate of one's own board, copies items (product, variant, quantity, spec) and the price settings, never a link or decisions; the 20-board limit holds (SF6) |

## 2. Data model (`core_api` schema, migration `0087_client_boards`)

**`moodboards`** gains `margin_bps` (0–10 000, default 0) and `show_prices` (`none` · `client` · `trade`, default `none`).

**`moodboard_items`** gains `quantity` (1–100 000, null until given) and `spec` (≤ 300, the designer's words).

**`moodboard_shares`** (`bsh_…`): `board_id` (cascade), `token_hash` (unique), `contact_kind` (`phone` · `email`), `contact_hmac`, `contact_hint`, `city`, `pincode` (null), `buyer_org_id` (the business the designer bought for when sharing, null for themselves), `expires_at`, `revoked_at`, `first_opened_at`, `converted_at`, `created_at`. One row per board where `revoked_at` is null (a partial unique index, C3).

**`moodboard_decisions`**: (`share_id`, `item_id`) primary key, both cascading; `decision` (`approved` · `rejected`), `comment` (≤ 500), `unit_price_paise` and `price_kind` (`client` · `trade`, both null when hidden), `decided_by` (the client's user id), `decided_at`.

A comment and a spec are people's words: never logged; audit rows carry ids and counts only.

## 3. State machine

A link (`share` in `client-rules.ts`): — → `live` (shared) → `revoked` (the designer revokes it, or shares again) · `expired` (30 days). Converting does not end it: the client may change a decision and the designer convert again (C5 sets, it does not add). Every move audits.

## 4. API

| Route | Auth | |
|---|---|---|
| `POST /v1/me/boards` | customer | gains `templateKey` (a published platform `board` template) in place of `items`; what is not on sale is skipped and said |
| `PUT /v1/me/boards/:id` | the owner | gains `marginBps` and `showPrices`; `name` optional |
| `PUT /v1/me/boards/:id/items/:itemId` | the owner | `sku` (one of the product's variants, or null), `quantity` (or null), `spec` (or null) |
| `POST /v1/me/boards/:id/duplicate` | the owner | `name` (default "<name> (copy)"); C6 |
| `GET /v1/me/boards/:id/client?city=&pincode=` | the owner | Each item's trade and client unit prices at that place, for the cart's buyer now; the live link (the contact's hint, opened, expires) and the client's decisions |
| `POST /v1/me/boards/:id/share` | the owner | `contact` (a phone or an email), `city`, `pincode`; answers the token once (C3) |
| `POST /v1/me/boards/:id/share/revoke` | the owner | Ends the live link |
| `POST /v1/me/boards/:id/convert` | the owner | The approved items into the owner's cart (C5); answers `added` and `skipped` with their codes |
| `GET /v1/board-templates` | signed-in | Published platform `board` templates: key, name, room and items |
| `POST /v1/client-boards/open` | public, 30 a minute | `token`; the board as the client sees it (C2), no decisions; records the first opening |
| `POST /v1/client-boards/review` | signed-in, 30 a minute | `token`; the same, with `verified` and, when verified, the client's decisions |
| `POST /v1/client-boards/decide` | signed-in, 30 a minute | `token`, `decisions` (1–60: `itemId`, `decision`, `comment`); C4 |

## 5. Prices (`client-rules.ts`, pure)

- `tradeUnitPaise(pricePaise, tierDiscountBps)`: `priceGoodsLine` for one unit at the tier, before GST, as `procurement.ts` does.
- `clientUnitPaise(trade, marginBps)`: `ceil(trade × (10 000 + margin) ÷ 10 000)` up to the next 100 paise.
- `shown(mode, trade, client)`: `none` → null; `client` → the client price; `trade` → the trade price, with its kind.
- A product item without a variant, or a variant with no offer at the place, has no price (`null`): the client sees it without one and may still decide on it.

## 6. Calls to other modules

Commerce, through the boards' client ports: `price(variantIds and quantities, place, buyerOrgId)` (buy box and tier discount), `buyerNow(customerId, memberOrgIds)` and `chooseBuyer(…)` (the cart's buyer, T1), `cartSet(customerId, line, place)` (C5). Catalogue: `variantIdsBySku`, the product's variants. Templates: published `board` templates. Identity: `POST /internal/recipients` (`users:contacts:read`, already core-api's) for the client's primary verified phone and email, asked on each review and decision, never stored (C3). The platform's HMAC key (`crm.hmacKey`).

## 7. Failure modes

| Case | Behaviour |
|---|---|
| The client is not signed in | The page shows the board and asks them to sign in with the phone or email it was shared with; it then comes back to the link |
| Signed in with another contact | `verified: false`; the page says to sign in with the phone or email the board was shared with, without showing which |
| The owner opens their own link | They see it as the client would; deciding answers 403 `OWN_BOARD` |
| Identity cannot be reached | Review and decide answer 503; nothing changes |
| An item removed after the client decided | Its decision goes with it (cascade); converting never sees it |
| A variant off sale, or the cart full, at converting | That item is skipped with the cart's code; the others go in |
| The designer left the business, or it lost trade status | Converting still fills the cart, at list prices, for the designer themselves, and says why (`not_a_member`, `not_verified`) |
| Converting with no link (or only revoked ones) | 409 `NO_LIVE_LINK`: decisions are the latest link's that is not revoked, live or expired |
| A link guessed or replayed | 32 random bytes; opening is rate-limited per address; a stale link answers 404 |

## 8. Tests

- Pure (`client-rules.test.ts`): trade and client prices, rounding, what each mode shows, the link's life.
- Integration (`client-boards.test.ts`): specs and quantities; prices for a trade buyer; the link (one live, revoke, expiry, 404s); the client's verification (match, mismatch, the owner refused, Identity down); decisions and their change; converting (set, not added; skipped reported; the buyer chosen); duplicates and templates; another customer's board absent.
- Apps: web (`client-boards.test.tsx`: the client's page per mode, the designer's settings and convert answer).
- Playwright (`client-boards.spec.ts`), **the plan's verify**: a designer builds a board of five → shares → the client signs in with the emailed code (local phones get no readable code) and approves three of five → the designer converts → the cart holds those three at trade prices; the client's page shows no trade price.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | How the client proves who they are | **Sign in with a one-time code (Identity's login) to the phone or email the board was shared with**: it finds or makes the client's account, and reuses Identity's code limits and Comms. The plan asks for the phone; email is taken too, as sign-in takes either, and is what the local stack's tests can read (Mailpit). A board-only code from core-api would need its own codes, limits and sending |
| Q2 | A link's life | **30 days**, one live link per board |
| Q3 | Margin | **One margin per board**, before GST, rounded up to the rupee; per-item client prices wait for a designer asking |
| Q4 | Board templates | **Platform templates, one per room**, authored by Ops in Templates (`board` content: a room and up to 60 products by slug). None are seeded: the local catalogue has no products until sellers list them |
| Q5 | Where prices are for | **The city the designer shares for**, kept on the link, and the business they bought for then |
