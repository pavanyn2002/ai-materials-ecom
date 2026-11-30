# GST services: GSTIN lookup and e-way bills — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-19 |
| **Plan task** | R2-09 |
| **Inputs** | Plan D36 (one GST compliance provider for GSTIN lookups and seller-delivered e-way bills; the R1 verification provider keeps PAN and background checks); `network.md` §6 (verification); `materials-orders.md` C4 and Q4 (dispatch with the invoice and, above ₹50,000, the e-way bill); `marketplace-orders.md` Q12 (the seller's own delivery); `logistics.md` L3 (platform deliveries: the carrier generates it); plan T7 (providers behind interfaces with mocks) |
| **Deployable** | `services/core-api` (a `gst` module with the `GstServices` provider and its mock; Network's applications take the lookup; Commerce's seller dispatch generates the e-way bill), `apps/seller`, `apps/web` (the trade application) |

---

## 1. Purpose and boundary

1. **GSTIN lookup.** Whoever types a GSTIN while applying (a seller in Seller Hub, a trade buyer on the storefront) can fill the form from the GST records: legal name, trade name, registered address and status. The person confirms what is filled. A GSTIN that is cancelled, suspended or not found cannot be used.
2. **E-way bills for sellers' own deliveries.** A seller delivering an order itself (marketplace-orders Q12) above ₹50,000 no longer has to make the e-way bill on the GST portal: when it marks the order dispatched without a number, the platform generates one through the provider from the order's invoice, the pickup and the site, and the seller's vehicle.

It does not change platform deliveries (the carrier generates their e-way bills, `logistics.md` L3), PAN or background checks (the R1 verification provider), or how an application's GSTIN is verified when it is saved (R1).

| # | Invariant |
|---|---|
| G1 | A lookup fills, never saves: the application is saved by its owner, and saving checks the GSTIN again (R1) |
| G2 | A seller-delivered consignment above ₹50,000 is never dispatched without an e-way bill number: the seller's own, or one generated here |
| G3 | A dispatch moves under a live bill for its vehicle: the generated number is kept on the order (with its vehicle) before the dispatch commits, a retry reuses it while it is valid and names the same vehicle, and the provider's key (order, vehicle, day) makes a repeated call return the same bill |

## 2. Data model

`materials_orders` gains `eway_bill_valid_until` (timestamp) and `eway_bill_generated` (boolean, default false: the number was generated here, not given by the seller). No new tables: the lookup keeps nothing (G1).

## 3. Flows

**Lookup.** `GET /v1/gst/gstins/{gstin}` (any signed-in person; 30 an hour each (R2-70, AFT-1: 20 a minute let one account make 28,800 paid lookups a day), counted per person, not per address, since the apps call from their servers). Answers `status` (`active`, `cancelled`, `suspended`, `not_found`), `legalName`, `tradeName`, `address` (line 1, line 2, city, state, PIN code), `stateCode`. A malformed GSTIN is 400; the provider down is 503 `GST_SERVICES_UNAVAILABLE`. The apps put the answer into the application form (legal name, registered address), say which fields came from the GST records, and refuse a non-active GSTIN with its status.

**E-way bill at dispatch.** `POST /v1/orgs/{orgId}/seller-orders/{id}/dispatch` (the seller's own delivery) above ₹50,000:
- with `ewayBillNumber`: as R1 (the seller's own; 12 digits);
- without one: `vehicleNumber` is required (422 `VEHICLE_REQUIRED`, Part B of the bill); the order is invoiced (R1); if the order already holds a generated number, it is used (G3); else the provider generates one from the invoice as issued (its own date, the business buyer's GSTIN for a B2B order), the pickup location's PIN code (else the last PIN in the seller's registered address), the site's PIN code and the vehicle, keyed by order, vehicle and day. The number and its validity are written to the order in their own transaction, then the dispatch commits as R1. A provider outage answers 503 and nothing is dispatched; the seller tries again and the same bill comes back.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/gst/gstins/{gstin}` | signed in | The lookup (§3) |
| `POST /v1/orgs/{orgId}/seller-orders/{id}/dispatch` | `org:orders:manage` (R1) | `ewayBillNumber` now optional above ₹50,000 when `vehicleNumber` is given |
| Seller order views | as R1 | Gain `ewayBillValidUntil`, `ewayBillGenerated` |

## 5. Provider

`GstServices` (core-api `gst` module): `lookupGstin(gstin)` and `generateEwayBill({ key, invoice, fromPincode, toPincode, vehicleNumber })` returning `{ number, validUntil }`. A deterministic mock for local, CI and staging (the GSTIN's PAN digits `0000` are not found, `9999` cancelled, `8888` suspended; names and addresses derived from the GSTIN; an e-way bill number derived from the key, valid one day), refused in production like the other mocks; the live adapter is the owner's procurement (D36).

## 6. Failure modes

| Case | Behaviour |
|---|---|
| Provider down at lookup | 503; the person types the details by hand; saving still verifies the GSTIN (R1) |
| Provider down at dispatch | 503; nothing dispatched; a retry reuses the key (G3) |
| Generated, then the dispatch's commit fails | The number is on the order already; the retry dispatches with it |
| The seller gives its own number after one was generated | Its own number is used; the generated one stays recorded in the audit (the seller cancels it on the portal) |

## 7. Tests

core-api: the lookup (each status, malformed, provider down, rate limit); dispatch above ₹50,000 without a number generates one, needs a vehicle, keeps it across a failed commit and a retry, never generates twice; with the seller's own number nothing is generated; below ₹50,000 nothing changes. Apps: the form filling and refusal (unit). Playwright: a seller dispatches an over-₹50,000 order without a number and sees the generated bill.

## 8. Open questions

| # | Question | Default built against |
|---|---|---|
| Q1 | Which provider | The owner's procurement (D36); the mock until then |
| Q2 | The e-way bill's PDF on the delivery slip | The slip shows the number and its validity; the PDF waits for the live provider's format |
| Q3 | Saving an application through the new provider | Not yet: saving keeps R1's verification; the lookup only fills the form |
