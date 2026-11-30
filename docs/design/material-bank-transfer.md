# Paying a material order by bank transfer

PRODUCT_PLAN.md, task TD-13 (2026-11-17). Builds on [bank-transfers.md](bank-transfers.md) (R2-22:
a virtual account per payment, credits matched by the account they reach, B1 to B4),
[trade-credit.md](trade-credit.md) TC4 (a checkout's bank-transfer intent with a hold per seller
order, funded from one credit), [marketplace-orders.md](marketplace-orders.md) §6 and §11 (the
split intent; TD-07's checkout recovery, stock holds and their grace) and
[payment-visibility.md](payment-visibility.md) (TD-12: the buyer's view and the check against
Payments). Acceptance criteria: [procurement-roadmap.md](procurement-roadmap.md), TD-13.

## 1. Purpose and boundary

A contractor buying ₹1.8 lakh of cement and steel for a site pays from the business's current
account by NEFT or RTGS, often after an accounts person approves it, not by card on the spot. Before
TD-13 a material checkout could be paid only on the aggregator's checkout page (or by a lender's
transfer, TC4): a buyer's own bank transfer was refused (`bank-transfers.md` §1, "it does not add a
payment method for orders").

TD-13 lets the buyer choose **bank transfer** at checkout. Payments opens a virtual account for the
checkout's one intent; the buyer is shown the account's details, the amount, and when it closes,
read from Payments for that checkout alone; one credit at the aggregator funds every seller part's
hold, and the order then goes on exactly as a card-paid one.

**Already there, reused (not rebuilt):** Payments' virtual accounts per intent with their account
number, IFSC, UPI ID and QR (`createVirtualAccount`, the mock and the Razorpay Smart Collect
adapter), the `virtual_account.credited` webhook stored, de-duplicated and parked like any provider
event, `bank_transfer_credits` (unique by the aggregator's payment), F1 per credit, the exact-amount
rules (B2: one credit of at least the amount funds the hold, the excess returned; a short credit
returned at once; B3: a credit to an intent paid, expired or given up returned in full with a
`DUPLICATE_PAYMENT` or `LATE_PAYMENT` break), refunds to the account that sent it (B4), the account
closed by the sweep once paid or expired, no expiry while a credit waits to be processed; the split
intent funding a hold per share from one credit, with {Brand}'s promotion contributions (TC4, built
for a lender); TD-07's stock holds with their grace, the lapse, the buyer's cancel
(`POST /v1/checkouts/:id/cancel`, Payments first), the late-success re-take or short refund, and
the sweep that asks Payments about a silent checkout; TD-12's buyer view, check and Ops' exception;
the web's transfer panel (account, IFSC, copy buttons, UPI QR, rules).

