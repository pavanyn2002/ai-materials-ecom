# Shared carts — design

| | |
|---|---|
| **Status** | v1.1, 2026-10-19 (review: the token in the body, not the path; counters in the row) |
| **Plan task** | R2-08 |
| **Inputs** | The cart share link (`/c/:token`); `storefront.md` (cart, checkout); `marketplace-orders.md` (checkout, M1); plan D12 (no money through anyone but the buyer and the platform); R2-21 (client boards: a designer's priced presentation, distinct) |
| **Deployable** | `services/core-api` (Commerce: shared carts), `apps/web` (sharing from the cart, the shared page `/c/{token}`, the sharer's list) |

---

## 1. Purpose and boundary

A contractor or designer fills a cart with the materials a job needs and **shares it as a link** with the person who pays (the homeowner, a client). The recipient opens `/c/{token}`, sees the materials with **today's prices and delivery dates** for their place, and taps **Approve and pay**: the lines are copied into **their own** cart and they check out as anyone does. The sharer sees when the link was opened and when it was bought.

No money moves through the sharer (D12): they are not paid, credited or charged, and the recipient's checkout is theirs alone. A shared cart is a list, not a reservation: nothing is held, and prices are whatever they are when it is opened.

| # | Invariant |
|---|---|
| H1 | A link is unguessable (32 random bytes), stored only as its hash, valid 14 days, revocable by its sharer; an expired or revoked link shows nothing (404) |
| H2 | What the link shows is priced now, at the recipient's place, by the buy box; nothing is stored about prices |
| H3 | Taking a shared cart copies its lines into the recipient's own cart (their quantity replaced for the same variant, others kept) and nothing else: the checkout re-checks everything as always |
| H4 | The sharer learns only that it was opened (first and last time, how often) and that it was bought (a checkout paid by someone who took it); never who, beyond that |

## 2. Data model

`commerce_shared_carts`: `id` (`shc_`), `sharer_id`, `token_hash` (unique, SHA-256 of the token), `lines` (jsonb: variant and quantity, at most 100), `note` (≤ 300, the sharer's words to the recipient), `expires_at`, `revoked_at`, `first_opened_at`, `last_opened_at`, `opened_count`, `taken_count`, `bought_at`, `created_at`.
`commerce_shared_cart_takes`: `shared_cart_id`, `customer_id`, `taken_at` (one row per recipient), so a checkout the recipient pays within 7 days marks the share bought.

## 3. Flows

- **Share.** `POST /v1/cart/shares` (signed in, 20 a minute) snapshots the sharer's cart lines (variant and quantity, at most 100: `CART_TOO_LARGE`) with an optional note; answers the link once (`/c/{token}`). An empty cart is refused (`CART_EMPTY`). At most 50 live links per sharer, counted under a per-sharer lock.
- **Open.** `POST /v1/shared-carts/open` with `{token, city, pincode}` (public, 30 a minute per address; the token travels in the body so request logs never hold a live link): the lines priced now through the buy box at the place (each line: product, variant, quantity, the winner's price and delivery days, or "not sold here now"), the total of what can be bought, and the note. Records the opening (the count is incremented in the row, so simultaneous openings each count).
- **Take.** `POST /v1/shared-carts/take` with `{token, city, pincode}` (signed in, 30 a minute): copies the lines into the taker's cart with each line's winning offer at their place; lines not sold there are skipped and named in the answer. Records the take. The web then goes to the cart.
- **Bought.** When a checkout is paid, a share its customer took in the last 7 days (and that is not yet bought) is marked bought.
- **Manage.** `GET /v1/cart/shares` lists the sharer's links with their status; `POST /v1/cart/shares/{id}/revoke` revokes one.

## 4. Failure modes

| Case | Behaviour |
|---|---|
| A product in the share was withdrawn | Shown as "no longer sold"; skipped when taken |
| The sharer takes their own share | Allowed (it copies into their own cart); not counted as bought |
| A token is guessed or replayed after expiry | 404, as for an unknown one; the hash lookup is constant work |
| A chat app unfurls the link | The web page renders the share, so the preview counts as an opening; "opened" means the link was fetched, not necessarily read by a person |

## 5. Tests

Commerce: share snapshots the cart and answers a token whose hash alone is stored; open prices at the recipient's place and records the opening; expired and revoked links are 404; take copies into the taker's cart and skips lines not sold there; a paid checkout of a taker marks the share bought; the sharer's list and revoke; the limits. Web: share button, the shared page's summary, take and go to the cart (unit). Playwright: a contractor shares a cart, a customer opens the link and checks out with those lines.
