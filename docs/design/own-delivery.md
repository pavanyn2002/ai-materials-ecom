# A supplier's own delivery: delivery code and delivery challan — design

| | |
|---|---|
| **Status** | Built 2026-11-27 (FG-14); waits for the batch gate |
| **Plan task** | FG-14 (Phase FG, owner approved 2026-11-27) |
| **Inputs** | `handover.md` H4 and §7 item 2 (no delivery OTP for a supplier's own delivery); `pickup-otp.md` P2–P5 (the pickup code's digest, attempts, issues); `trade-extras.md` E4 (the buyer's store pickup code); `goods-receiving.md` R1, R2 and §8 item 5 (parts, the invoice issued whole at the first part, "issuing delivery challans not built", e-way bills per part for the CA); `adaptability.md` §6.4 (document kinds); CGST Rules r.55 (delivery challan; r.55(5) supply in lots) |
| **Deployable** | `services/core-api` module `commerce` (`delivery-code-rules.ts`, `challan-rules.ts`, `challan-document.ts`, `own-deliveries.ts`, `routes-own-delivery.ts`, the deliver steps), migration `0231_own_delivery`; `apps/seller` (the code on both deliver forms, the challan print route); `apps/web` (the buyer's codes on the order page) |

---

## 1. Purpose and boundary

When a supplier delivers with its own vehicle, the platform's proof was the supplier's photos and,
when the buyer asked, a signature (handover.md H4). The platform's carrier, by contrast, hands
over against the buyer's OTP. FG-14 gives a supplier's own delivery the same: the buyer reads a
six-digit **delivery code** on their order and gives it to the driver at the site, and the driver
or the seller enters it in Seller Hub when the goods change hands. And a supply sent in parts
travels under a **delivery challan** for each part (CGST Rules r.55(1)(c), r.55(5): the tax
invoice is issued whole with the first lot, each lot carried under a challan), printed from the
templating documents.

It does **not**: change the platform carrier's OTP or the store pickup's code; send the code by
SMS (the buyer reads it on their order; a message is a Communications template for later, §10);
make an **e-way bill per part** (it waits for the CA, goods-receiving.md §8 item 5: recorded here,
not built); issue a challan for an order sent whole (its tax invoice travels with it); replace
photos (the code adds to them, D5).

This is an engineering reading of r.55, not legal advice: the CA confirms the challan's form and
fields, and the setting's prefix.

| # | Invariant |
|---|---|
| I1 | **The code is never kept.** It is six digits of HMAC-SHA256 under the platform's key over the delivery and its issue, so it can be shown again to the buyer and nothing at rest reveals it; only the issue, the wrong entries and who confirmed it are kept. Compared in constant time |
| I2 | **One code per delivery and issue.** The whole order's, or each part's; another delivery's or an earlier issue's never matches |
| I3 | **Five wrong entries lock it**; a locked code is refused even when right. At most five issues per delivery (25 guesses of a million) |
| I4 | **A wrong entry is counted before the refusal** (its transaction commits first), under the order's lock |
| I5 | **The buyer alone reads the code**: the checkout's own customer; the seller and Ops see its state, never the digits; no audit row, log or event holds it |
| I6 | **A challan number is issued once per part**, the seller's next serial for the financial year under a lock per seller and year, unique (seller, year, serial) and (seller, number); at most sixteen characters (r.55(1)) |

## 2. Decisions

| # | Decision |
|---|---|
| D1 | **Which deliveries have a code**: a marketplace order the seller delivers itself (`deliveryMode = seller`) while it is on the road (`dispatched`): the whole order when it left whole, else each part not yet delivered |
| D2 | **Entered on the existing steps**: `POST …/seller-orders/:id/deliver` and `…/parts/:dispatchId/delivered` take `deliveryCode` (six digits). A right code confirms the delivery's code once (the same code again is a replay) and the handover's proof method becomes `code` |
| D3 | **A new code**: the buyer asks (`…/delivery-codes/:targetId/renew`) when it is locked or went astray; the old one stops working; five issues at most (`DELIVERY_CODE_LIMIT`) |
| D4 | **The buyer's policy** (`commerce.delivery_code.policy`, per buying business): `optional` (shown to the buyer; checked when entered; photos otherwise; the default, so nothing that worked before is stopped), `required` (no delivery or part is recorded without the right code, 422 `DELIVERY_CODE_REQUIRED`), or `off` (none shown, none read) |
| D5 | **Photos stay.** The code adds to the supplier's photos and signature (H1–H3), never replaces them: the steps' photo rules are unchanged |
| C1 | **A challan for each part** of a supplier's own delivery sent in parts; issued on its first print (Seller Hub prints it before the part is loaded), the same number on every print after |
| C2 | **Its number**: `<prefix>/<financial year>/<serial>`, e.g. `DC/2627/000007`: the prefix a setting per supplier (`commerce.challan.prefix`, letters and digits, at most five, default `DC`), the year April–March, the serial the seller's next for that year (any prefix) |
| C3 | **Its lines** are the part's, each with its description, HSN, quantity and unit, the batch the seller named, the taxable value and GST pro rata to the order's line as priced (half up to the paisa) |
| C4 | **Its page** is the `challan.delivery` document kind (adaptability.md §6.4): a shipped template the company may restyle on the register; consignor (Network's legal name, GSTIN, registered address), consignee (the business bought for, else the delivery contact, and the site), place of supply, the vehicle and e-way bill numbers the part carries, the order and its tax invoice, "Not a tax invoice", a signature line |

## 3. Data (`core_api`, migration `0231_own_delivery`)

- `commerce_delivery_codes`: `target_id` (PK: the order's id, or the part's), `order_id` (FK), `dispatch_id` (null for the whole order), `issue` (1–5), `attempts` (0–5), `confirmed_at`, `confirmed_by` (both or neither), `created_at`, `updated_at`, `version`. Made with issue 1 when first read or entered.
- `commerce_delivery_challans` (`dch_`): `order_id` (FK), `dispatch_id` (unique), `seller_org_id`, `financial_year` (`2627`), `serial`, `number` (≤ 16 characters), `issued_at`, `issued_by`; unique (seller, year, serial) and (seller, number).

## 4. Routes

| Route | Auth | |
|---|---|---|
| `GET /v1/checkouts/:id/orders/:orderId/delivery-codes` | the checkout's customer | D1: `{ policy, codes: [{ targetId, seq, state, code, attemptsLeft, issuesLeft, confirmedAt }] }`; a locked code has no `code`. Another's order is 404 |
| `POST /v1/checkouts/:id/orders/:orderId/delivery-codes/:targetId/renew` | the checkout's customer; rate-limited | D3. 404 another delivery; 409 `DELIVERY_CODE_LIMIT` |
| `GET /v1/orgs/:orgId/seller-orders/:id/delivery-codes` | `org:orders:read`, org-scoped | each pending delivery's state, never the code |
| `POST /v1/orgs/:orgId/seller-orders/:id/deliver` · `…/parts/:dispatchId/delivered` | `org:orders:manage` | gain `deliveryCode`. 422 `DELIVERY_CODE_REQUIRED`, `DELIVERY_CODE_INVALID` (`attemptsLeft`); 409 `DELIVERY_CODE_LOCKED` |
| `POST /v1/orgs/:orgId/seller-orders/:id/parts/:dispatchId/challan` | `org:orders:manage`; rate-limited | C1–C4: `{ number, issuedAt, html }`; 404 another seller's order or a closure; 409 `CHALLAN_NUMBER_INVALID` |

Audited: `commerce.seller_order.delivery_code_confirmed|delivery_code_refused|delivery_code_issued|challan_issued`, with the delivery, the issue and the attempt, never the code.

## 5. Events

None. The buyer reads the code on their order (D1); a message carrying it is for later (§10).

## 6. Screens

- **Seller Hub**: "The buyer's delivery code" on the order's deliver form and on each part's; each part has "Print the delivery challan for part N", which opens the challan (a route that serves the document's page with a policy that runs no script and loads nothing). The errors in words.
- **Web** (en, hi, kn): on an order the seller delivers itself, a "Delivery code" panel while it is on the road: each delivery's code in groups of three, "required" when the buyer's policy says so, a locked code without digits, "Ask for a new code".

## 7. Settings (owner to confirm each)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.delivery_code.policy` | `optional` | default, `party:<buyer org>` | D4 |
| `commerce.challan.prefix` | `DC` | default, `party:<seller>` | C2; CA/lawyer to confirm |

## 8. Tests

- `services/core-api/test/own-delivery-rules.test.ts` (pure, property tests): the code's shape, its binding to delivery and issue, never matching a malformed entry; lock and renew; the policy; the challan number's length for any prefix and serial, the financial year, a part's value pro rata and never above its line's.
- `services/core-api/test/own-delivery.test.ts` (Postgres): the buyer reads the code, nobody else; the seller sees state only; a wrong code counted then refused, the right one delivers with a `code` handover; `required` and `off`; five lock it, a renewal opens it, renewals end with the delivery; each part its own code; challans numbered in turn, the same again, the prefix per seller, another seller 404; no code in an audit row.
- `apps/seller/test/own-delivery.test.tsx`: the code read and sent on both forms, refused before core-api when malformed; the challan link; the print route's headers and refusals.
- `apps/web/test/delivery-codes.test.tsx`: the panel in each state, the renewal action, the catalogue in three languages.

## 9. Decisions taken unattended

| # | Decision | Why |
|---|---|---|
| U1 | The code is derived from the key, not stored, and shown on the buyer's order | The buyer must see it again on site; storing it (even sealed) adds a secret at rest for no gain; the pickup code's digest pattern needed Comms to deliver it, which a supplier's own delivery does not have yet |
| U2 | `optional` by default | `required` would stop every supplier's own delivery made today; a buyer that wants it switches it on |
| U3 | The code adds to photos, never replaces them | H4's proof stays as built and tested; the code makes it stronger (method `code`) |
| U4 | A challan is issued when first printed, not when the part is sent | Issuing needs no change to the part's transaction, a part sent before FG-14 gets one too, and Seller Hub prints before loading; the number is fixed at first print |
| U5 | Serial per seller and financial year, any prefix | r.55 asks for a serial unique for the year; a prefix change mid-year does not restart it |
| U6 | The challan template is not `statutory` | Statutory kinds need locked blocks defined; the CA's confirmation of the fields comes first (§10) |
| U7 | No e-way bill per part | goods-receiving.md §8 item 5: waits for the CA; a part above the threshold still carries the number the seller types |

## 10. Left

- An e-way bill per part (CA first).
- The code sent to the buyer's site contact by SMS or WhatsApp (a Communications template in three languages and the contact's consent).
- A challan for goods sent other than as a lot of a supply (job work, approval, branch transfer): `branch-transfers.md` keeps its own reference.
- The challan as a stored PDF; the statutory lock of its fields once the CA confirms them.
- Ops' view of a delivery's code state (the seller's view and the audit rows serve support today).
