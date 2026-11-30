# KPI dashboards — design

| | |
|---|---|
| **Status** | v0.3, 2026-10-24: R2-69 adds the R2 KPIs (§1.1, a weekly period, three events); v0.2, 2026-10-16: done locally (KPIs, events, local Metabase, the ledger check on the stack); AWS items are the owner's (§5) |
| **Plan task** | R1-46; R2-69 (the R2 KPIs, §1.1) |
| **Inputs** | PRD §2 (the KPIs); ADR-0016 (the analytics pipeline: allow-listed domain events, PII guard, JSONL locally, Firehose and Athena in AWS); ADR-0002 (new event fields need a new version) |
| **Deployable** | `packages/analytics` (mappings and `kpisOf`), `infra/athena/kpis.sql`; locally `pnpm kpis:load`, `kpis:metabase`, `kpis:check` and the `metabase` compose service |

## 1. Definitions

Every KPI is computed from analytics events, each mapped from one domain event by `fromDomainEvent` (only ids, kinds, dates and amounts cross; the PII guard applies). Duplicate deliveries share an event id and are counted once.

| KPI | Events | Definition |
|---|---|---|
| GMV | `payment_captured` | Sum of captured paise per IST day; matches the ledger (§2) |
| Transacting customers | `payment_captured` | Distinct paying customers per month |
| Payout time | `hold_released` → `payout_settled` (by `hold_id`) | Median hours |
| Tickets per 100 orders | `support_ticket_opened` / (`materials_order_delivered` + `seller_order_delivered`) | Per week and month; marketplace orders counted since R2-69 (§1.1) |
| Marketplace conversion (R1-31) | `product_viewed`, `marketplace_checkout_paid` | Per month: of the customers with a product view (consented, storefront.md SF9), the share who paid a marketplace checkout |
| Accepted on time (R1-31) | `seller_order_paid` → `seller_order_accepted`, `seller_order_cancelled` (by `order_id`) | Of the seller orders whose acceptance fell due (accepted, or cancelled by the system with no acceptance), the share accepted by their `accept_by` |
| Delivered on time (R1-31) | `seller_order_accepted` → `seller_order_delivered` (by `order_id`) | Share of delivered seller orders whose IST delivery day is on or before the `promised_date` given at acceptance |
| Never accepted (R1-31) | `seller_order_paid`, `seller_order_cancelled` | Seller orders the system cancelled with no acceptance, per 100 paid |
| Sample → order conversion (R2-10) | `sample_delivered`, `sample_converted` (by `sample_id`) | Of the sample lines delivered in the period, the share whose product the same customer then ordered and received within 90 days (`samples.md` §5), the conversion found at any time; and the samples delivered |

`infra/athena/kpis.sql` holds one query per KPI over `analytics.events`; `kpisOf` in `packages/analytics/src/kpis.ts` computes the same from a list of events.

The analytics package is shared, so `kpisOf` also computes the other product's KPIs: the project funnel, on-time milestones, quick-job dispatch, the materials attach rate per project, the platform score, weekly active Pro accounts and AMC renewals. Their events are never published in this product, so they stay empty or null; this note does not describe them.

**Events added for the KPIs** (new versions, as ADR-0002 requires for new fields; producers emit the new one, and Comms and Analytics accept both):

| Event | Adds | Producer |
|---|---|---|
| `commerce.materials_order.paid.v2` | `projectId` (null here: no projects) | core-api, when the order's hold is funded |

**Marketplace mappings (R1-31, seller-analytics.md §4)**, no new event versions: `commerce.checkout.paid.v1` → `marketplace_checkout_paid` (`checkout_id`, `total_paise`); `commerce.seller_order.paid.v1` → `seller_order_paid` (`order_id`, `accept_by`); `.accepted.v1` → `seller_order_accepted` (`order_id`, `promised_date`); `.delivered.v1` → `seller_order_delivered`; `.cancelled.v1` → `seller_order_cancelled` (`order_id`, `by`). `kpis.sql`, the local `kpis` table and Metabase's "Marketplace conversion", "Marketplace fulfilment SLA" and "Seller orders never accepted" questions follow. A seller's own figures are Seller Hub's (seller-analytics.md), read from core-api, not from here.


