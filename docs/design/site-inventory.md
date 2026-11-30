# Contractor site inventory: issue and consumption, waste, counts, transfers and surplus

**Status:** built (plan TD-26, 2026-11-17); waits for the batch gate.
Source: the [direct-procurement roadmap](procurement-roadmap.md) row TD-26 and the
quality-hold extension shared with TD-10 and TD-11, the [TD-01 audit](procurement-journey-audit.md)
§4.5 (owner, 2026-11-08: a separate quantity ledger owned by the buying organisation, fed only by
accepted receipt lines, never the seller's stock and never a money ledger; a custodian role at the
site), [goods-receiving.md](goods-receiving.md) (TD-10: receipts, versions, inspection),
[returns.md](returns.md) (TD-11) and [purchasing.md](purchasing.md) P2, P6 (TD-02, TD-04: sites).

## 1. Purpose and boundary

A contractor's site store receives 100 bags of cement, issues 40 to the masonry gang for the
ground-floor walls, gets 6 back unused, records 32 used and 2 split, counts the store on Saturday
and finds one bag short, sends 20 to the next site and learns 19 arrived. Until now the platform
stopped at the receipt: TD-10 knew what each order line accepted, but nothing knew where the goods
went, what was used, what was wasted, or what one site had spare before another bought more.

TD-26 keeps a **site stock ledger** for a business that buys: per site (a procurement context),
variant, unit and lot, the quantity available in the store, issued to crews, in transit to another
site of the business, and what was consumed, wasted, returned to the supplier or lost on the way.
Every change is an append-only movement from one bucket to another, under the site's lock.

It does **not**: value stock or post money (Payments and budgets keep money; a quantity here has no
price); write the seller's stock (`commerce_price_items` and `commerce_stock_movements` stay the
seller's, TD-08); receive goods (TD-10 does; this ledger follows it); refund or credit (TD-11);
plan demand (TD-23 need-by dates reserve nothing); move goods between a supplier's branches (TD-21).

**What was already there** (verified 2026-11-17): sites (`commerce_procurement_contexts`, TD-02/TD-04),
receipts per line with lots and inspection (TD-10), several returns per order (TD-11), the
receiver role, a business's members (Identity's port). There was **no** buyer-side stock table,
no issue or consumption record, no custodian role and no site-to-site movement (TD-01 audit §5:
"Buyer site stock — absent"). The seller's offer stock (TD-08) gave the patterns reused here:
append-only movements, a trigger refusing updates, idempotency keys, a lock per stock unit.

## 2. Decisions

