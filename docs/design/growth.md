# Growth: referrals and points — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-18 (built in R2-02) |
| **Plan task** | R2-02 |
| **Inputs** | PRD §5.4 (referral and loyalty: trade points redeemable against orders), §9 (referral programme), §11 levers 9 (vendor referral rewards) and the customer referral, §19 (points that convert to value are in scope); R2 plan U5, §5.2; compliance note §5.5 (points are discounts, never stored value); `promotions.md` (owned coupons, {Brand}'s contribution) |
| **Deployable** | `services/core-api` module `growth`; screens in `apps/web` (refer a friend, points), `apps/pro` (refer a vendor) and `apps/ops` (programme settings, referrals) |

---

**R3-09** adds {Brand} Certified to this module (courses as the CMS publishes them, attempts, practical checks and badges): see `certification.md`.

## 1. Purpose and boundary

Two things that bring people back: **referrals** (a customer, trade account or vendor shares a code; when the person they referred completes a first real transaction, both get a reward) and **trade points** (verified trade accounts earn points on delivered orders and spend them as a discount on a later order).

Every reward is a **discount entitlement** (U5): a single-use coupon owned by one account, made through Promotions (R2-03), so {Brand} funds it through the contribution leg and nothing is stored value. Points are a count that can only become such a coupon: never cash, never transferable, never loadable, and they expire.

It does **not**:
- pay money to anyone: no cash rewards, no wallet (D12);
- decide fraud on its own beyond its rules (Ops review flagged referrals);
- run marketing campaigns or messages (Comms sends the notices; broadcasts stay a bought tool).

| # | Invariant |
|---|---|
| G1 | A referral counts once per referred person or organisation (unique), never for oneself (same user; an organisation one belongs to; the referring organisation itself; an organisation sharing a member with the referring one or with the code's sharer; a verified phone belongs to one user, Identity I1), the organisation's kind as Identity holds it and never for an account made more than 7 days before the code was used (Identity's `/internal/subjects/facts`) |
| G2 | A reward is issued only when the referred party's first qualifying transaction is final: a marketplace seller order released to its seller (past its return window) with goods paid for of at least the programme's qualifying amount, or a vendor's first milestone or quick job released |
| G3 | Points balance = earned − redeemed − expired − reversed, never negative; every movement is a ledger row with its reason and reference |
| G4 | Points become a discount only through an owned coupon of at most the balance, worth the points and needing goods of five times that (so at most 20% of the goods; Promotions refuses a smaller cart), running 30 days; an unused one gives its points back, and a used one what its use did not take or a refund returned |
| G5 | Points are earned at the release on the goods paid for and kept (less refunds and {Brand}'s promotions), so a return or claim, which come before the release, is never earned on |
| G6 | Programme settings (reward amounts, earn rate, expiry) are versioned and audited; a referral is rewarded at the version it was claimed under (`settings_version`), earnings at the version current when earned |
| G7 | Growth never blocks another module: its steps inside a release run in a savepoint, and a failure is logged and undone while the release goes on |

## 2. Data model (`core_api` schema)

**`growth_referral_codes`** (`rfc_…`): `owner_kind` (`customer`, `trade`, `vendor`), `owner_user_id` (the person; for an organisation's code, the member who first opened it, who gets a vendor referral's coupon), `owner_org_id` (null for a customer's), `code` (8 characters from A–Z and 2–9 without look-alikes, unique), `created_at`. One per person and one per organisation, made on first view.

**`growth_referrals`** (`rfl_…`): `code_id`, `kind` (the code's), `referrer_user_id`, `referrer_org_id`, `referred_user_id`, `referred_org_id` (unique: a person once as a customer, an organisation once), `status` (§3), `qualified_by` (the order, milestone or quick job), `referrer_coupon_id`, `referred_coupon_id`, `flag`, `void_reason`, `version`, timestamps.

**`growth_point_accounts`**: a trade account's `balance`, changed only with a movement under its row lock, never below zero (CHECK).

**`growth_points`** (`gpt_…`, append-only): `org_id`, `delta`, `reason` (`earned`, `referral`, `restored` positive; `redeemed`, `expired`, `reversed` negative), `ref` (order, referral and role, coupon, the sweep's time), `expires_at` (earned and referral lots only), `created_at`. Unique (`org_id`, `reason`, `ref`), so an event or sweep applied twice adds nothing. Expiry takes the oldest lots first: what is due less what redemptions, expiries and reversals used (restored points give their use back). Lots expire in the order earned; were Ops to shorten the period, a newer lot could fall due first and points used earlier count against it, in the account's favour.

**`growth_settings`**: one row per version (version 0 is Q1's defaults, never saved): customer reward and its minimum order, vendor reward and its minimum order, trade referral points, points per ₹100, a point's value, expiry months, the fewest points a redemption takes, `created_by`, `created_at`.

## 3. State machines

Referral: `attributed` (the new account used the code) → `qualified` (G2) → `rewarded` (the rewards made, `growth.referral.rewarded.v1` published); `attributed` or `qualified` → `void` (Ops, with a reason). A referrer with 20 or more rewards in 30 days has the next one wait in `qualified` with the flag `MANY_REFERRALS` until Ops approve or void it. Invalid moves are `INVALID_TRANSITION`.

Rewards: a customer referral gives each of the two people a single-use coupon (the customer reward, needing its minimum order); a vendor referral gives the referring vendor's member who first opened the code a materials coupon; a trade referral gives each trade account the trade referral points. Coupons are owned coupons made by Promotions (`issueOwned`): only their owner can use them, Ops may only end them, and they are listed apart from Ops' promotions.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/me/referral` | signed-in user | Their code, the referrals' states (nothing about who was referred), and the terms now |
| `POST /v1/me/referral/claim` | signed-in user | Uses a customer's code within 7 days of joining (G1); the same claim again answers the same referral |
| `GET /v1/orgs/{orgId}/referral` | `org:read` in a trade account or vendor | The organisation's code, referrals and terms |
| `POST /v1/orgs/{orgId}/referral/claim` | `org:manage` | The organisation uses a code of its kind within 7 days of being made |
| `GET /v1/orgs/{orgId}/points` | `org:read` in a trade account | Balance, a point's value, the fewest to redeem, the next expiry, the movements |
| `POST /v1/orgs/{orgId}/points/redeem` | `org:manage` | `{ points }` → an owned coupon for the member redeeming (G4) the cart then applies |
| `GET /admin/growth/referrals`, `POST /admin/growth/referrals/{id}/void`, `…/approve` | `growth:read` / `growth:manage` | Ops review, with flags |
| `GET`/`PUT /admin/growth/settings` | `growth:read` / `growth:manage` | Programme settings (G6) |

## 5. Events

Called in process, in the release's own transaction (in a savepoint, G7): Commerce's `onReleased` for a seller order paid out (D14), with the goods the buyer paid for and kept, and Projects' `onReleased` for a milestone or quick job paid out. Published: `growth.referral.rewarded.v1` (ids only). People see their reward coupons in `GET /v1/me/coupons` (Pricing: their own coupons still to use) on the referral page and in the cart; Comms' message about a reward is deferred to R2-67 (notification preferences), which adds its template and route. The sweep (core-api's jobs) expires points (only accounts with points still due, a batch at a time) and gives back those of coupons that went unused or came back with a refund (redemptions still watched, oldest first, a page at a time; one restored in full is done).

## 6. Calls to other modules

Promotions (`issueOwned`, `ownedState`, `ownedBy`), Commerce and Projects (the release hooks above), Identity (`POST /internal/subjects/facts`: when a user or organisation was made, an organisation's kind and active members; core-api's service client holds `subjects:facts:read`).

## 7. Failure modes

| Case | Behaviour |
|---|---|
| A referred person returns the qualifying order | Qualification waits for the release (G2), so a returned order never rewards |
| The same event arrives twice | Unique (`reason`, `ref`) and the referral's state make it a no-op |
| A coupon from points expires unused | The points come back (`restored`), once |
| Ops change the reward | New referrals and earnings use it; old ones keep theirs (G6) |

## 8. Tests

Property: the points balance never goes negative and equals the sum of movements; reversals are proportional. Integration: a customer referral end to end (code, sign-up, first order released, two coupons, one used); refused self-referral and existing account; a vendor's referral rewarded at the first released job; points earned, redeemed in the cart, the coupon applied, a return reversing points. Playwright: a customer shares a code and sees the referral; a trade buyer redeems points at checkout.

## 9. Open questions

| # | Question | Default built against |
|---|---|---|
| Q1 | Reward amounts | Customer: ₹250 each (referrer and referred), minimum order ₹2,000; vendor referral: ₹1,000 materials coupon; trade points: 1 point per ₹100 of delivered goods, 1 point = ₹1, expiring after 12 months (owner sets) |
| Q2 | Can points pay for GST? | They are a discount on the order's goods with GST, as any promotion (P1), capped at 20% of goods |