It does **not**: accept part payments that add up (TD-16: a short transfer is returned, B2);
change the aggregator's or Finance's reconciliation; let Ops apply or move a credit by hand (a
credit is applied only by Payments from the aggregator's signed webhook; a returned one is
Finance's break); pay into {Brand}'s own bank account or a bank escrow; activate the live adapter
(§8).

| # | Invariant |
|---|---|
| T-I1 | Only the aggregator's credit, matched by the account it reached, settles a checkout. Nothing the buyer types or uploads (a UTR, a remark, a screenshot) is read |
| T-I2 | The buyer is shown transfer details only for their own checkout, only while it waits for payment and before it closes, and only when Payments' record of that checkout's intent passes every check in T5; never from a URL, a cache or the browser |
| T-I3 | One credit has one financial effect: recorded once by the aggregator's payment reference; it funds every part's hold, or none, and anything not applied goes back to the account it came from |
| T-I4 | No money is lost: a credit that funds nothing (short, late, after a cancel, a second one) is returned in full automatically; a return that fails becomes Ops' exception (T12) |
| T-I5 | Counted stock is never oversold by a slow transfer: it is held for the whole window (T4) or taken again under the offer's lock when the credit arrives (TD-07 R2, R3) |

## 2. Decisions

| # | Decision |
|---|---|
| T1 | **One account per checkout, the split intent reused.** A checkout paid by transfer opens the checkout's one intent at Payments with `method: 'bank_transfer'` and its shares (a hold per seller order and per installation, with {Brand}'s promotion contributions), as TC4's lender-paid checkout does. Payments now accepts shares on a **customer's** transfer when its purpose is `order` (a marketplace checkout). The credit that reaches the amount funds every share's hold at its own amount in one transaction (B2 per intent, not per part), so each hold still rests on one payment its payouts and refunds draw on. |
| T2 | **Who may choose it.** The switch `commerce.checkout.bank_transfer.enabled` (off as shipped, per buying business with `party:<org id>`) and at least `min_paise` to pay (₹10,000, per buying business). Not with a no-cost EMI plan (`BANK_TRANSFER_EMI`) and not beside trade credit (one way to pay). A person or a business may use it. Refusals come before anything is priced or held: `BANK_TRANSFER_UNAVAILABLE` (422, switched off), `BANK_TRANSFER_BELOW_MIN` (422, with the minimum). The cart asks `GET /v1/cart/bank-transfer` whether to offer it. |
| T3 | **The window and the price.** The account closes `window_hours` after checkout (24 as shipped, 1 to 72, per buying business; NEFT, RTGS and IMPS run all day, every day, so a day covers an accounts person's approval). The checkout's prices, freight, promotions and installations are fixed when it is placed and **not repriced** while the account is open: a seller changing a price, a promotion ending or freight moving meanwhile does not change what the buyer sends or what the seller is paid. When the window closes unpaid the checkout lapses (its orders cancelled, stock and promotions released, as TD-07); buying again is a new checkout priced afresh. A seller's exposure to an old price is therefore at most the window. The checkout's promotions stay reserved for all of it: Pricing's sweep lets a reservation go only 73 hours after its checkout began (the longest window and an hour; 25 hours before TD-13's review, which would have given a 26 to 72 hour window's budget and uses to others while the buyer still paid the promoted price). |
| T4 | **The stock while the money travels** (`hold_stock`, on as shipped, per buying business). On: every line's stock is held for the window plus `commerce.checkout.stock_hold_grace_minutes`, so a transfer made in time always finds its goods (a transfer reservation may hold up to 72 hours and 120 minutes; others keep `commerce.stock.hold_max_minutes`). Off: stock is held only for the card checkout's time to pay plus the grace, others may buy it meanwhile, and a credit that arrives later takes it again under the offer's lock or, if it has gone, that part is cancelled by the system and refunded (TD-07 R2, R3). |
| T5 | **Verified instructions.** `GET /v1/checkouts/:id/bank-transfer` (the checkout's customer; another's is 404) reads Payments' intent at request time and shows its account only when: the intent is the checkout's (`intent_id`), it is a bank transfer, its `checkout.kind` is `bank_transfer`, its account reference is the intent's provider reference, its amount equals what the checkout's parts cost less {Brand}'s promotions plus its installations, it is still `created`, and it closes when the checkout lapses. Any mismatch shows no details (`problem: 'unverified'`, audited `commerce.checkout.transfer_unverified` with ids only) and the buyer is told not to send money; except an intent Payments has just captured or expired before Commerce heard of it, which shows no details and no problem (the page says the account has closed and the money is being confirmed), since nothing failed a check; Payments down is 503 and shows nothing (never a stale copy). Payments refuses another customer's intent, so an id guessed or copied reveals nothing. |
| T6 | **The allocation.** The page lists each seller part with what its hold holds (what the buyer pays for it: goods, freight and their GST less {Brand}'s promotion) and the installations. The parts were committed with the holds Payments opened for them, and Payments replays the intent only for the same shares (the request hash), so the account funds exactly those holds. |
| T7 | **Settlement evidence.** The aggregator's signed `virtual_account.credited` webhook, recorded once by its payment reference (T-I1, T-I3); Payments then emits each hold's `hold.held` and Commerce pays the orders as for a capture (TD-07's handler: stock sold, taken again or short). No UTR is asked, typed or uploaded. |
| T8 | **The exact-amount policy, said to the buyer before they send** (unchanged from B2, B3): send exactly the amount in one transfer from any bank account or UPI app before the account closes; more is returned to the sending account, the rest kept; less is returned at once and the account stays open for the whole amount; a second transfer after payment, or any transfer after the account closed or the order was cancelled, is returned in full. Returns take the aggregator's usual working days. |
| T9 | **Cancelling while a transfer is on its way.** TD-07's cancel: Payments closes the intent first; a credit already at Payments and waiting answers 409 `PAYMENT_PROCESSING` and nothing is released; a paid one 409 `INTENT_PAID`; after the cancel any credit is late and returned in full. The page warns before cancelling that a transfer already sent comes back, not goes to the order. |
| T10 | **A provider outage.** The aggregator cannot open the account: 503, nothing is held (stock and promotions released at once) and the buyer may pay by card. Payments down while the page is read: 503, no details. Webhooks late: Payments keeps the intent open under a credit waiting to be processed, and TD-07's sweep asks Payments about a checkout still silent after its window. |
| T11 | **A wrong or unknown reference.** Credits are matched by the account only. A credit to an account Payments does not know is parked and retried, funds nothing and alarms after its retries; Finance's reconciliation against the aggregator's settlement shows it as `MISSING_IN_LEDGER`. A credit to another checkout's account funds that checkout only. The buyer's remark is never read. |
| T12 | **Credits, the buyer's view and the check.** Payments lists an intent's credits (`GET /v1/payment-intents/:id/credits`: amount, applied, outcome `funded`, `excess`, `short`, `late` or `duplicate`, and the return's state), for its customer or a service. The transfer page and Ops' "Money" show them. TD-12's buyer view gains how the order is paid (`checkout`, `trade_credit`, `bank_transfer`) and, while waiting, when the account closes; a payment Payments returned is named by why (a short, excess, late or second payment). The check gains `payment_return_failed` (a returned payment's refund failed at the aggregator, so the money sits with {Brand}), and the sweep also checks a bank-transfer checkout's cancelled orders within `check_days`, since a late credit's return is filed under the first part's hold. |
| T13 | **The live adapter.** Unchanged and inactive: the Razorpay Smart Collect adapter is chosen only by the owner's provider configuration; the commerce switch ships off. Activation waits for the provider contract and the owner's release gates. |

## 3. Data

- **core-api, migration `0188_checkout_bank_transfer`**: `commerce_checkouts.pay_with` may be
  `bank_transfer` (`commerce_checkouts_pay_with_ck`: never with a no-cost EMI plan; trade credit
  still needs the business). No new table: the checkout keeps `intent_id` and `expires_at`, the
  account lives at Payments.
- **Payments**: no migration. Credits stay in `bank_transfer_credits`; a credit's return is its
  `excess_payment` refund (key `excess:<payment ref>`, reason `bank_transfer_short`,
  `bank_transfer_excess`, `late_payment` or `duplicate_payment`).
- No personal data is added: the account details are the aggregator's virtual account, shown and
  never stored by core-api or the web.

## 4. API

| Route | Auth | |
|---|---|---|
| `POST /v1/checkouts` | the customer | `payWith: 'bank_transfer'` (T2). The answer's `payment` is the account, as for TC4 |
| `GET /v1/cart/bank-transfer` | the customer | `status` `off` or `ready`, `minPaise`, `windowHours`, `holdsStock` (for the cart's business, else the default) |
| `GET /v1/checkouts/:id/bank-transfer` | the checkout's customer | T5, T6, T12: `status` (`waiting`, `paid`, `lapsed`), `payPaise`, `closesAt`, `account` (or null with `problem`), `parts`, `credits`, `holdsStock` |
| `GET /admin/seller-orders/:id/payments` | `commerce:read` | gains `transfer`: the checkout's credits when it is paid by transfer |
| Payments `GET /v1/payment-intents/:id/credits` | the intent's customer, or `payments:intent:read` | T12 |

Audited: `commerce.checkout.placed` with `payWith: 'bank_transfer'`, and
`commerce.checkout.transfer_unverified` (ids and the failed check's name only).

## 5. Settings (Commerce's, in force once saved; each for the owner to confirm)

| Key | Default | Scope | |
|---|---|---|---|
| `commerce.checkout.bank_transfer.enabled` | off | default, `party:<buyer org>` | T2; the feature's switch, on once its gate passes |
| `commerce.checkout.bank_transfer.min_paise` | ₹10,000 | default, `party:<buyer org>` | T2 |
| `commerce.checkout.bank_transfer.window_hours` | 24 | default, `party:<buyer org>` | T3 (1 to 72) |
| `commerce.checkout.bank_transfer.hold_stock` | on | default, `party:<buyer org>` | T4 |

TD-07's `commerce.checkout.stock_hold_grace_minutes` and TD-12's waits apply unchanged.

## 6. Screens

- **Web checkout** (en, hi, kn; Hindi and Kannada machine drafts for review): "Pay by bank transfer
  (NEFT, RTGS, IMPS or UPI)" among the ways to pay when offered and the order is at least the
  minimum, saying how long the account stays open and that the price (and stock, when held) is kept
  until then. Placing it goes to the transfer page.
- **Web transfer page** (`/account/orders/:id/transfer`): the transfer panel reused
  (what to send, until when, the account with copy buttons, the UPI QR, the rules), then the parts
  it pays (each seller and what it holds), the transfers received with what became of each, why
  the price and stock are kept until the account closes, and the warning before cancelling. Without
  verified details it says not to send money and to pay by card or ask support. The order page links
  to it while the order waits for a transfer.
- **Web order payment** (TD-12's panel): "Waiting for your bank transfer until …"; a returned
  payment named by why.
- **Ops** "Money" on a marketplace order: the transfers received for its checkout, each with its
  outcome and its return's state; `payment_return_failed` worded among the check's findings.
- **Seller Hub**: nothing new; a seller sees an order once it is paid, as for a card.

## 7. Tests

- Payments `test/checkout-transfers.test.ts`: a customer's two-seller checkout opens one account
  with a hold per share and replays by key; the window is the transfer's; an exact credit funds
  both holds with their held events; an excess credit funds both and returns the rest; a short one
  is returned and the account stays open, then a whole one funds; a second credit after payment is
  returned with `DUPLICATE_PAYMENT`; a credit after a cancel is returned with `LATE_PAYMENT`; the
  same webhook twice is recorded once; a credit to an unknown account is parked and funds nothing;
  a credit to another checkout's account funds only it; the aggregator down opens nothing; the
  credits route for the customer, a service, and another customer (404). The ledger balances
  after each.
- core-api `test/checkout-bank-transfer-rules.test.ts` (pure): eligibility, the window and the
  stock hold for each setting, the verification of Payments' intent (each check failing alone), a
  credit's outcome words and the allocation.
- core-api `test/checkout-bank-transfer.test.ts` (integration with the harness's Payments fake):
  switched off and below the minimum refuse with nothing held; the EMI refusal; a two-seller
  checkout paid by transfer, its account verified and its parts; another customer's 404; the
  stock held for the window (a second buyer refused), or for the card window when `hold_stock` is
  off; one credit pays both orders, the duplicate held event changes nothing; the window lapsing
  cancels and releases; cancelling during the transfer (refused while a credit is processing);
  Payments down at checkout holds nothing and at the page shows nothing; an unverifiable intent
  shows no account; the buyer's payment view's method and close time; the check's
  `payment_return_failed` opening Ops' exception on a cancelled order.
- Web `test/checkout-transfer.test.ts`, Ops `test/order-payments.test.ts`: the view built from the
  route, each outcome's and problem's words in each language, the choice offered only when ready
  and the amount reaches the minimum.

## 8. Left, and for the owner

- **For the owner:** every default in §5; whether to offer it to individuals or only to businesses
  (default both, a per-business switch); the window (24 hours) and holding stock for all of it
  (default yes) against sellers' stock being locked by orders that may never be paid; the minimum
  (₹10,000).
- **Never with a shared trip (batch 13 review).** A checkout asking a bank transfer and shared
  transport's trip together is refused (`SHARED_TRIP_UNAVAILABLE`): the trip's day is fixed at
  checkout and the money may arrive days later (shared-transport.md §7 item 10, for the owner).
- **Live activation** waits for the provider contract (Smart Collect or its equivalent) and the
  owner's release gates; until then the mock provider serves sandbox accounts.
- **Part payments** (a contractor sending the amount in two transfers) are returned, not added up
  (B2); TD-16 decides whether to accept them.
- **Not built:** the bank's own reference (UTR) of a credit is not kept by Payments, so the buyer
  sees the aggregator's payment reference only; ~~messages to the buyer when a transfer arrives or
  is returned~~ (FG-10: arrival is the checkout's existing "order placed" message; a return is
  `payments.payment.returned.v1`, with "send the whole amount" when short, [handoff-notifications.md](handoff-notifications.md) H8); a
  reminder before the account closes (needs a stored mark; left); Ops cannot apply or redirect a credit (Finance's
  breaks and refunds); an e2e test.
- **From the review (2026-11-18), left as they are:** the unverified audit is written on each
  read of the page while a check fails (the page reloads every half minute for half an hour, so
  one anomaly may write up to sixty rows); `POST /v1/checkouts` and `POST /v1/checkouts/:id/pay`
  answer a transfer checkout's `payment` with Payments' account as it is, without T5's checks
  (the checkout's own customer only, read from Payments at that moment; the web shows none of it
  and reads the verified route); Ops' "Money" on a transfer checkout now reads Payments even
  before it is paid, so it answers 503 while Payments is down; `hold_stock` is set per buying
  business, not per seller, though it is the seller's stock that waits (for the owner: whether a
  seller may refuse the long hold); `window_hours: 1` leaves Payments' shortest transfer window
  (an hour, with a minute's leeway) no room for a checkout that takes over a minute to prepare,
  which is then refused (`EXPIRY_INVALID`) with nothing held; migration 0188 swaps the CHECK
  constraint in one step, validated under the table's lock, as 0121 did.
- **For a CA:** a transfer returned in part (excess) is a refund of a payment never applied to a
  supply, so no credit note; the goods invoice is issued on payment as for a card.
