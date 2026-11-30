# Branch stock transfers and in-transit discrepancies

**Status:** built (plan TD-21, 2026-11-17); waits for the batch gate. Source: the
[direct-procurement roadmap](procurement-roadmap.md) row TD-21 ("two outlets of the same
stock owner transfer via dispatched/in-transit/received states, with discrepancy and reversal
records; source and destination cannot both count units available in transit; distinguish a
transfer from a distributor sale between separate legal entities; verify any existing transfer
paths first") and the owner's decision of 2026-11-11 (product plan §4, "Conditional rows decided":
build, switched on per supplier with two or more outlets, off by default; English first;
everything customisable). It builds on TD-08's supplier stock ([offers.md](offers.md) §3, §3.1:
offers per pickup address, the append-only movement log, row locks, idempotency keys, reasoned
adjustments) and sits beside, but apart from, TD-26's buyer-side site transfers
([site-inventory.md](site-inventory.md) S10).

## 1. Purpose and boundary

A tile supplier keeps stock at its Hosur Road warehouse and its Indiranagar shop. The shop runs low
on grey 600 × 600 tiles, so the warehouse sends 40 boxes on the morning van; 38 arrive whole, one
is cracked and one is missing. Until now Seller Hub could only take 40 off the warehouse by hand
("damaged or lost") and add 38 to the shop ("received"), two unrelated adjustments with nothing to
show they were one movement, nothing to say what was on the road, and a window in which the
supplier could forget one half and count the boxes at both places or at neither.