**Only domain events feed the KPIs (SVC-11).** Every name `fromDomainEvent` produces is in `DOMAIN_EVENT_NAMES` (`packages/analytics`; a mapping to any other name does not compile), and `POST /v1/events` on workers refuses those names from apps (`EVENT_RESERVED`, 422), so `payment_captured`, `lead_created` and the rest cannot be forged; `kpisOf` and `kpis.sql` need no source filter. The same route now takes people only (`kinds: ['user', 'staff']`), an `org` only from the caller's memberships (`FORBIDDEN` otherwise; staff have none), at most 20 props per event, and 60 requests a minute per person.

**Routes.** Locally, core-api now fans `crm.`, `commerce.` and `support.` out to the `analytics-events` queue too (`scripts/db-reset.ts`); before, only Identity, Comms and Payments reached it, so most KPIs would have read nothing. In AWS this is the owner's (§5).

### 1.1 The R2 KPIs (R2-69)

R2's exit criteria (R2 plan §1) and PRD §2 ask for seven figures; five of them are this product's. Each comes from domain events through `fromDomainEvent`, like R1-46's; where no event carried the fact, R2-69 adds one (below). `kpisOf` computes them; `kpis.sql` holds their Athena twins; the local `kpis` table gains their columns and a `week` period; Metabase gains a question each.

