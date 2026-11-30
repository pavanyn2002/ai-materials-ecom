# Sellers' offers and marketing screens — design

| | |
|---|---|
| **Status** | Built 2026-11-26 against the defaults in §8 |
| **Plan task** | FS-07 (`PRODUCT_PLAN.md` §4, "Missing screens"); closes the screen gaps of R1-12, R3-05, R3-06 and R3-07 (advanced templates) in `screens-gap-audit.md` |
| **Inputs** | `offers.md` (§3.1, §4, §5, O4); `sponsored-placement.md` (§3, §7); `seller-promotions.md` (§6, S6, S8); `promotions.md` (P7); `templates.md` (§2, §3) |
| **Deployable** | `apps/seller`, `apps/ops`; no service change and no migration |

---

## 1. Purpose and boundary

The back ends were built and tested; these routes had no screen. This task gives each one a
screen, by role:

1. **Offer-file sync (R1-12, Seller Hub).** `/offers/sync`: an owner pastes or reads a `.csv`,
   or copies its located offers in, checks the file (nothing saved) and applies the valid rows;
   every row's outcome and problems are shown.
2. **An offer's movements and the buy box (R1-12, Ops).** `/commerce/offers/{offerId}`: the
   offer's facts, its stock movements newest first, and the buy box for its product in a city
   (the winner, the others in order, every offer left out with why), asked again for another
   city, PIN code or quantity.
3. **A sponsored campaign's own page (R3-05, Seller Hub).** `/ads/{id}`: facts, today's spend,
   our note; a draft edits in full, a campaign past its draft edits its name, daily budget, bids
   and last day (its start only in review).
4. **Ops' ad tools (R3-05).** On `/admin/ads`: void a disputed day's clicks with a reason
   (`ads:manage`), and issue the ad invoices due by hand (`ads:invoices:issue`).
5. **A seller promotion's own page (R3-06, Seller Hub).** `/promotions/{id}`: facts and what was
   given away; a draft edits in full, a running or paused one its name, a later last day and a
   larger budget (P7).
6. **Ops end a seller's promotion (R3-06, S8).** On `/admin/promotions`: by its id, with a
   reason. Ops still never list or read sellers' promotions (S6).
7. **Advanced platform templates (R3-07, Ops).** On `/admin/templates/{id}`: mark it advanced
   (kept for the other product's paid plan) or open it to every business (`templates:manage`).

The same task built two screens in the other product's Pro app (a quote template's preview and
bulk invoicing); they are not part of this product.

Finance's subscription reconciliation (also R3-07 in the audit) belongs to FS-04 and is not here.

| # | Invariant |
|---|---|
| F1 | Each screen offers only what the role allows; core-api checks the same permission again (`org:offers:manage`, `commerce:read`, `ads:manage`, `ads:invoices:issue`, `promotions:manage`, `templates:manage`) |
| F2 | Money is typed in rupees and sent as integer paise; a percentage as basis points; days in IST |
| F3 | Every edit sends the version the page read, so a change since is refused (`STALE`) |
| F4 | A running promotion's or an approved campaign's frozen terms are sent back exactly as core-api answered them, read again at the action, so only the open fields can change |
| F6 | The ad-invoice run is idempotent in core-api (a statement issued once) |

## 2. Data

None. No table, column or migration.

## 3. Routes used, with permissions

| Route | Permission | Screen |
|---|---|---|
| `POST /v1/orgs/{orgId}/offers/sync` | `org:offers:manage` | Seller Hub `/offers/sync` |
| `GET /admin/commerce/offers/{offerId}/movements`, `GET /admin/commerce/buy-box` | `commerce:read` | Ops `/commerce/offers/{offerId}` |
| `GET, PUT /v1/orgs/{orgId}/ads/campaigns/{id}` | read `org:orders:read`; write `org:offers:manage` | Seller Hub `/ads/{id}` |
| `POST /admin/ads/campaigns/{id}/days/{day}/void` | `ads:manage` | Ops `/admin/ads` |
| `POST /admin/ads/statements/issue` | `ads:invoices:issue` | Ops `/admin/ads` |
| `GET, PUT /v1/orgs/{orgId}/promotions/{id}` | read `org:orders:read`; write `org:offers:manage` | Seller Hub `/promotions/{id}` |
| `POST /admin/pricing/seller-promotions/{id}/end` | `promotions:manage` | Ops `/admin/promotions` |
| `PUT /v1/platform/templates/{templateId}/advanced` | `templates:manage` | Ops `/admin/templates/{id}` |

## 4. Events

None new; core-api's existing audit and events cover each write.

## 5. Screens

As §1. Seller Hub's promotion and campaign forms are one component each
(`components/marketing-forms.tsx`), used for a new one and a draft's edit.

## 6. Settings

None new.

## 7. Tests

- Seller Hub `test/marketing.test.tsx`: the forms' reading and round trip, running changes, the
  offer file and its summary, both pages and both edit actions, the sync action.
- Ops `test/offers-marketing.test.tsx`: the buy-box question, the offer page, void-a-day,
  issue-invoices, ending a seller promotion and the advanced flag, each with its permission.
- e2e: Seller `promotions.spec.ts` (draft edit, running budget, file check) and `ads.spec.ts`
  (draft edit).

## 8. Decisions taken unattended

| # | Decision | Why |
|---|---|---|
| D1 | Seller Hub's campaign form keeps one bid for all keywords and edits one category; a draft's other categories are kept | It is how the new-campaign form makes them; nothing made through the API is lost |
| D2 | A running campaign's new bid applies to all its keywords (or all its categories) | Matches D1; per-word bids stay possible through the API |
| D3 | The edit actions read the promotion or campaign again and send its frozen terms back as read | Avoids a form round trip changing a frozen field by rounding (F4) |
| D4 | Ops end a seller's promotion by its id typed in, with no list | S6 keeps sellers' promotions out of Ops' lists; the id comes from the seller or the customer |
| D5 | The Ops offer page finds the offer through the seller's offer list (`sellerOrgId` in the link) | No single-offer admin read exists, and the task allows none unless needed |
| D8 | A void-a-day form on the campaigns page, not a page per campaign | One form with a campaign choice is enough for a rare, audited fix |

## 9. Left

- Per-keyword bids in Seller Hub (D1, D2).
