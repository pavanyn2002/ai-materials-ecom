# Wave 2 launch gate (R1-62): local rehearsal

|                       |                                                                                                                                                                                                                   |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Task**              | R1-62, Wave 2 launch gate **(owner)**: rehearsed on the local stack by Claude Code (real estate), 2026-10-29                                                                                                      |
| **Result**            | **PASS** on every exit criterion the local stack can measure                                                                                                                                                      |
| **Not measured here** | The exit criteria "measured from production data": the owner's, after the deploy                                                                                                                                  |
| **Harness**           | `pnpm rehearse:wave2` (`scripts/rehearsal-wave2.ts`, `scripts/rehearsal-kit.ts`) and `pnpm load:wave2` (`scripts/load/wave2.js`); umbrella gate projects `realestate-rehearsal-wave2` and `realestate-load-wave2` |

## 1. What was rehearsed

Production does not exist yet, so the gate ran as a launch rehearsal on the platform's own stack (production builds of every app and service, Postgres, OpenSearch, the queues), on a gate VM, through the same APIs the apps call. The payments aggregator, the carrier, the GST checks and e-sign are the stack's mock providers, as everywhere locally.

The run starts after `pnpm smoke`, which onboards the anchor sellers and loads the category, its products and freight. Then:

1. **Self-serve seller onboarding.** Ten new sellers sign up by the code Identity mails, open their seller organisation, fill in their application (PAN, GSTIN, registered address), submit it, open their payout account (bank details passed to Payments, the last four digits kept), ask to sell in the category, add a warehouse and list their tiles and adhesive with stock. **Ops only decide**: the application and the category, two decisions a seller. The mock aggregator activates each seller's linked account, as the real one does after its KYC.
2. **The first 100 marketplace orders.** Twenty-five customers, four checkouts each, each checkout buying from **two different sellers** in one payment: the cart priced on the server, the checkout paid once and split into a hold per seller; each seller accepts, which books the carrier; the mock carrier takes the driver's pickup code at the seller's door and tracks the parcel to delivery with proof; each seller order is invoiced, then released with the breakdown core-api scheduled and paid out.
3. **Seller analytics.** Each seller's own insights count the orders placed with them that day.
4. **Daily reconciliation.** Finance imports the aggregator's settlement report for the day and runs the reconciliation. On a rehearsal's stack the mock aggregator keeps a report of what it did (each capture it announced and each transfer that settled), and Payments may reconcile the day it ran (`RECONCILE_TODAY`, refused wherever `NODE_ENV` is production).
5. **Seller payouts.** Each seller order's release is scheduled 7 days after delivery (the payout SLA, `commerce.release.after_delivery_days`), and its payout settles when released.
6. **Security and load** (R1-52 repeated for the storefront and Seller Hub): an ASVS L2 read of those surfaces (section 4) and k6 at 10× on them (section 3).

The release seven days on is Payments' auto-release job; the rehearsal releases each hold at once with the very breakdown core-api scheduled, as the smoke suite does, and checks that the schedule is seven days after delivery. The seven-day timing itself runs in core-api's tests, which control the clock.

## 2. Results

Run `realestate-rehearsal-wave2-20261029-090107-d04a0d16` on GCP `gaterun4`, at `d04a0d16` of `feat/r1-60-62-rehearsals` (the branch's final tip; the same harness passed at `ca659bb4` on the Hostinger gate VM too, `…-083348-ca659bb4`); the rehearsal took about nine minutes after the stack and smoke, on a VM shared with other gates.

| Exit criterion                                                 | Target                                                                              | Measured                                                                                                                           | Result |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Self-serve seller onboarding                                   | Sellers onboard themselves; Ops only approve                                        | 10 of 10 sellers onboarded and listed; Ops made 20 decisions (an application and a category each) and nothing else                 | PASS   |
| The first 100 marketplace orders from many sellers, end to end | 100 multi-seller checkouts: checkout → accept → ship and deliver → release → payout | 100 of 100 checkouts, 200 seller orders across 10 sellers, every one delivered with proof, invoiced, released and paid out         | PASS   |
| Seller payouts within SLA                                      | Released 7 days after delivery; paid at release                                     | 200 of 200 releases scheduled 7 days after delivery; 200 payouts settled, a median 0.2 s and at most 0.6 s after release           | PASS   |
| Seller analytics live                                          | Each seller's analytics show their orders                                           | 10 of 10 sellers' insights count exactly their 20 orders                                                                           | PASS   |
| Zero unexplained reconciliation breaks                         | Every line of the day matched; no open break; trial balance 0                       | 313 settlement lines imported (the day's captures and settled transfers, smoke's included) and matched; 0 breaks; trial balance ₹0 | PASS   |

The first run (`…-074341-2c8bfad7`) also passed, but its reconciliation imported no report (the mock reported nothing), so "zero breaks" proved little. The harness now makes the mock keep the day's report; a run in between (`…-081157-fa4dc3f3`) stopped at smoke on a slow first email (the platform's warm-up on that VM, not the change), and the rerun above passed. The harness's own change also broke the mock's checkout options for a while (its report option was named `options`, like the checkout options): `realestate-tests` caught it and `d04a0d16` renamed it; both rehearsals passed again there.

## 3. Load: the storefront and Seller Hub at 10×

Run `realestate-load-wave2-20261029-074605-f0d901f8` on GCP `gaterun4`, while the VM's other slots ran gates (load average about 20 to 28 on 8 vCPUs): `wave2.js` at 10× the assumed Wave 2 peak for five minutes beside R1's `wave1.js` at 10×, then `wave2.js` alone at 30× for three minutes. **Every budget held, with no failed request.**