| KPI | Events (domain event) | Definition | Edge cases |
|---|---|---|---|
| Sample → order conversion (R2-10) | `sample_delivered`, `sample_converted` | As in §1: `samplesDelivered`, `sampleConversion` | Listed here; unchanged |
| Repeat-purchase rate | `marketplace_checkout_paid` (`commerce.checkout.paid.v1`, `.v2`) | `repeatPurchaseRate`: of the customers who paid a marketplace checkout in the period, the share for whom one of those checkouts was not their first ever (an earlier checkout at any time, found in the history, or two in the period) | A checkout counts once (by `checkout_id`); one checkout with several sellers is one purchase (Q-R1) |
| Tickets per 100 orders (trend) | `support_ticket_opened`; `materials_order_delivered`, `seller_order_delivered` | `ticketsPer100`: tickets opened per 100 orders served in the period (materials orders and marketplace seller orders delivered); the trend is the `week` rows, eight weeks for the exit criterion | No orders: null. R1-46 left marketplace orders out (they came with R1-31); they now count, sample orders included |
| Promotion cost | `marketplace_checkout_paid` (`.v2`: `discount_paise`), `hold_refunded` (`contribution_paise`) | `promotionCostPaise`: {Brand}'s contribution on the checkouts paid in the period, less the contributions refunds gave back in the period (promotions.md P2, P5): what `promotion_expense` holds for promotions | Can be negative in a period of refunds. A v1 checkout carries no discount and is left out of every promotion KPI; a refund of a v1 checkout's order still gives its contribution back, so for the months after R2-69 ships, while orders paid before it are refunded, the cost reads low (a known transition gap, accepted: it closes as those orders age out). Sample fee refunds also post to `promotion_expense` but are the sample KPI's, not here (Q-R3) |
| Promotion uplift | `marketplace_checkout_paid` (`.v2`) | `promotedCheckoutShare`: the share of the period's checkouts with a discount; `promotionUplift`: the promoted checkouts' average order value (`total_paise`, before the discount) over the others', less 1 | Null without both kinds of checkout. A basket-size uplift, not incrementality: that needs a holdout (Q-R4) |
| POS adoption | `pos_bill_recorded` (`pos.bill.recorded.v1`, new); `seller_order_paid` | `posBills`, `posSellers`: counter bills recorded and the distinct sellers billing in the period; `posAdoption`: `posSellers` over the active sellers (a marketplace order paid or a counter bill in the period) | A bill counts in the IST day it was billed (`billed_at` is the analytics event's time), not the day it synced; a replayed sync raises nothing. Returns are not counted (Q-R5) |

**The period window.** A KPI over plans ending "in the period" needs the period's dates, which a list of events does not carry. `kpisOf` takes an optional third argument, `{ from, until }` (IST dates, `until` exclusive); without it the window is the IST days its events span. `kpis:load` passes each row's own (a day, a week from Monday, a month; `all` to the day after the last event). Only the other product's AMC renewal rate reads it.

**The weekly period.** `kpis:load` adds `period = 'week'` rows (IST weeks from Monday, `starts_on` the Monday), beside `day`, `month` and `all`. The tickets trend reads them.

**Events added for the R2 KPIs** (ADR-0002: a new field is a new version):

| Event | Carries | Producer | Analytics event |
|---|---|---|---|
| `commerce.checkout.paid.v2` | v1's fields with `payPaise` required and `discountPaise` ({Brand}'s contribution: the promotions' total) | core-api, when a checkout's capture lands (it emitted v1 before); Comms and Analytics accept both | `marketplace_checkout_paid` with `discount_paise` and `pay_paise` (null from v1) |
| `pos.bill.recorded.v1` (new) | the bill, seller, location, device, `billedAt`, `totalPaise`, the number of lines; never the customer's name, phone or GSTIN | core-api, in the transaction that records a counter bill (P3: not on a replay) | `pos_bill_recorded` (`bill_id`, `location_id`, `device_id`, `total_paise`, `lines`), the seller as `org` |

**Mappings added, no new versions:** `payments.hold.refunded.v1` gains `contribution_paise` (0 when absent). Seller POS no longer "publishes nothing" (`seller-pos.md` §5).

**Routes.** Locally core-api's events under `aftersales.` and `pos.` now reach `analytics-events` too (`scripts/db-reset.ts`); in AWS this joins G2. `pos.` reaches no other queue.

**The test week** (the plan's verify): `packages/analytics/test/r2-kpis.test.ts` seeds one IST week (Monday 12 to Sunday 18 October 2026) of domain events, with history before it and one event after it, through `parseEvent` and `fromDomainEvent` as the relay delivers them, and asserts every R2 KPI's number for that week against the counts worked out by hand in the test.

## 2. The ledger check (the plan's verify)

`pnpm kpis:check [--day=YYYY-MM-DD]` compares, for one IST day, GMV, paying customers and the number of captures from the analytics sink (`kpisOf`) with the ledger: the capture entries (F1, `payments-ledger.md` §5) posted that day, their `funds_at_pa` debits and their customers. A duplicate or late payment posts F1 as well but is refunded at once with a `DUPLICATE_PAYMENT` or `LATE_PAYMENT` break and raises no capture event, so it is not GMV and the check leaves out captures named by such a break. It exits 1 on any difference. One known false difference: Payments reads the clock separately for the F1 entry and for the capture event, so a capture within milliseconds of IST midnight can fall on different days in each.

**Run on the local stack, 2026-10-16:** `pnpm db:reset`, `pnpm dev`, `pnpm smoke` (all steps green), `pnpm kpis:load`, then `pnpm kpis:check`:

| | Analytics events | Ledger |
|---|---|---|
| GMV (paise) | 21,145,600 | 21,145,600 |
| Paying customers | 2 | 2 |
| Captures | 9 | 9 |

This run was on the whole platform, before the products were separated, so its smoke paid for both products' orders. The check itself is the same in this product.

A first run failed the check: the sink kept events from earlier runs that day while `db:reset` had emptied the ledger. `db:reset` now clears local analytics (the sink and the `analytics` database), so they always describe the local data.

## 3. Tests

- `packages/analytics`: mappings for every new event, v1 and v2; the IST day boundary (20:00 UTC is the next IST day); GMV and redeliveries.
- Comms: v2 events reach the same people with the same templates as v1.
- R2-69: `packages/analytics` `r2-kpis.test.ts`, one block per R2 KPI (its definition, redeliveries once, its edge cases) and the test week (§1.1); `analytics.test.ts`, the new mappings (v1 and v2 checkouts, the counter bill's time, the refund's contribution). core-api: the v2 checkout event names its discount (`promotions.test.ts`); 20 counter bills synced twice raise 20 `pos.bill.recorded.v1` (`pos.test.ts`). Comms: the v2 checkout event sends the v1 message.

## 4. Local Metabase

```
workers (JSONL sink) → pnpm kpis:load → Postgres `analytics` (events, kpis) → Metabase :3010
```

- `docker compose --profile kpis up -d` starts Metabase (`metabase/metabase:v0.63.19.1`, its own settings in H2 on the `metabase` volume). It is behind a profile so the everyday stack stays light.
- `pnpm kpis:load` creates the `analytics` database and the read-only `metabase_ro` login (password in `.local/metabase.json`), copies the sink's events once per id into `events`, and rebuilds `kpis`: `kpisOf` over each IST day, each IST week from Monday (R2-69), each IST month and everything (`period` = `day`, `week`, `month`, `all`), each with its own window (§1.1). Each window sees only its own events, so a pair that spans two windows (assigned in one month, accepted in the next) counts only in the `all` row; the Athena queries pair over all time.
- `pnpm kpis:metabase` sets Metabase up through its API: the first admin (`kpis@brand.example`, password in `.local/metabase.json`), the database as `metabase_ro`, a **KPIs** collection with one question per KPI (each describes its events) and the **KPIs** dashboard. Reruns update by name.

**Why a Postgres copy.** Metabase cannot read JSONL. Reading it through DuckDB needs a community driver plugin to download and pin; a Postgres copy uses the built-in driver. The rollups come from `kpisOf`, so locally there is one definition, in tested code, and `kpis.sql` is its twin for Athena.

## 5. Open

| # | What | Default |
|---|---|---|
| G1 | Metabase in AWS | **Owner:** ECS with a Postgres settings database (not H2), connected to Athena; the saved questions are the queries in `infra/athena/kpis.sql` |
| G2 | Event routes in AWS | **Owner:** core-api's `crm.`, `commerce.`, `support.`, `aftersales.` and `pos.` (R2-69) events to `analytics-events`, with SQS send on that queue (`infra/terraform/modules/platform/main.tf` routes and policies), as locally |
| G5 | The other PRD §2 metrics (first response, dispute rate, NPS, store, supplier and cost metrics) | Not in R1-46's or R2-69's list; each needs its events first. Repeat purchase is R2-69's (§1.1); AI gateway usage (ai-gateway.md §5 named R2-69) is not in R2-69's list and waits for the call log to reach analytics |
| Q-R1 | Repeat purchase over services | **Default (R2-69):** marketplace checkouts only |
| Q-R3 | Sample fee refunds in the promotion cost | **Default:** left out: they are counted with the samples (R2-10). The ledger's `promotion_expense` is the sum of both; Finance reads it there |
| Q-R4 | True promotion uplift | **Default:** the basket-size uplift and the promoted share. Incremental sales need a holdout group (customers not offered a promotion), an owner and marketing decision |
| Q-R5 | POS beyond adoption | **Default:** bills, sellers billing and the share of active sellers billing. Counter value (`total_paise` is on the event), returns and credit sales are for Seller Hub's own reports (seller-pos.md §4) |
| Q-R6 | `commerce.checkout.paid` as v2 | **Default:** a new version, as ADR-0002 says (R2-03 had added `payPaise` to v1 as optional). Comms and Analytics read both; v1 stays registered for messages already queued |