TD-21 records a **branch transfer**: units of one product leaving one of a supplier's pickup
addresses for another of its own, the time they are **in transit** (on neither address's stock),
what **arrived** (into the destination's stock), what arrived **damaged** and what was **short**
(never arrived) with why, a **cancellation** while on the way, and a single **reversal** of a
received transfer booked in error. Each change of on hand is one of the offers' own stock
movements, naming the transfer.

It does **not**: move money, price goods or issue any document (no invoice, delivery challan or
e-way bill: the supplier's own reference is recorded, §7 item 3); move stock between two
businesses (a sale, §2 B1); touch a buyer's site stock (TD-26); count stock (TD-08's counts and
adjustments stay as they are); or carry goods (the supplier's own van; Logistics is for orders).

**What was already there** (verified 2026-11-17 on `main` `0da6aae6`): sellers' pickup
addresses (`commerce_locations`) with their state; one offer per seller, variant and address
(`commerce_price_items`, offers.md O1) with tracked on hand and checkout holds; the append-only
movement log with reasoned `received` / `damaged` / `counted` adjustments (TD-08a/TD-08c); the
seller's row lock (`stock.lockOffer`) and Idempotency-Key results (ADR-0023); a dealer's upstream
purchases from distributors, which are marketplace orders between two organisations
([supply-chain.md](supply-chain.md) S9). There was **no** transfer path: no table, movement kind,
route or screen moved units between two addresses, and nothing recorded units on the road. The
only way was the two unrelated adjustments above.

| # | Invariant |
|---|---|
| T1 | Units in transit are on no offer's on hand: the source's goes down when they are sent and the destination's goes up only by what is received, so neither address counts them and no buyer can buy them |
| T2 | A transfer never takes units a checkout holds at the source (O2), and its reversal never takes units held at the destination |
| T3 | Every unit sent is accounted for once: received + damaged + short = sent; damaged or short units need a reason |
| T4 | Each offer's movements still sum to its counts (O3): every change is a `transfer_*` movement naming the transfer |
| T5 | A transfer is between two addresses of the **same** seller organisation; another's offer, address or transfer is absent (404) |
| T6 | Each step happens once: an Idempotency-Key replays the first answer; a transfer moved on answers `TRANSFER_DONE` |

## 2. Decisions

| # | Decision |
|---|---|
| B1 | **The same stock owner only.** A transfer names a source offer and a destination address of the same seller organisation (one legal entity on the platform: one PAN, one Network party). A movement of goods to **another** legal entity, such as a distributor supplying a dealer or one seller supplying another, is a **sale**: it goes through the marketplace (an upstream order, supply-chain.md S9; or any materials or marketplace order), with its price, tax invoice, commission and payout, never as a transfer. A transfer carries no price. Another organisation's offer or address is absent (404), never "not allowed", so nothing about it leaks. |
| B2 | **One state by default (GST).** Branches in two states are distinct persons under GST: moving stock between them is a taxable supply on a tax invoice, with an e-way bill above its threshold. This feature issues neither, so a transfer between addresses in different states is refused (409 `TRANSFER_INTER_STATE`) unless the supplier's `inter_state` setting is on (a supplier that raises those documents itself). Within a state the goods travel on the supplier's own delivery challan; its number goes in the transfer's `reference`. |
| B3 | **One product a transfer.** A transfer moves whole units of one product: the source offer (at one of the seller's addresses, not a city-wide price-list row) and the destination address; the destination's offer is the seller's offer of the same variant there, which must exist and track stock (409 `TRANSFER_DESTINATION_MISSING`: list it there first; `STOCK_UNTRACKED`). A destination address must be open (`LOCATION_CLOSED`); the source may be closed (emptying a branch is a transfer). Several products travelling together are several transfers with the same reference (§7 item 2). |
| B4 | **Sending (dispatched, in transit).** Under both offers' locks the source's available units (on hand less what checkouts hold) must cover the units (409 `OUT_OF_STOCK`), then on hand goes down by them (`transfer_out`) and the transfer is `in_transit`, holding them. The storefront, the buy box and checkout read only on hand less held, so units on the road are sellable nowhere. Dispatch is the send itself: there is no separate "packed" state (§7 item 2). |
| B5 | **Receiving, with discrepancies.** At the destination the supplier says how many arrived whole (`received`, into the destination's on hand, `transfer_in`) and how many arrived **damaged** (never into stock); the rest of what was sent is **short** (never arrived). Received plus damaged is at most what was sent (422 `RECEIPT_INVALID`); any damaged or short unit needs a reason (422 `REASON_REQUIRED`). Damaged and short units stay on the transfer as its discrepancy record. With `receiver_must_differ` on, the person who sent it cannot receive it (403 `TRANSFER_SAME_PERSON`). Receiving into an offer no longer tracked is refused until it is tracked again. |
| B6 | **Cancelling.** While in transit, with a reason: the units go back on the source's on hand (`transfer_cancelled`): they never left, or came back unopened. |
| B7 | **Reversal, once.** A received transfer may be reversed once, with a reason, within `reverse_days` of its receipt (0: never; 409 `TRANSFER_REVERSE_CLOSED` after): the units received leave the destination (only while its available covers them: 409 `STOCK_BELOW_RESERVED` when some were sold or are held) and **go back to the source** (`transfer_reversed` on each); units recorded damaged or missing **stay written off**, so a reversal never makes sellable stock of goods that were broken or lost (review, 2026-11-18). With the supplier's `reverse_restores_discrepancy` on, every unit sent goes back instead (a transfer booked in error when nothing left). Seller Hub's Reverse form says which. Goods that really travel back are a new transfer the other way. Both records stay; nothing is edited or deleted. |
| B8 | **Locks and retries.** Every step reads the transfer, locks **both offers in id order** (the lower id first, so two steps on the same pair never wait on each other), then the transfer row, and checks again under the locks before anything moves. Every step takes a required `Idempotency-Key` (422 `IDEMPOTENCY_KEY_REQUIRED`); the same key answers the first result and moves nothing again; a step on a transfer already moved on answers 409 `TRANSFER_DONE`. A trigger keeps a transfer's seller, product, addresses, offers, units and dispatch as written, lets its state move forwards only (`in_transit` to `received` or `cancelled`, `received` to `reversed`), keeps each step's columns as first recorded, and refuses deletes. Reasons are measured in characters (code points), as the table's `char_length` checks them. |
| B9 | **The switch.** `commerce.transfers.enabled`, per supplier (`party:<seller org id>`), **off by default**; Ops switch it on for a supplier with two or more addresses. Off: nothing new is sent (409 `TRANSFERS_OFF`); transfers already on the way may still be received or cancelled, and a received one reversed, so stock is never stranded on the road. |
| B10 | **The in-transit view.** Seller Hub lists the supplier's transfers, those on the way first, each with its units, from and to, when it left and, past `overdue_days`, an **overdue** flag to chase; received ones show their discrepancy. Its figures (on the way, units, overdue, received with a discrepancy) are counted by core-api over every transfer of the supplier, not only the 200 listed. |
| B11 | **Who.** Reading: `org:orders:read` (members see what is on the way). Each step: `org:offers:manage`, as every other change of the seller's stock (offers.md Q9; owners in Seller Hub). The platform has no staff scope per address, so any such person of the seller acts on any of its addresses (§7 item 4). Steps are limited per person and hour (`writes_per_hour`). |
| B12 | **Stock's own paths.** Every change goes through Stock's `move` and low-stock step: the movement row, the offer's stock clock (`stock_moved_at`, never a count's time), the search index's in-stock flag and the low-stock alert behave as for any sale or adjustment. A transfer never sets a count (offers.md O12). |

## 3. Data (`core_api`, migration `0190_branch_transfers`)

- `commerce_stock_movements`: kinds `transfer_out`, `transfer_in`, `transfer_cancelled`,
  `transfer_reversed` with the new source `transfer`; such a movement names its transfer in `ref`
  (checked: source `transfer` if and only if a `transfer_*` kind, and then `ref` is set).
- `commerce_stock_transfers` (`sxf_`): `seller_org_id`, `variant_id`, `from_location_id`,
  `to_location_id`, `from_offer_id`, `to_offer_id` (each a foreign key), `quantity`, `status`
  (`in_transit`, `received`, `cancelled`, `reversed`), `reference` (≤ 60), `note` (≤ 500),
  `dispatched_by`/`_at`, `received_quantity`, `damaged_quantity`, `short_quantity`,
  `receipt_reason`, `received_by`/`_at`, `cancel_reason`, `cancelled_by`/`_at`, `reverse_reason`,
  `reversed_by`/`_at`, `version`, timestamps. Checks: the addresses and offers differ; a receipt
  accounts for every unit (T3) and names a reason for any damaged or short; each end says who,
  when and why. Indexes by seller, state and dispatch, and by each offer. A trigger refuses
  deletes, changes to the fixed columns, a state moving backwards and a recorded step changing
  (B8).

No column holds a person's details: the actors are ids, the reference, note and reasons are the
business's words (as stock adjustments' reasons, offers.md §3.1).

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/:orgId/stock-transfers?status=&locationId=` | `org:orders:read` | The supplier's settings in force (`enabled`, `interState`, `overdueDays`, `reverseDays`, `receiverMustDiffer`, `reverseRestoresDiscrepancy`), its `totals` over every transfer (`onTheWay`, `units`, `overdue`, `discrepancies`) and its latest 200 transfers, those in transit first; each with `overdue` and `reversibleUntil` |
| `POST /v1/orgs/:orgId/stock-transfers` | `org:offers:manage`, Idempotency-Key | B1 to B4: `fromOfferId`, `toLocationId`, `quantity`, `reference?`, `note?` → 201. 409 `TRANSFERS_OFF`, `TRANSFER_INTER_STATE`, `TRANSFER_DESTINATION_MISSING`, `STOCK_UNTRACKED`, `LOCATION_CLOSED`, `OUT_OF_STOCK`; 422 `TRANSFER_INVALID` |
| `POST …/stock-transfers/:transferId/receipt` | `org:offers:manage`, Idempotency-Key | B5: `received`, `damaged`, `reason?`. 409 `TRANSFER_DONE`, `STOCK_UNTRACKED`; 403 `TRANSFER_SAME_PERSON`; 422 `RECEIPT_INVALID`, `REASON_REQUIRED` |
| `POST …/stock-transfers/:transferId/cancel` | `org:offers:manage`, Idempotency-Key | B6: `reason`. 409 `TRANSFER_DONE`, `STOCK_UNTRACKED`; 422 `REASON_REQUIRED` |
| `POST …/stock-transfers/:transferId/reversal` | `org:offers:manage`, Idempotency-Key | B7: `reason`. 409 `TRANSFER_DONE`, `TRANSFER_REVERSE_CLOSED`, `STOCK_BELOW_RESERVED`, `STOCK_UNTRACKED`; 422 `REASON_REQUIRED` |

Every step 422s `IDEMPOTENCY_KEY_REQUIRED` without a key; another seller's offer, address or
transfer is 404. The offers' movements (`GET …/offers/:offerId/movements`) show each `transfer_*`
movement with the transfer in `ref`.

Audited: `commerce.stock_transfer.sent`, `.received`, `.cancelled`, `.reversed`, with ids and
units, never the reasons or note. No events are published: nothing outside Commerce reacts to a
transfer yet (the seller API's webhooks could, §7 item 6).

## 5. Settings (Commerce's, in force once saved; each for the owner to confirm)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.transfers.enabled` | off | default, `party:<seller org>` | B9: the feature's switch per supplier |
| `commerce.transfers.inter_state` | off | default, `party:<seller org>` | B2 |
| `commerce.transfers.reverse_days` | 7 (0 to 90; 0 never) | default, `party:<seller org>` | B7 |
| `commerce.transfers.reverse_restores_discrepancy` | off | default, `party:<seller org>` | B7: a reversal puts damaged and missing units back too |
| `commerce.transfers.overdue_days` | 3 (1 to 60) | default, `party:<seller org>` | B10 |
| `commerce.transfers.receiver_must_differ` | off | default, `party:<seller org>` | B5 |
| `commerce.transfers.writes_per_hour` | 120 (5 to 10,000) | default | B11 |

## 6. Screens (Seller Hub, English)

**Branch transfers** (`/transfers`, in the index under Selling): the figures (on the way,
overdue, received with a discrepancy); with the switch off, a line saying so and how to ask for
it, and only the history. For owners, **Send stock**: the product at an address (tracked offers
only, with what is available), the address it goes to, units, a reference (challan or vehicle) and
a note. **On the way**: each transfer with its product, from and to, units, when it left and an
overdue badge; owners **Receive** (units received whole and damaged, the rest short, a reason when
any are damaged or short) or **Cancel** (with a reason). **History**: received (with received,
damaged and short and the reason), cancelled and reversed transfers; owners **Reverse** a
received one within its days, with a reason. Each form carries the Idempotency-Key it was
rendered with, so a double submit moves units once. An offer's movement history names the four
new kinds (Sent to another address, Received from another address, Transfer cancelled, Transfer
reversed) and the source "branch transfer".

## 7. Left, and for the owner

1. **Every default in §5**, and that a reversal gives back only the units received, damaged and
   missing ones staying written off unless a supplier's `reverse_restores_discrepancy` is on (B7).
   Owner to confirm.
2. **Several products in one transfer**, a "packed, not yet left" state, and asking another
   address for stock (a request the source approves) are not built: one product a transfer, sent
   when recorded. Owner to say whether branches need them.
3. **Documents:** no delivery challan or inter-state tax invoice and e-way bill is generated
   (B2); the supplier's own reference is kept. A challan from TF's document templates is left.
4. **Staff per address:** the platform's roles are per organisation, so a person who may change
   stock may send from and receive at every address of the seller (B11). Scoping a member to some
   addresses (a branch manager) needs Identity's roles to carry addresses: left.
5. **Counting while units are on the way:** a count at the destination recorded after the goods
   physically arrived but before their receipt would include them, and the receipt then adds them
   again. Seller Hub's receive form says to record the receipt before counting; refusing such a
   receipt automatically is left.
6. **Not built:** Ops' view of a supplier's transfers (Ops read movements per offer as before);
   the seller API's transfer endpoints and webhooks; an e2e test.

## 8. Tests

- `services/core-api/test/transfer-rules.test.ts` (pure): the state machine; the send checks
  (whole units, same seller, open destination, one state unless allowed, the destination's offer
  present and tracked, available units net of holds); a receipt's arithmetic and reasons (a
  property test: received + damaged + short = sent for every accepted receipt); a cancellation's
  and reversal's reason; the reversal window and the destination's available; the overdue flag;
  the lock order.
- `services/core-api/test/stock-transfers.test.ts` (Postgres): off by default and per supplier;
  sending takes on hand off the source only, the destination unchanged, units on the way sellable
  at neither (a checkout's reservation refused at both); a checkout's hold at the source never
  sent; a receipt with damage and a shortfall puts only the received units on the destination's
  hand and keeps the record; cancelling puts them back; a reversal once, never below the
  destination's holds, refused after its days; retries with the same key move once and a step on
  a transfer moved on answers `TRANSFER_DONE`; inter-state refused unless allowed; another
  seller's offer, address and transfer absent; a member reads but cannot act; the receiver must
  differ when set; concurrent sends from one offer never oversend; each offer's movements sum to
  its counts after every flow.
- `apps/seller/test/transfers.test.ts`: the forms read into core-api's bodies (units, reasons,
  keys); the page in transit, overdue and history, off, and for a member; the actions send each
  form's key and turn core-api's answers into the page's notice or error.