The traffic model (assumed, **owner to confirm with Q1**): R1's 360 visits in the peak hour, each browsing two category pages and three product pages and searching twice; 15% view a cart four times and change it twice (R2's model); twenty active sellers check their orders every five minutes and open each, read their offers twice an hour, update stock six times an hour and read their insights three times an hour.

| Run                                    | Search p95 (200) | Read p95 (300) | Write p95 (800) | Failed | Requests | Dropped |
| -------------------------------------- | ---------------- | -------------- | --------------- | ------ | -------- | ------- |
| Wave 2 at 10×, 5 min, beside R1 at 10× | 62 ms            | 116 ms         | 295 ms          | 0.00%  | 2,979    | 0       |
| Wave 2 at 30×, 3 min, alone            | 59 ms            | 99 ms          | 333 ms          | 0.00%  | 5,354    | 0       |
| R1 (`wave1.js`) at 10×, beside         | 36 ms            | 42 ms          | 176 ms          | 0.00%  | 8,324    | 0       |

| Route                 | 10×: count, median, p95, p99 | 30×: count, median, p95, p99 |
| --------------------- | ---------------------------- | ---------------------------- |
| `storefront.category` | 601, 14, 61, 106 ms          | 1,081, 14, 62, 109 ms        |
| `storefront.product`  | 901, 8, 46, 83 ms            | 1,621, 9, 51, 102 ms         |
| `storefront.search`   | 600, 27, 62, 83 ms           | 1,081, 24, 59, 87 ms         |
| `cart.view`           | 181, 41, 167, 302 ms         | 325, 41, 187, 360 ms         |
| `cart.line`           | 106, 44, 204, 416 ms         | 190, 55, 241, 389 ms         |
| `seller.orders`       | 201, 44, 116, 186 ms         | 361, 41, 105, 159 ms         |
| `seller.order`        | 201, 86, 182, 280 ms         | 361, 66, 175, 289 ms         |
| `seller.offers`       | 34, 74, 186, 222 ms          | 61, 57, 133, 153 ms          |
| `seller.stock`        | 101, 145, 317, 435 ms        | 181, 106, 409, 522 ms        |
| `seller.insights`     | 51, 94, 215, 261 ms          | 90, 70, 156, 207 ms          |

The stack ran one task per service on one shared VM with no network between hops; production capacity is the owner's production load test (security-and-load.md §7).

## 4. Security: ASVS L2 read of the storefront and Seller Hub

R2-70 reviewed these surfaces in full (security-and-load.md §9); this read repeats R1-52's checks on what Wave 2 opens to the public and to self-serve sellers, against the code at `ca659bb4`.

| Area (ASVS)                 | What was checked                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Finding                                                                                                                                                               |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V4 Access control           | Every route declares its auth (`pnpm authz:coverage` passes). Seller Hub routes are org-scoped (`org:orders:read`, `org:orders:manage`, `org:offers:manage`, `orgScoped: true`) and the services read a record by the organisation and its id together (`orders.ofSeller`, `offers.ofSeller`), so one seller cannot reach another's order or offer. A checkout is read through its buyer (`checkoutView(actor.id, …)`) and its idempotency key is scoped to the buyer | None                                                                                                                                                                  |
| V4 / V11 Onboarding         | A seller's application is approved by someone other than whoever created or submitted it (R1-52); categories are approved by Ops before offers or price lists are taken; the payout account's bank details go to Payments and only the last four digits stay                                                                                                                                                                                                          | None                                                                                                                                                                  |
| V11 Business logic, V13 API | Coupon codes are limited (30 an hour per person, SHOP-2). **A checkout had no limit**: each holds its lines' stock and opens an order at the aggregator for its payment window, so one buyer could tie up a seller's stock                                                                                                                                                                                                                                            | **SHOP-4 (Medium), fixed** in `a9f16398`: at most 30 checkouts an hour per buyer (`CHECKOUTS_PER_HOUR`), tested on an app of its own (`commerce-marketplace.test.ts`) |
| V11 / V13                   | Cart line changes have no per-person limit; they price and store a line, no stock is held                                                                                                                                                                                                                                                                                                                                                                             | Low, accepted: cheap, and the checkout's limit bounds what a cart can hold                                                                                            |
| V13 Public reads            | Catalogue and search reads are public and limited per address (240 a minute); search by photo has its own limit                                                                                                                                                                                                                                                                                                                                                       | None; edge protection (WAF) is the owner's (§7)                                                                                                                       |
| V9 / V13 Webhooks           | The aggregator's and the carrier's webhooks are verified by HMAC with a replay window before anything is parsed; Seller API webhooks refuse private and local addresses at drafting and at every send                                                                                                                                                                                                                                                                 | None                                                                                                                                                                  |
| V8 Data protection          | A payee's PAN is sealed at Payments and onboarding requests are hashed (SVC-13); core-api keeps the last four digits of the bank account only                                                                                                                                                                                                                                                                                                                         | None                                                                                                                                                                  |

No High finding; the one Medium is fixed.

## 5. What stays with the owner

- **Production measures**: every exit criterion above, measured from production data after the deploy (R1-62's own verify).
- **Confirm the traffic model** (section 3) with Q1, and repeat the load test in production through the load balancer.
- **The external penetration test** and edge protection (WAF), as for R1-52.
- **Legal and CA sign-offs** for the marketplace (seller terms, TCS and the invoices issued on sellers' behalf) and the Hindi and Kannada review: after the product work in `PRODUCT_PLAN.md` (owner, 2026-10-29); nothing here waits for them.