| # | Decision |
|---|---|
| S1 | **The buying business's own ledger.** A balance is keyed by business, site, variant, unit and lot (the receipt line's batch; none is `''`). It never touches a seller's stock and carries no price: quantities are whole units of the order line's unit, as TD-10 counts them. Only a business's order bought for a site (its checkout's site, or its RFQ's) feeds it; a person's own order and a business's order with no site do not. Per business, `commerce.site_stock.enabled` stops feeding (what was fed stays). |
| S2 | **Buckets and movements.** `available` (in the store), `issued` (with crews), `in_transit` (sent to another site, not yet received) hold goods; `consumed`, `wasted`, `returned` (to the supplier) and `lost` (a transfer's shortfall) count where they went; `received`, `adjusted` (counts, signed), `transferred_in` and `transferred_out` total what came and went. Each movement moves a whole quantity from one bucket to another (`from_bucket`, `to_bucket`) and changes its balance row in the same transaction under the site's advisory lock; the database refuses any bucket below 0, and a trigger refuses any change to a movement. **Held for inspection** is never in the ledger: the site's view reads it live from TD-10 (held per line), so quarantined goods are never available. |
| S3 | **Fed by accepted receipts, once.** In the transaction of every TD-10 receipt, correction and inspection of a site order, the site's accepted quantity per order line and lot (current receipt versions plus inspection releases, exactly TD-10's `accepted`) is compared with what the ledger already took from that line, and only the difference is posted (`receipt` in, `receipt_correction` out). A replay or a second read posts nothing. Damaged, rejected and held goods never enter. A correction taking back goods already issued, sent or used is refused (409 `SITE_STOCK_IN_USE`: return them to the store or count first), so the store never goes below nothing. |
| S4 | **Returns (TD-11) once, each fixed when it is asked** (review 1). When a customer's return of a site order is asked, what it takes from the store is worked out once, in the request's transaction under the order's and the site's locks: the units it asks for, less those of the line that never entered the store (counted but neither accepted nor held: damaged or rejected) that earlier open returns did not already take, never more than the line accepted. Those units move `available` → `returned` as movements naming the return (`return_id`). Its withdrawal or Ops' rejection gives back exactly what it took; its replacement, once it arrives, brings its units in (`replacement`, lot `''`, once per return). A later receipt, correction or inspection never moves a return's units again: an inspector rejecting goods still held after a return leaves the store as it is, and releasing them adds only what was released. A return asking for goods the store no longer has (issued, sent or used) is refused (409 `SITE_STOCK_IN_USE`) **before** the money is disputed or a pickup booked (review 4: a read-only check, made again under the lock). Goods leave from the line's lots in lot order. Warranty returns and shortfall credits move nothing (goods never arrived, or are handled under the warranty). |
| S5 | **Issue is not consumption.** An issue moves goods to a crew (`crew`, a label up to 80 characters, and an optional `workPackage`). Consumption, an unused return to the store and waste are each recorded **against an issue**, never more than it still has out. Recording consumption straight from the store, without an issue, is allowed only where the business allows it (`direct_consumption`, off by default). |
| S6 | **Waste needs a reason.** `breakage`, `offcut`, `spoiled`, `theft` or `other`, and for `other` a note; from an issue or from the store. |
| S7 | **Counts, of the store the keeper saw** (review 2). A custodian enters the counted quantity of a balance's store and the page sends what the store showed then (`expected`); the difference is posted as a `count_gain` or `count_loss` with the expected and counted quantities, the reason and who counted, and a count that matches is kept as `count_match` (quantity 0) so its key is used once. A count is refused (409 `COUNT_STALE`: count again) when the store holds another figure now, or when anything moved on that line after the count was made (a draft sent later), so an offline count never overwrites what happened since. This is a rule, not a setting: applying a stale count would make the store wrong. |
| S8 | **Reversal, never edit.** An issue, consumption, unused return, waste or count may be reversed once, with a reason: a new movement the other way naming the one it reverses (unique); both stay. A reversal is refused when it would make a bucket negative (`SITE_STOCK_IN_USE`), and an issue is reversed only while nothing was recorded against it (`ISSUE_IN_USE`). Receipt-, return- and transfer-fed movements are not reversed by hand: their own flows correct them. Who may count and reverse is a setting (`corrections_by`: custodians, default, or owners only). |
| S9 | **Duplicates and offline drafts.** Every keeping write needs an `Idempotency-Key`, unique per business: the same key answers the first movement; the same key with another body is refused (409 `IDEMPOTENCY_MISMATCH`). A movement carries when it happened at the site (`occurredAt`, at most 5 minutes ahead and `backdate_days` back) beside when it was recorded. The web keeps a form it could not send on the device with its key, shows it as **not synced**, and sends it again on "Send now" or when the connection returns; the server's authorization and checks under the lock decide, and a refused draft shows why. A refusal for a passing reason (the server busy or unavailable, a rate limit) is not a refusal: the draft stays unsynced and is sent again (review 3). |
| S10 | **Transfers within the same business.** A transfer names a destination site of the **same business** (another's is absent, 404) that is open, and lines from the sender's balances: dispatch moves them to `in_transit` at the sender. The destination's keeper records what arrived per line (no more than was sent); a shortfall needs a reason and is booked `lost` at the sender. Before receipt the sender may cancel (back to available). Both sites are locked in id order. Lots travel with the goods. |
| S11 | **Custodians.** Identity's new role `custodian` holds `org:stock:keep` (and reads purchases); owners hold it too. Owners (`org:purchases:approve`) name each site's custodians from the members whose role keeps stock. Under `custodian_scope = assigned` a custodian keeps only the sites naming them; under `any_site` (default) any custodian keeps every site of the business; owners keep every site. |
| S12 | **Usable surplus before sourcing.** A business reads, per variant, what is available (not held, issued or in transit) at its other sites (`surplus_from`: every site, default, or closed sites only). The site's stock page shows it beside the site's own stock, and every site's page lists the business's surplus before anyone buys more. |
| S13 | **Authorization.** Reads: `org:purchases:read` (members, purchasers, receivers, custodians, owners); keeping: `org:stock:keep` and S11's scope; custodians named by owners. Another business's site, balance, movement or transfer is absent (404). A closed site still keeps what it holds (issue, count, transfer out), but receives no transfer. Writes are limited per person and hour. |

## 3. Data (`core_api`, migration `0187_site_inventory`)

- `commerce_site_stock` (`ssb_`): `buyer_org_id`, `context_id`, `variant_id`, `unit`, `lot`,
  `name` (the order line's description when first fed), `available`, `issued`, `in_transit`,
  `consumed`, `wasted`, `returned`, `lost`, `received`, `adjusted` (signed), `transferred_in`,
  `transferred_out`, `version`; unique per site, variant, unit and lot; every bucket but `adjusted`
  checked at least 0.
- `commerce_site_stock_movements` (`ssm_`, append-only by trigger): the balance, `kind`
  (`receipt`, `receipt_correction`, `supplier_return`, `supplier_return_cancelled`, `replacement`,
  `issue`, `consumption`, `crew_return`, `waste`, `count_gain`, `count_loss`, `transfer_out`,
  `transfer_in`, `transfer_delivered`, `transfer_loss`, `transfer_cancelled`, `reversal`),
  `from_bucket`, `to_bucket`, `quantity`, `order_id`/`line_no` (fed), `return_id` (S4), `issue_id`,
  `transfer_id`, `reverses_id` (unique; each of these four a foreign key: to the returns, to the
  movements themselves, to the transfers, whose row is written before its movements), `crew`, `work_package`, `reason`, `note`, `counted`/`expected`,
  `occurred_at`, `recorded_by`, `recorded_at`, `request_key`/`request_hash` (unique per business).
- `commerce_site_stock_transfers` (`sst_`): from and to sites, `status` (`in_transit`, `received`,
  `cancelled`), `lines` (balance, variant, unit, lot, name, sent, received), `note`,
  `discrepancy_note`, who and when dispatched, received or cancelled, `request_key`/`request_hash`.
- `commerce_site_custodians`: site, member, business, who named them and when.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/:orgId/site-stock` | `org:purchases:read` | Each site: lines in stock, units available, issued and in transit, open transfers; whether the viewer keeps stock |
| `GET /v1/orgs/:orgId/site-stock/:contextId` | `org:purchases:read` | Balances with held-for-inspection, open issues, transfers in and out, custodians, what the viewer may do |
| `GET /v1/orgs/:orgId/site-stock/:contextId/movements?balanceId=` | `org:purchases:read` | The latest 200 movements |
| `POST /v1/orgs/:orgId/site-stock/:contextId/movements` | `org:stock:keep` | S5 to S7: `kind` `issue`, `consumption`, `crew_return`, `waste` or `count`. 409 `SITE_STOCK_IN_USE`, `ISSUE_SHORT`, `COUNT_STALE`, `IDEMPOTENCY_MISMATCH`; 422 `STOCK_MOVE_INVALID`, `ISSUE_REQUIRED`, `OCCURRED_AT_INVALID`, `IDEMPOTENCY_KEY_REQUIRED`; 403 `NOT_CUSTODIAN`, `OWNERS_CORRECT` |
| `POST …/site-stock/:contextId/movements/:movementId/reversal` | `org:stock:keep` | S8. 409 `REVERSED`, `NOT_REVERSIBLE`, `ISSUE_IN_USE`, `SITE_STOCK_IN_USE` |
| `PUT …/site-stock/:contextId/custodians` | `org:purchases:approve` | S11: `userIds`. 422 `CUSTODIAN_INVALID`; 503 `MEMBERS_UNAVAILABLE` |
| `POST …/site-stock/:contextId/transfers` | `org:stock:keep` | S10: `toContextId`, `lines` (`balanceId`, `quantity`), `note`. 422 `TRANSFER_INVALID` |
| `POST /v1/orgs/:orgId/site-stock-transfers/:transferId/receipt` · `/cancel` | `org:stock:keep` (destination's keeper; sender's) | S10: `lines` (`received`), `note`. 409 `TRANSFER_DONE` |
| `GET /v1/orgs/:orgId/site-stock-surplus?variantIds=&exceptContextId=` | `org:purchases:read` | S12 |

Audited: `commerce.site_stock.kept`, `.reversed`, `.custodians_set`, `.transfer_sent`,
`.transfer_received`, `.transfer_cancelled`, with ids and quantities, never notes. Fed movements
are audited by the receipt or return that caused them.

## 5. Settings (Commerce's, in force once saved; each for the owner to confirm)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.site_stock.enabled` | on | default, `party:<buyer org>` | S1 |
| `commerce.site_stock.custodian_scope` | `any_site` | default, `party:<buyer org>` | S11: or `assigned` |
| `commerce.site_stock.corrections_by` | `custodians` | default, `party:<buyer org>` | S7, S8: or `owners` |
| `commerce.site_stock.direct_consumption` | off | default, `party:<buyer org>` | S5 |
| `commerce.site_stock.backdate_days` | 7 | default | S9 |
| `commerce.site_stock.surplus_from` | `all_sites` | default, `party:<buyer org>` | S12: or `closed_sites` |
| `commerce.site_stock.writes_per_hour` | 600 | default | Per person (offline drafts arrive in bursts) |

## 6. Screens

**Web** (en, hi, kn; Hindi and Kannada machine drafts for review): from a business's purchases
page, **Site stock** (`/account/purchases/stock?for=`) lists its sites with what each holds and the
business's usable surplus; a site's page (`/account/purchases/stock/[contextId]?for=`) shows each
balance (available, held for inspection, issued, in transit, consumed, wasted, returned), the open
issues with forms to record consumption, an unused return or waste against them, forms to issue,
waste from the store and count, transfers in and out (send, receive with a shortfall's reason,
cancel), reversals of recent movements, the site's custodians (owners name them) and surplus at
the business's other sites. Forms a keeper could not send stay on the device as **not synced**
drafts with their keys, sent again by "Send now" or when the connection returns.

## 7. Left, and for the owner

0. **A return refused under the lock leaves its dispute (batch 12 review, LOW).** `checkReturn`
   reads without the site lock; a custodian issuing the units before the request's transaction
   takes it makes `returnAsked` refuse (`SITE_STOCK_IN_USE`) after Payments' dispute was opened, as
   TD-11's other refusals under the lock do. The release clears it; until then TD-12's check may
   show Ops a `payment_mismatch` (payment-visibility.md §8). No money moves.
1. **Every default in §5**, and the custodian role (TD-01 audit §4.5: "owner to confirm the
   custodian roles").
2. **Crews are labels.** An issue names its crew as words; linking issues to a roster (or to BOQ
   rows as work packages) is left.
3. **Offline:** drafts survive a lost connection and a reload on the same device and browser
   (local storage, per signed-in member and business); the pages themselves are read online. A
   full offline mode with a service-worker cache is left.
4. **Surplus in the cart:** surplus is shown on the stock pages; showing it inside the cart, an RFQ
   or a saved purchase, or reserving it for another site, is left (TD-23's need-by dates could
   then subtract planned demand).
5. **Returns from another site:** a return of goods that were transferred away from the receiving
   site is refused until they are sent back to it (S4 reads the receiving site's store).
6. **Valuation:** none by design (TD-01 §4.5). Consumption by value would read order prices and
   is left.
7. **Erasure:** movements and transfers are the business's records; they keep the actor by id and
   the business's words (crew labels, notes, reasons), as receipts do (goods-receiving.md §8 item
   8). A person's custodian assignments are deleted with them. No person's contact details are
   stored.
8. **Not built:** Ops' view of site stock; Seller Hub changes (none needed); an e2e test.

## 8. Tests

- `services/core-api/test/site-stock-rules.test.ts` (pure): bucket arithmetic and its bounds; each
  kind's way; accepted per line and lot from receipts and inspections; what a return takes when it
  is asked (never-entered units first, earlier returns, held goods, lines never received); lots
  taken and given back; an issue's units still out; a count's difference and its staleness; the
  keeping forms' checks; transfer lines and receipts; who keeps and corrects; property tests that
  no sequence of movements the ledger accepts leaves a bucket below nothing or a unit unaccounted
  for.
- `services/core-api/test/site-stock.test.ts`: a site order received in two parts, inspected and
  corrected, feeding the site once per lot (a replayed receipt adds nothing); held and rejected
  goods never available; a correction refused when the goods were issued; issue, use, unused
  return and waste against an issue, never beyond it, use from the store only where allowed;
  only keepers keep, and another business's site or line is absent; a replayed key, a mismatched
  one, a missing one and the same key sent twice at once; a draft too old; counts with their
  reason, a stale count refused, reversals once, an issue in use not reversed, corrections by
  owners only; a return refused before the money is disputed when the store lacks the goods, taken
  out when asked and put back when withdrawn; a return's take unchanged by a later inspection,
  which adds only what it releases; a replacement brought in once; a staged transfer with a
  shortfall, a replay, one cancelled, one to a site not the business's; surplus across sites,
  every site or closed ones; custodians named by owners under the assigned scope, and erasure of a
  custodian's assignments. A receipt correction while a return is open is not tested: TD-10
  refuses it in that state.
- `services/identity/test/roles.test.ts`: the keep permission and the custodian role.
- `apps/web/test/site-stock.test.ts`: the links and roles; the forms' readers (a count with what it
  saw); the drafts' queue (read back safely, a key once, taken, refused, unanswered, or refused for
  a passing reason and kept to send again).
