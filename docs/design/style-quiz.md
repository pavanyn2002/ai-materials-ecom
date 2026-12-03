# Style quiz and personalisation — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-22: to be built against the defaults in §9 |
| **Plan task** | R2-13 |
| **Inputs** | R2 plan §6 row R2-13, U1 (style profiles live in Growth), §5.1 (no AI here); PRD §5.1 (style quiz that personalises collections and the home feed); `growth.md` (the module, its sweep and settings); `storefront.md` (guest cookies, SF7: a guest board moves once by its reference); `marketplace-operations.md` (collections, M3; the homepage's featured collections); `client-boards.md` (boards); `projects.md` (a request's `answers`; a Projects note, not in this tree); `media.md` (`catalogue_image`); Identity's consents (`services/identity/src/consents.ts`, compliance note §5.7) |
| **Deployable** | `services/core-api` module `growth` (style images, profiles; migration `0089_style_profiles`, number assigned at build if R2-19 adds another), `catalogue` (collections' style and room tags, same migration); `services/identity` (consent purpose `personalisation`; no migration: `consents.purpose` is text) and `packages/contracts` (the purpose in `identity.consent.recorded.v1`); `apps/web` (the quiz, the home and category order, the request prefill, the `web_style` cookie); `apps/ops` (style images, collection tags) |

---

## 1. Purpose and boundary

A shopper who does not know the words for their taste swipes through about 24 room photos in two minutes. From the likes, Growth keeps a **style profile**: up to two styles and up to three rooms. It then:

1. **Orders collections** by it: the homepage's featured collections and a category page's placed ones show the best match first.
2. **Learns** from the person's boards and delivered orders, only while they consent to personalisation.
3. **Prefills the interiors request**: a new project request for an interiors service starts with "Style: Scandinavian, Modern · Rooms: living, bedroom", which the customer can change or clear. Requests for services belong to the platform's other product, Projects, so this third use is not part of this product ([editions.md](editions.md) E-D6: the quiz is shared).

A visitor who is not signed in can take the quiz; the answers stay in a cookie until sign-in, then move into the account once.

It does **not**: use AI or embeddings (plain counts, §5); hide or add a collection or product (it only reorders); tag products one by one (a product's styles come from the collections that hold it); show the profile to vendors (only the request the customer sends); personalise search results or prices.

| # | Invariant |
|---|---|
| ST1 | Styles come from a fixed list, `STYLES` (§9 Q2), and rooms from the catalogue's `room` values (`living`, `bedroom`, `kitchen`, `bathroom`, `outdoor`, `commercial`). Images and collections are tagged only from these lists |
| ST2 | A quiz is 12–30 answers `{ imageId, liked }`, each on a different active deck image. Answers are stored as given and scored on read (§5), so an image retired or retagged later counts as it is now; a retired image's answer counts for nothing |
| ST3 | Boards and orders count only while the person's `personalisation` consent is granted. The consent is recorded in Identity's `consents` table and mirrored in Growth as `learning_since` from `identity.consent.recorded.v1`. Nothing learnt is stored: withdrawn, the next read uses the quiz alone |
| ST4 | A signed-out quiz lives only in the visitor's `web_style` cookie. At sign-in it moves once, by its reference (as SF7): a quiz newer than the account's replaces it, an older one is dropped, and the same reference sent again answers the same profile |
| ST5 | Personalisation only reorders, and the sort is stable. With no profile, or Growth not answering, the order is today's (the CMS's order on the homepage, newest first on a category page) |
| ST6 | (Projects only.) The request is only prefilled. It travels as `request.answers.style` and `request.answers.rooms` (≤ 500 characters each), which the customer sees and can edit before sending; nothing else about the project changes |
| ST7 | A profile is personal data. It is never logged; audit rows carry only ids and counts; `DELETE /v1/me/style` and the account's erasure remove it |

## 2. Data model

**`catalogue_collections`** gains `styles` and `rooms` (text[], default `'{}'`, each ≤ 3, values from ST1; CHECK). Curated and smart collections (R2-14) carry them alike.

**`growth_style_images`** (`sti_…`): `media_id` (a public `catalogue_image` Ops uploaded through Media), `style`, `room`, `alt` (≤ 120), `status` (`active` · `retired`), `created_by`, timestamps. Index (`status`, `style`). Unique `media_id`.

**`growth_style_profiles`**: `user_id` (PK), `answers` (jsonb, ST2, null until a quiz), `quiz_taken_at`, `quiz_ref` (the guest cookie's reference, ≤ 64, null when taken signed in), `learning_since` (null: no consent), `updated_at`. Unique (`user_id`, `quiz_ref`).

**`web` cookie `web_style`** (httpOnly, `Lax`, 90 days, < 2 KB, added to storefront.md §2): `{ ref (UUID), takenAt, answers ≤ 30, styles ≤ 2, rooms ≤ 3 }`. `styles` and `rooms` are the preview's answer, so the home needs no call. A tampered cookie only reorders its own visitor's page; a malformed one reads as empty.

## 3. State machines

- A style image: `active` ↔ `retired` (Ops; audited).
- A profile: none → `quiz` (taken or moved in) → `quiz` replaced by a newer one; `learning_since` set and cleared only by the consent event. `DELETE` removes the row; a later consent event creates it again with no answers.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/style/deck` | public | Up to 24 active images: 3 per style at most, varied by room, in random order; `{ id, url, alt }` only. Fewer than 12 active: 404 `QUIZ_UNAVAILABLE` (the web hides the quiz) |
| `POST /v1/style/preview` | public | `{ answers }` (ST2) → `{ styles, rooms }`; nothing stored. Rate-limited as other public writes |
| `GET /v1/me/style` | customer | `{ styles, rooms, quizTakenAt, learning }`, with boards and orders counted when ST3 allows |
| `PUT /v1/me/style/quiz` | customer | `{ answers, takenAt, clientRef? }`; ST4's merge; answers the profile |
| `DELETE /v1/me/style` | customer | Removes the profile (ST7) |
| `GET/POST /admin/growth/style-images`, `PUT /admin/growth/style-images/:id` | `catalogue:manage` | Tag, change and retire images; the same team and permission that upload `catalogue_image` and run collections |
| `POST/PUT /admin/catalogue/collections` | `catalogue:manage` | Gain `styles` and `rooms` (ST1) |
| `GET /v1/catalogue/collections`, `/:slug` | public | Answer `styles` and `rooms` |
| Identity `PUT /v1/me/consents` | the user | `purpose` gains `personalisation` (optional, off until given) |

## 5. Rules (pure, `growth/style-rules.ts`)

- **Quiz score** per style `s`: `q(s) = (likes − passes) / shown`, over the answers whose image is active and tagged `s`; −1 to 1, and 0 when none were shown.
- **Learnt share** (ST3 only): the products in the person's boards' items and in their delivered marketplace orders of the last 365 days, distinct and at most the newest 200. `l(s)` = the share of those products held by a published collection tagged `s`.
- **Score** `= q(s) + l(s) / 2`. The profile's `styles` are the two best scores above 0, with ties broken by `STYLES` order. Its `rooms` are the up to three rooms with the most likes. With no quiz and fewer than 3 learnt products, the profile is empty.
- **Collection order** (`apps/web/src/lib/storefront/style.ts`, also pure): a collection's affinity is 2 if it is tagged with the first style, 1 if with the second, plus 1 if it shares a room. Collections are then sorted by affinity, highest first, keeping the existing order among equals (ST5).
- **Prefill** (Projects only): the style labels joined with ", ", and the rooms likewise, for services whose `trade` is `interiors`.

## 6. Calls to other modules

All are wired as ports in `app.ts`, as Growth's are today:

- **Boards:** a person's board items' product ids.
- **Commerce:** a customer's delivered marketplace order lines in the last 365 days, as product ids (from `materials_orders`, `delivered_at` set, status `delivered`, `claimed` or `released`).
- **Catalogue:** the published collections holding given products, with their tags.
- **Media:** image URLs.
- **Identity:** `identity.consent.recorded.v1` reaches core-api's consumer (add it to `EVENT_ROUTES` beside Comms). `growth.handleEvent` sets or clears `learning_since`, as Comms' `followMarketingConsent` does.

The web home reads `GET /v1/me/style` when signed in, or the cookie when not. The sign-in action sends the cookie to `PUT /v1/me/style/quiz` and drops it on a 2xx or a 400.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Growth down or slow (> 300 ms) on the home or a category page | Today's order (ST5); the page never waits on it |
| The quiz move fails at sign-in | Sign-in succeeds and the cookie stays; the account's style page offers "Keep your quiz answers" |
| Two tabs move the same quiz | Both send its reference; the second gets the first's profile (ST4) |
| The consent event arrives late or twice | Learning starts when it arrives; a repeat changes nothing (the consumer applies each event once) |
| An image is retired after people answered it | Their answers to it stop counting (ST2); their profiles are rescored on the next read |
| An interiors service already asks 9 or 10 questions (Projects only) | The prefill fills only what fits within the 10-answer limit (`style` first) |
| No collection is tagged | Every affinity is 0, so the order is unchanged |

## 8. Tests

- **Pure:** quiz scores, including retired images and ties; the learnt share; an empty profile under the thresholds; collection order is stable; the merge picks the newer quiz; prefill within 10 answers.
- **Integration:** boards and orders count only after a `personalisation` consent event and stop at once after a withdrawal; the same `clientRef` twice gives one profile; the deck has at most 3 per style and none retired; admin routes are permission-checked and audited (`authz:coverage`); collection tags are validated.
- **Identity:** `personalisation` is recorded, withdrawn and emitted, like `marketing`.
- **Playwright (the plan's verify):** a signed-out visitor takes the quiz, liking only Scandinavian images. The homepage's tagged Scandinavian collection moves first. The visitor signs in and the profile carries the quiz (merged). Axe runs on the quiz. (The plan's verify went on to the interiors request, which is Projects'.) The guide spec `apps/web/e2e/guide/find-your-style.spec.ts` walks the quiz in this product.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Which consent lets boards and orders shape the profile | **A new optional Identity purpose, `personalisation`**, off until given, asked on the quiz's result screen and in account preferences. The quiz itself is data the person gives for this purpose, so it needs no toggle. Adding the purpose means a new privacy-notice version (`PRIVACY_NOTICE_VERSION`): **owner and legal to confirm** |
| Q2 | The style list | **8 styles:** `modern`, `minimal`, `scandinavian`, `industrial`, `contemporary_indian`, `traditional_indian`, `boho`, `classic`. Changing it is a code change |
| Q3 | Weights | **Quiz 1, learnt ½**; boards and orders over 365 days; no decay |
| Q4 | Which requests are prefilled | **Services whose trade is `interiors`** only (Projects) |
| Q5 | Keeping a signed-out quiz | **The `web_style` cookie** (90 days, as `web_board`), not a server-side guest id: nothing about a visitor is kept on our side before sign-in |
