# Seller API, webhooks and Tally — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-24: built (R2-51) against the defaults in §9 |
| **Plan task** | R2-51 |
| **Inputs** | R2 plan §6 row R2-51, §5.3 (state machines and audit: "API credential, webhook delivery"); `identity.md` (I4: revocation within 60 seconds; I5: permissions reach services only through Identity; §4.5 introspection; service clients' hashed secrets); `seller-hub.md` (S1 the active seller organisation, Q4 owners change, members read); `offers.md` (O3 movements, O8 file sync, O9 one save path, O10 MRP); `marketplace-orders.md` (seller orders and their events, M4 acceptance); `seller-pos.md` (counter bills and credit notes, P6 GST halves); `payments-ledger.md` and `ops-finance.md` (a payee's statement: releases with commission, its GST, TDS 194-O and TCS, and payouts); `invoices-and-tax.md` (the seller's goods invoice at dispatch); compliance note §5.7 (personal data); Tally's XML import format (`ENVELOPE` / `IMPORTDATA` / `TALLYMESSAGE` / `VOUCHER`) and its Stock Summary export |
| **Deployable** | `services/identity` (API keys: migration `0009_api_keys`, routes and the internal verify); `packages/authz` (the `apiKey` principal and its route rule); `services/core-api` module `sellerapi` (migration `0115_seller_api`: the REST API, webhook endpoints, deliveries and their log, Tally settings and imports; the webhook sender as a core-api job); `apps/seller` (`/integrations/api-keys`, `/integrations/webhooks`, `/integrations/tally`) |

---

## Built

As drafted, with these specifics:

- **The sender** is a core-api job beside the other sweeps (`sendDue` every few seconds, the log's retention with them; the workers service has no access to core-api's tables, Q11). Jitter and the per-key limit are injectable, so tests fix them.
- **W1 at save** is the URL's own check (https, no credentials, no local name, no non-public address literal); the DNS lookup and the address check of every resolved address happen at each send, on the address then connected to (`transport.ts`).
- **The API's key principal** is `ApiKeyPrincipal` beside `Principal` in `@platform/authz`; keys reach routes whose `kinds` list `apiKey`, documented under the `sellerApiKey` scheme. Audit rows and stock movements of a key's changes name it as actor type `service`, id the key's (Commerce's actor type gains `service`).
- **The marketplace ledger** defaults to `Marketplace Settlement` (the product name is not final).
- **Development hosts**: `WEBHOOK_INSECURE_HOSTS` (host:port pairs) lets the local stack and its end-to-end suite deliver to a plain-HTTP receiver on the machine (`127.0.0.1:4799`, set by `pnpm db:reset`); config refuses it with `NODE_ENV=production`.
- **Seller Hub**: `/integrations/api-keys`, `/integrations/webhooks` (with `?status=dead` for the dead-letter list and `?delivery=` for one delivery's log) and `/integrations/tally` (with `/integrations/tally/export.xml` for the download); a key or secret appears in the action's answer only.
- **Review fixes**: stock and price changes are Commerce's `offers.patch`, which merges only the given terms into the offer's row under its lock, so a counter sale or another change made meanwhile is never written back over (K5); a route cannot be both organisation-scoped and serve keys (authz refuses it at boot); an address sending keys is limited (1,200 a minute) before any key is verified; a rotation counts against the 10 working keys, the key in its overlap included; endpoint creates take a per-seller lock, so racing creates cannot pass 5; an import's apply records each row's result as it goes and an apply cut short is resumed by applying again; the SSRF guard also refuses IPv4-compatible `::/96` and `64:ff9b:1::/48`, and a slow name lookup counts against the attempt's 10 seconds; the stock summary's preview goes through Seller Hub's own route (`/api/integrations/tally/import`, 8 MB), so server actions keep Next's 1 MB limit.
- **Migrations**: Identity `0009_api_keys`; core-api `0115_seller_api` (numbered after other branches' 0113 and 0114, its snapshot based on 0112's).
- **Plan TD-08a (2026-11-07, `offers.md` §3.1)**: the stock and price batches take an `Idempotency-Key` and each item an optional `observedAt`; a value seen before the offer's own is recorded and answered `stale_ignored`; offers show `stock.observedAt`; a Tally preview takes `observedAt` and a row older than its offer's stock when applied is `stale_ignored`; each run of the API and of Tally is recorded for Seller Hub (`GET /v1/orgs/:orgId/stock/syncs`). Migration core-api `0170_stock_freshness` (with `sellerapi_tally_imports.observed_at`).
- **Plan TD-08b (2026-11-07)**: `/integrations/api-keys` and `/integrations/tally` show "Stock from your systems" to owners and members: each connector (Seller API, Tally stock summary, offer file, counter tablets) with its state ("Not used yet", "Working", "Last run failed", "3 runs failed in a row"), its last clean run and its last failure with why in words (`apps/seller` `lib/integrations.ts` `syncState`, `failureText`; the code itself when unknown).

## 1. Purpose and boundary

A seller that runs its own ERP or shop system connects it to {Brand}: **API keys** for its organisation (scoped, rotatable, revocable), a **REST API** for its offers, stock, prices and orders, **signed webhooks** when its orders, returns and payouts move, and a **Tally** bridge: its marketplace sales, counter bills, payouts and the platform's deductions exported as Tally vouchers, and Tally's stock summary imported back as stock and prices.

It does **not**: give a key anything a seller's owner could not do in Seller Hub, or anything beyond its scopes; act on another organisation; let the API create offers or locations (Seller Hub and its file sync do, offers.md O8; the API changes the stock and prices of offers that exist); file anything with Tally or the tax authority (the seller imports the file into its own Tally company); move money (the vouchers record what Payments and the counter already did); send a webhook body with personal data (bodies carry ids, statuses and amounts; the receiver reads the rest through the API).

| # | Invariant |
|---|---|
| K1 | A key's secret is shown once, when made or rotated; Identity stores only its SHA-256, compares in constant time, and never logs or returns it again |
| K2 | A key authenticates as its seller organisation and nothing else: every API route takes the organisation from the key, never from the request; another seller's offer or order is 404 |
| K3 | A key reaches only the seller API's routes (those that list the `apiKey` kind) and on each only with the route's scope; on any other route it is unauthenticated (401) and is never sent to session introspection |
| K4 | A revoked key is refused everywhere within 60 seconds (I4's bound); a rotated key keeps working only until its overlap ends (24 hours), then never again |
| K5 | Stock and price changes through the API or a Tally import take Commerce's one save path (offers.md O9): its checks (O10's MRP, the held units), movements (O3) and audit; an import changes nothing until the seller applies its preview, and a preview applies once |
| K6 | (TD-08a) A stock or price batch sent again with its Idempotency-Key has one effect and answers the first result; a count or price the seller's system saw before the offer's own is recorded and never applied (offers.md O11) |
| W1 | A webhook goes only to an `https` URL whose host is a public name or address: the URL checked when the endpoint is saved, and every address its host resolves to checked at every send, the request connecting to the checked address itself (no redirect is followed) |
| W2 | Every delivery is signed: HMAC-SHA256 under the endpoint's secret over `<timestamp>.<body>`; during a secret's rotation both signatures are sent |
| W3 | One delivery per endpoint and event (unique); a delivery is retried with exponential backoff and jitter until a 2xx, and after its last try is dead-lettered, never dropped; every attempt is in the delivery log |
| W4 | A seller sees and replays only its own endpoints and deliveries; a replay keeps the event's id, so receivers deduplicate it |
| T1 | A Tally export balances: in every voucher the debits equal the credits, to the paisa; amounts come from the documents as issued (invoices, bills, credit notes, Payments' statement), never recomputed from today's prices |
| T2 | Tally XML is built only with escaped text (no markup from data); imports are parsed by a parser that refuses DTDs and entities (XXE), with size, depth and row limits |

## 2. Data model

### 2.1 Identity: `api_keys`

| Column | |
|---|---|
| `id` | `sak_…`: also the key's public part, shown in lists |
| `org_id` | The seller organisation (kind `seller`) |
| `name` | The seller's label, ≤ 60 |
| `scopes` | text[] of `offers:read`, `stock:write`, `prices:write`, `orders:read`, `orders:write` (≥ 1) |
| `secret_hash` | SHA-256 hex of the secret (32 random bytes, base64url) |
| `status` | `active` · `revoked` |
| `expires_at` | Null; set to the end of the overlap when the key is rotated |
| `replaced_by` | The key that rotated it |
| `created_by`, `created_at`, `last_used_at` (written at most once a minute), `revoked_at`, `revoked_by` | |

Index (`org_id`, `status`). The token is `sak_<ULID>.<secret>`: the part before the dot finds the row, the part after is compared with its hash. At most 10 active keys per organisation.

### 2.2 core-api (`sellerapi` module)

**`sellerapi_webhook_endpoints`** (`whe_…`): `seller_org_id`, `url` (≤ 500), `description` (≤ 100), `events` (text[], ≥ 1, of §5's types), `secret_sealed` (AES-256-GCM under core-api's data key), `previous_secret_sealed` and `previous_secret_until` (a rotation's overlap), `status` (`active` · `disabled`), `created_by`, `created_at`, `updated_at`. At most 5 per seller.

**`sellerapi_webhook_deliveries`** (`whd_…`): `endpoint_id` (cascade), `seller_org_id`, `event_id` (the domain event's `evt_…`; a test send's own), `type`, `payload` (jsonb, the body sent), `status` (`pending` · `delivered` · `dead`), `attempts`, `next_attempt_at`, `last_attempt_at`, `last_status_code`, `last_error`, `delivered_at`, `dead_at`, `replays`, `created_at`. Unique (`endpoint_id`, `event_id`); indexes (`status`, `next_attempt_at`), (`seller_org_id`, `created_at`).

**`sellerapi_webhook_attempts`** (the delivery log): `delivery_id` (cascade), `attempt` (1…), `at`, `status_code` (null on a network error), `duration_ms`, `error` (≤ 200, e.g. `timeout`, `refused_address`), `response_snippet` (the first 500 characters of the answer). Primary key (`delivery_id`, `attempt`, `at`).

**`sellerapi_tally_settings`** (one row per seller, made on first save): `seller_org_id` (key), `company_name` (≤ 100, the Tally company's name, put in the file's header; null leaves Tally's current company), `ledgers` (jsonb: the ledger names of §6.2), `updated_by`, `updated_at`.

**`sellerapi_tally_imports`** (`tim_…`): `seller_org_id`, `location_id`, `format` (`xml` · `csv`), `apply_prices`, `rows` (jsonb: the preview), `results` (jsonb, after applying), `status` (`previewed` · `applied`), `created_by`, `created_at`, `expires_at` (an hour on), `applied_by`, `applied_at`.

No personal data: endpoints, deliveries and imports carry business data only. Retention: delivered and dead deliveries (and their attempts) are deleted 30 days after their last attempt; imports after 30 days.

## 3. State machines

**API key**: `active` → `revoked` (an owner; or the overlap of a rotation runs out, which is read, not written: an active key past `expires_at` is refused). Rotation: an active key not yet rotated → a new active key with its name and scopes; the old one's `expires_at` = now + 24 h, `replaced_by` = the new one. Audit `api_key.created`, `api_key.rotated`, `api_key.revoked` (name, scopes; never the secret).

**Webhook endpoint**: `active` ⇄ `disabled` (an owner); deleted with its deliveries. Secret rotation keeps the endpoint active. Audit `sellerapi.webhook.created|updated|secret_rotated|deleted`.

**Delivery**:

| From → to | Trigger | |
|---|---|---|
| — → `pending` | An event for a subscribed endpoint, in the consumer's transaction; a test send | `attempts` 0, due now |
| `pending` → `pending` | A failed attempt with tries left | `next_attempt_at` per §5.3 |
| `pending` → `delivered` | A 2xx | |
| `pending` → `dead` | The 10th failed attempt, or the endpoint disabled or deleted while it waited | Listed as dead-lettered |
| `dead` / `delivered` → `pending` | The seller replays it | `attempts` back to 0, `replays` + 1; audit `sellerapi.delivery.replayed` |

**Tally import**: `previewed` → `applied` (once; refused after `expires_at`: `IMPORT_EXPIRED`).

Any other move is `INVALID_TRANSITION` (409).

## 4. API

### 4.1 Keys (Identity)

New permissions: **`org:integrations:manage`** (owners: keys, webhooks, Tally), **`apikeys:verify`** (core-api's service client), and the scopes as permissions **`sellerapi:offers:read`**, **`sellerapi:stock:write`**, **`sellerapi:prices:write`**, **`sellerapi:orders:read`**, **`sellerapi:orders:write`** (held only by keys).

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/:orgId/api-keys` | `org:integrations:manage` | Active and recently ended keys: id, name, scopes, created, last used, overlap end |
| `POST /v1/orgs/:orgId/api-keys` | same | `name`, `scopes`; answers the key and its **token, once**; 409 `NOT_A_SELLER`, `TOO_MANY_KEYS` |
| `POST /v1/orgs/:orgId/api-keys/:keyId/rotate` | same | A new key and token, once; the old one ends in 24 h; 409 `ALREADY_ROTATED` |
| `POST /v1/orgs/:orgId/api-keys/:keyId/revoke` | same | At once |
| `POST /internal/api-keys/verify` | `apikeys:verify` (service) | `{ token }` → `{ active, key: { keyId, orgId, permissions } }`; inactive for unknown, revoked, expired, a wrong secret, or an organisation that is no longer an active seller |

**`packages/authz`**: a fourth principal, `{ kind: 'apiKey', keyId, orgId, permissions }`, kept apart from `Principal` so no existing handler can receive it. A route accepts keys only by listing `apiKey` in `kinds` (K3). A bearer token shaped like a key (`sak_<ULID>.<43 characters>`) is resolved through `authenticateApiKey` (core-api: Identity's verify, cached 60 seconds, K4) only on such routes; on any other route it is 401 without a call. OpenAPI documents these routes under the `sellerApiKey` scheme with the scope.

### 4.2 The seller API (core-api, `/seller-api/v1`)

Every route: `kinds: ['apiKey']` and the scope's permission; the organisation is the key's (K2); **300 requests a minute per key** across the API (429 `RATE_LIMITED` with `retry-after`; `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset` on every answer). Paise are strings, times ISO 8601 UTC. Lists page by an opaque `cursor` (`nextCursor` null at the end), `limit` 1–100 (50).

| Route | Scope | |
|---|---|---|
| `GET /seller-api/v1/me` | any | The key's id, organisation and scopes |
| `GET /seller-api/v1/offers?locationCode=&sku=&updatedSince=&cursor=&limit=` | `offers:read` | The seller's located offers, oldest change first: id, SKU, variant, title, location code, price and MRP, unit, status, stock (tracked, on hand, reserved, available, and since TD-08a `observedAt`: when on hand was last counted, null until a count is recorded), updated |
| `GET /seller-api/v1/offers/:offerId` | `offers:read` | One |
| `POST /seller-api/v1/stock` | `stock:write` | `Idempotency-Key` header (optional, recommended); `items` (1–100): `{ offerId }` or `{ sku, locationCode }`, with `onHand` (0–1,000,000) and optional `observedAt` (ISO 8601 with offset: when your system counted it) → per item `updated` · `unchanged` · `stale_ignored` (code `STOCK_STALE`, message, `newerAt`) · `failed` (code, message). Each item its own save (K5) under its own savepoint |
| `POST /seller-api/v1/prices` | `prices:write` | As above, with `pricePaise` (excluding GST), optional `mrpPaise` (null clears it) and optional `observedAt`; `stale_ignored` has code `PRICE_STALE` |
| `GET /seller-api/v1/orders?status=&updatedSince=&cursor=&limit=` | `orders:read` | The seller's marketplace orders once paid: id, checkout, status, accept-by, promised date, delivery mode, ship-to city and pincode, lines (SKU, description, HSN, unit, quantity, unit price, taxable, GST rate and amount, total), totals, invoice number, dates |
| `GET /seller-api/v1/orders/:orderId` | `orders:read` | One |
| `POST /seller-api/v1/orders/:orderId/accept` | `orders:write` | `promisedDate` for the seller's own delivery; Commerce's accept (M4), repeat-safe |

**Replays and order (TD-08a, K6).** A set is not safe to repeat once something else changed the stock: a batch retried after a counter sale would put the sold units back. So the stock and price batches take an `Idempotency-Key` (ADR-0023, scoped to the seller): the items' saves, the API connector's run and the stored answer commit in one transaction, a replay with the key answers the first result and changes nothing, and the same key with another batch is 422 `IDEMPOTENCY_KEY_REUSED` (keys are kept 24 hours). Independently, an item's `observedAt` orders it against the offer's own stock: a count seen before the offer's last count or last movement (a sale, a return, an adjustment) is recorded as a superseded movement and answered `stale_ignored` with `newerAt`; a price seen before the offer took its current price is kept out the same way (a price equal to the offer's is simply `unchanged`). Without `observedAt` the arrival time (core-api's clock) is used, so an item applies as before, unless another core-api instance whose clock runs ahead recorded a sale or count in the same moment: instances are kept on NTP time, so that window is at most a second or two, and an item caught in it is answered `stale_ignored` and can be sent again.

**What is stored under a key.** A batch that completes is stored with every item's outcome, refused (4xx) items included: its replay answers the same, so sending a corrected batch takes a new key. A batch that fails as a whole (500, a dropped connection) stores nothing and records no run: nothing of it was applied, and it may be sent again with the same key. The items are saved in offer id order whatever their order in the request (the answer keeps the request's order); an item that meets another writer's lock is answered `failed` with `OFFER_BUSY` and the rest go on.

**Additive v1 fields.** `stale_ignored` (with `newerAt`), the item and Tally `observedAt`, and the offer's `stock.observedAt` were added to v1 without a new version. Clients must ignore fields they do not know and treat an outcome they do not know as not applied.

Accepting twice answers the order. The customer's name, phone and address lines are not in the API (§9 Q5).

### 4.3 Webhooks and Tally (core-api, Seller Hub)

All `org:integrations:manage`, org-scoped.

| Route | |
|---|---|
| `GET /v1/orgs/:orgId/webhooks` | Endpoints (no secrets) with their last delivery |
| `POST /v1/orgs/:orgId/webhooks` | `url`, `events`, `description` → the endpoint and its **secret, once**; 422 `URL_REFUSED` (W1), 409 `TOO_MANY_ENDPOINTS` |
| `PUT /v1/orgs/:orgId/webhooks/:endpointId` | `url`, `events`, `description`, `status` |
| `POST /v1/orgs/:orgId/webhooks/:endpointId/rotate-secret` | A new secret, once; the old one is also signed with for 24 h |
| `DELETE /v1/orgs/:orgId/webhooks/:endpointId` | With its deliveries |
| `POST /v1/orgs/:orgId/webhooks/:endpointId/test` | A `ping` delivery, sent by the next run of the sender |
| `GET /v1/orgs/:orgId/webhooks/deliveries?endpointId=&status=` | The latest 100; `status=dead` is the dead-letter list |
| `GET /v1/orgs/:orgId/webhooks/deliveries/:deliveryId` | With its attempts (the log) |
| `POST /v1/orgs/:orgId/webhooks/deliveries/:deliveryId/replay` | §3 |
| `GET` / `PUT /v1/orgs/:orgId/tally/settings` | The company name and ledger names (defaults until saved) |
| `GET /v1/orgs/:orgId/tally/export?from=&to=&include=` | `include` of `sales,counter,deductions,payouts` (all by default); a period of at most 92 days (IST dates) → `{ fileName, xml, counts, warnings }`; Seller Hub serves the XML as a download |
| `POST /v1/orgs/:orgId/tally/imports` | `locationId`, `format`, `content` (≤ 2 MB of text), `applyPrices`, and since TD-08a optional `observedAt` (when the summary was taken in Tally; the upload's time if left out) → the preview (§6.4), with its `observedAt` |
| `GET /v1/orgs/:orgId/tally/imports/:importId` | The preview, or the results once applied |
| `POST /v1/orgs/:orgId/tally/imports/:importId/apply` | K5 |

## 5. Events and webhooks

### 5.1 Consumed

core-api's consumer gives each event to the module, which writes one delivery per active endpoint of the seller subscribed to its type (W3; the consumer's own dedupe makes a redelivered event a no-op):

| Event | Webhook type | Seller |
|---|---|---|
| `commerce.seller_order.paid.v1` | `order.created` | `sellerOrgId` |
| `commerce.seller_order.accepted.v1` | `order.accepted` | same |
| `commerce.seller_order.dispatched.v1` | `order.dispatched` | same |
| `commerce.seller_order.delivered.v1` | `order.delivered` | same |
| `commerce.seller_order.cancelled.v1` | `order.cancelled` | same |
| `commerce.seller_order.return_requested.v1` | `return.requested` | same |
| `commerce.seller_order.refund_started.v1` | `refund.started` | same |
| `commerce.seller_order.released.v1` | `payout.released` | same |
| `payments.payout.settled.v1` | `payout.settled` | `payeeRef` |
| `payments.payout.failed.v1` | `payout.failed` | `payeeRef` |

The routes to core-api's queue gain `commerce.seller_order.{paid,accepted,dispatched,return_requested,refund_started,released}.` (delivered and cancelled are routed already) and `payments.payout.`. None is published.

### 5.2 The request

`POST` to the endpoint's URL, `content-type: application/json`, body `{ "id": "evt_…", "type": "order.dispatched", "createdAt": "…", "data": { … } }` (`data` is the event's own ids, dates and amounts). Headers:

| Header | |
|---|---|
| `Webhook-Id` | The event id (a replay or retry sends the same) |
| `Webhook-Timestamp` | Unix seconds of this attempt |
| `Webhook-Signature` | `t=<timestamp>,v1=<hex>`, and a second `v1=` during a rotation's overlap; `hex` = HMAC-SHA256(secret, `<timestamp>.<body>`) |
| `Webhook-Event` | The type |

Receivers check a signature in constant time and refuse a timestamp more than **5 minutes** from their clock (the replay window), then deduplicate by `Webhook-Id`.

### 5.3 Sending, retries and the dead-letter list

The sender (a core-api job) takes up to 20 due deliveries at a time (`FOR UPDATE SKIP LOCKED`, a 2-minute lease), sends 5 at once, 10 seconds' timeout, no redirects, and reads at most 1 KB of the answer. A 2xx delivers. Anything else is a failed attempt, logged; the next is due after **1 minute × 2^(attempt−1)** (1, 2, 4 … 256 minutes) with **±20% jitter**; the **10th** failure dead-letters it (about 8½ hours after the first). The seller sees the dead-letter list in Seller Hub and replays from it.

The address check (W1) runs at send time on every address the host resolves to and connects to the checked address itself (no second lookup), so DNS rebinding cannot reach a private address. Refused: loopback, private (RFC 1918), CGNAT, link-local, unique-local, multicast, unspecified, documentation and benchmark ranges, and IPv4-mapped forms of them; hosts `localhost`, `*.localhost`, `*.local`, `*.internal`; URLs with a user or password.

## 6. Tally

### 6.1 Export

An `ENVELOPE` / `HEADER` (`TALLYREQUEST` Import Data) / `BODY` / `IMPORTDATA` / `REQUESTDESC` (`REPORTNAME` Vouchers, `STATICVARIABLES` / `SVCURRENTCOMPANY` when set) / `REQUESTDATA` with one `TALLYMESSAGE` per voucher. Each `VOUCHER` has `VCHTYPE` and `ACTION="Create"`, `REMOTEID` (our document's id), `DATE` and `EFFECTIVEDATE` (`YYYYMMDD`, IST), `VOUCHERTYPENAME`, `VOUCHERNUMBER`, `PARTYLEDGERNAME`, `PERSISTEDVIEW` (Accounting Voucher View), `NARRATION`, and `ALLLEDGERENTRIES.LIST` entries: `LEDGERNAME`, `ISDEEMEDPOSITIVE` (Yes for a debit), `AMOUNT` (rupees with two decimals, negative for a debit). Debits equal credits in every voucher (T1).

| Voucher | From | Dated | Entries |
|---|---|---|---|
| **Sales** (marketplace) | The seller's orders with a goods invoice, dispatched in the period | Dispatch | Dr marketplace settlement (the order's total); Cr marketplace sales (taxable); Cr output CGST and SGST (each line's GST halved, an odd paisa to CGST), or output IGST for an interstate order. Number: the invoice number |
| **Sales** (counter) | POS bills billed in the period | Billed | Dr the tenders' ledgers (cash, UPI, card, counter credit); Cr counter sales; Cr output CGST and SGST. Number: the bill number |
| **Credit Note** (counter) | POS returns in the period | Returned | Dr counter sales, output CGST and SGST; Cr the refund's ledger. Number: the credit note's |
| **Journal** (deductions) | Payments' statement: each release in the period | Released | Dr marketplace commission; Dr input GST on marketplace fees; Dr TDS receivable (194-O); Dr TCS receivable (GST); Cr marketplace settlement (their sum) |
| **Receipt** (payouts) | Payments' statement: payouts settled in the period | Settled | Dr bank; Cr marketplace settlement |

### 6.2 Ledgers

The seller's Tally company must have these ledgers (Seller Hub lists them, and the seller renames them to its own): marketplace settlement (`Marketplace Settlement`, under Sundry Debtors), marketplace sales (`Sales - Marketplace`), counter sales (`Sales - Counter`), `Output CGST`, `Output SGST`, `Output IGST` (Duties & Taxes, GST), `Cash`, `UPI Collections`, `Card Collections`, `Counter Credit Customers`, `Marketplace Commission`, `Input GST on Marketplace Fees`, `TDS Receivable (e-commerce)`, `TCS Receivable (GST)`, `Bank`. Names are 1–100 characters without control characters.

### 6.3 Escaping (T2)

Text is XML-escaped (`& < > " '`), characters XML 1.0 forbids are dropped, and narrations are at most 200 characters. Nothing from data reaches an element or attribute name.

### 6.4 Stock summary import

Tally's **Stock Summary** exported as XML (`DSPACCNAME`/`DSPDISPNAME` followed by `DSPSTKINFO`/`DSPSTKCL` with `DSPCLQTY`, `DSPCLRATE`, `DSPCLAMTA`) or as CSV/Excel-saved-as-CSV (a header row with *Particulars* and *Quantity*, optionally *Rate* and *Value*; title rows above it, a *Grand Total* row). Seller Hub decodes the file (UTF-8, or UTF-16 as Tally writes by default) and sends text. Each item row: name, closing quantity (`120 Nos`, `1,200 Box`), rate (`450.00/Nos`). A row **matches** an offer at the chosen location when the item's name equals the variant's SKU (case and spaces ignored; Tally's item name or alias is set to the SKU). The preview lists each row: matched offer, on hand now → new, price now → new (with **apply prices** only: the rate as the price excluding GST), and why a row will not apply: `unmatched`, `quantity_invalid` (negative, fractional, above 1,000,000), `rate_invalid`, `unchanged`. Applying saves each `update` row through K5 and records per-row results. Limits: 2 MB, 5,000 rows, depth 32. Since TD-08a every row carries the summary's `observedAt`: a row whose offer's stock changed after the summary was taken (a sale, a count, an adjustment between preview and apply) is recorded and answered `stale_ignored` (`STOCK_STALE`; `PRICE_STALE` for a rate older than the offer's price), and each apply, or a file that cannot be read, is the seller's Tally connector's run (offers.md §3.1). A row whose count already matched is applied too: it confirms the count as of the summary (answered `unchanged`), so an offer fed by a daily import stays confirmed.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Identity down when a key is used | 503 `AUTH_UNAVAILABLE`; a key verified in the last 60 seconds keeps working from the cache |
| A key leaked | The owner revokes it: refused everywhere within 60 seconds (K4); `last_used_at` shows whether it was used |
| A rotation not finished in the seller's system within 24 hours | The old key stops; the seller rotates again from the new one |
| The receiver is down | Retried for about 8½ hours (§5.3), then dead-lettered and shown in Seller Hub; replayable |
| The receiver answers slowly | 10-second timeout, retried; the sender's lease keeps two instances from sending one delivery at once |
| The receiver's host moves to a private address | Refused at send time (`refused_address`), logged, retried, dead-lettered |
| Two consumers handle one event | The consumer's dedupe and the unique (endpoint, event) let one delivery in |
| An endpoint disabled with deliveries waiting | They are dead-lettered at their next turn (§3) and can be replayed once it is active again |
| Payments down during a Tally export | 503: the export needs the statement for deductions and payouts; `include=sales,counter` still works |
| A period with too many documents | 422 `EXPORT_TOO_LARGE` (over 5,000 vouchers): a shorter period |
| An import row Commerce refuses (MRP, held units, a closed location) | That row's result is `failed` with Commerce's code; the others apply |
| A preview applied twice, or after an hour | 409 `INVALID_TRANSITION`, `IMPORT_EXPIRED` |
| A stock batch retried after a sale (TD-08a) | With its Idempotency-Key: the first answer, nothing moves. Without one: items carrying `observedAt` are `stale_ignored`; items without it apply as a new count |
| A feed or an import older than the offer's stock | Recorded as a superseded movement, not applied, `stale_ignored` with the newer time; the run is still clean |
| The seller's connector keeps failing | Each run's failure and code is recorded; Seller Hub shows it on the integrations pages (`GET /v1/orgs/:orgId/stock/syncs`, TD-08b) |
| A malicious XML file (DOCTYPE, entities, deep nesting, huge) | 422 `FILE_INVALID` before any row is read |

## 8. Tests

- Identity (`api-keys.test.ts`): a key's token shown once and stored as a hash; verify accepts it with its scopes and refuses a wrong secret, a revoked key, an expired overlap and a non-seller; rotation's overlap with a fake clock; owners only; another organisation's key is 404; audit rows carry no secret.
- authz (`authz.test.ts`): a key token on a route without `apiKey` is 401 and never reaches `authenticate`; with it, a missing scope is 403; a user on an `apiKey` route is 403.
- core-api pure (`sellerapi-rules.test.ts`): signatures (and a receiver's check), the retry schedule and its jitter bounds, the address classifier, URL checks, event mapping, cursors, the rate limiter on a fake clock; (`tally-xml.test.ts`): the export against the committed fixture of what Tally's import accepts (`test/fixtures/tally/`: envelope, voucher types, ledger names, GST ledgers, `YYYYMMDD` dates, balanced amounts), escaping of hostile names; the parser refusing DTDs and entities; the stock summary parser on committed XML and CSV exports.
- core-api integration (`sellerapi.test.ts`): **the plan's verify**: contract tests calling every seller API route through the generated client (the response schema is Fastify's serializer, so a mismatch fails the call); seller B's key reading seller two's offer and order gets 404 and its list holds only its own; scopes (403); the rate limit; stock and price sets with movements; accept; a webhook from a seller-order event, signed, failing 10 times with a fake clock and transport, its schedule within the backoff bounds, then dead-lettered and replayed; SSRF refusals at save and at send; the Tally export of a period with a marketplace order, counter bills and a return, and a statement, validated against the fixture; an import previewed and applied once.
- TD-08a (`sellerapi.test.ts`, `pos.test.ts`): a replayed stock batch with its Idempotency-Key has one effect and a reused key is 422; a count and a price seen before the offer's own are `stale_ignored` and recorded; an API count seen before a counter sale is kept out; a Tally row taken before a later loss is kept out and one dated after applies; the API's, Tally's and the counter's runs.
- Seller Hub (`integrations.test.ts`): scope labels, delivery tones, the file decoder (UTF-16 with a BOM), the export period.
- Playwright (`apps/seller/e2e/integrations.spec.ts`): an owner creates a key in Seller Hub, calls the API with it, adds a webhook to a receiver the test runs, sends a test, sees the signed request arrive and the delivery logged as delivered.

## 9. Open questions

Defaults built while the owner was away; each can change before launch.

| # | Question | Default built |
|---|---|---|
| Q1 | Where keys live, and who makes them | **Identity** (with sessions and service clients, I5), **owners only** (`org:integrations:manage`), at most 10 active per seller |
| Q2 | Scopes | Five: `offers:read`, `stock:write`, `prices:write`, `orders:read`, `orders:write` (accepting). No scope creates offers, cancels or dispatches: those stay in Seller Hub until sellers ask |
| Q3 | Rotation overlap and revocation lag | **24 hours** of overlap; revocation within **60 seconds** (core-api caches a verified key as long as a session) |
| Q4 | Rate limit | **300 requests a minute per key**, in process (as the other limits until Redis); batch writes take 100 items |
| Q5 | Personal data in the API and webhooks | **None**: orders carry the ship-to city and pincode, not the customer's name, phone or address; webhooks carry ids and amounts. A seller delivering itself reads the address in Seller Hub |
| Q6 | Retry schedule and retention | **10 attempts** over about 8½ hours (1 minute doubling, ±20% jitter), then the dead-letter list; deliveries and their log kept **30 days** |
| Q7 | Endpoints that keep failing | Not disabled automatically; the seller sees the dead letters. Disabling after a day of failures waits for real use |
| Q8 | Tally ledgers and the GST split | The default ledger names of §6.2, renamable per seller; a marketplace invoice's CGST/SGST split per line with the odd paisa to CGST (as the counter), which can differ from Payments' printed invoice by a paisa on rare lines; commission GST in one input ledger (the seller's accountant splits it if it claims it by head) |
| Q9 | Marketplace credit notes and re-imports | Marketplace returns' credit notes (issued by Payments) are **not exported in v1**: the accountant enters them from the GST page. Vouchers carry `REMOTEID` and our numbers; importing the same period twice duplicates them in Tally unless the seller deletes the first import |
| Q10 | Matching Tally items | By **SKU equal to the Tally item's name** (case and spaces ignored), one location per import; the rate updates prices only when the seller asks (a stock summary's rate is often the valuation rate, not the selling price) |
| Q11 | The sender's home | A **core-api job** like the other sweeps, so it reads its tables directly; it moves to the workers service when core-api's jobs do |
| Q12 | A Tally test company | The export is checked against a committed fixture written from Tally's documented import format, not against a live Tally: the owner's accountant imports one export into a test company before launch |
