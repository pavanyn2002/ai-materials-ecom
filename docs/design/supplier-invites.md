# Supplier-led onboarding — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-23: built (R2-53) against the defaults in §7 |
| **Plan task** | R2-53 |
| **Inputs** | R2 plan §6 row R2-53; `growth.md` (codes, G1's self-referral rules, the 7-day claim window); `trade-accounts.md` (a trade buyer's application through Network, T5; `/account/trade`); `network.md` (Ops' application queue); `identity.md` (OTP sign-in, I1: a verified phone is one user's); compliance note §5.7 (personal data) |
| **Deployable** | `services/core-api` modules `growth` (invites and attributions; migration `0109_supplier_invites`) and `network` (the queue's fast track); `apps/seller` (invites), `apps/web` (the invite link through sign-in to the trade application), `apps/ops` (the queue's mark) |

---

## Built

As drafted, except: **the code is claimed at sign-in**, not on the trade page (V3): the landing page's Continue keeps the code in an httpOnly cookie (7 days) and sends a signed-out visitor to sign-in, whose verification claims it once and clears the cookie whatever the answer, returning to `/account/trade?invited=<outcome>`; a signed-in visitor claims at once. The trade page says who invited them and, while the application is undecided, that it is fast-tracked. Seller Hub writes each phone invite's WhatsApp and SMS message from the API's one-time answer (the full number is not shown again). `trade` is a reserved slug.

## 1. Purpose and boundary

A seller already sells to contractors and designers off the platform. It **invites** them: one **link** of its own to share anywhere, or a **phone list** (up to 50 numbers at a time), each number getting its own link the seller sends from its own phone (a WhatsApp or SMS message the Seller Hub writes for it). An invitee who opens a link, **signs in with their own OTP** and applies for a trade account is **attributed** to the seller; their application is **fast-tracked** in Ops' queue (first, marked "invited by"). The seller sees its invitees' standing and **its own orders from them**.

It does **not**: create any account (Identity's OTP sign-in does, as always); message anyone from {Brand} (the seller sends its own message, so no consent for marketing is needed or taken); reward the seller (a trade referral is Growth's, R2-02); show a seller anything of an invitee beyond their business's name and standing and the seller's own orders.

| # | Invariant |
|---|---|
| V1 | An invite never makes an account: the attribution is made only for a signed-in user (OTP) who uses the code |
| V2 | One seller per invitee (the first code used wins; unique per user); never the seller's own member; within 7 days of the invitee's account being made, or before it (G1's window) |
| V3 | Attribution survives sign-up: the code travels in the link to the storefront, waits in a short-lived cookie through sign-in, and is claimed on the trade page |
| V4 | A seller sees only its own invites and invitees; an invitee is shown by business name and standing only once they applied; phone numbers are kept as the last four digits and a keyed hash |
| V5 | Fast track orders Ops' queue and marks the application; it never changes the checks (T5) or the decision |

## 2. Data model

**`growth_supplier_invites`** (`sin_…`): `seller_org_id`, `kind` (`link` · `phone`), `code` (8 characters as Growth's, unique), `phone_hash` (HMAC, phone invites only; unique per seller), `phone_last4`, `label` (≤ 60, the seller's note: a name), `created_by`, `created_at`. One `link` invite per seller, made on first view.

**`growth_supplier_attributions`** (`sat_…`): `user_id` (unique, V2), `seller_org_id`, `invite_id`, `trade_org_id` (set when they apply for a trade account), `created_at`.

## 3. API

| Route | Auth | |
|---|---|---|
| `GET /v1/orgs/:orgId/supplier-invites` | `org:orders:read` (seller) | The link, the phone invites (last four, label, whether used), the invitees (business name and Network standing once applied, joined date) with the seller's own orders from each (count and goods value, released or not) |
| `POST /v1/orgs/:orgId/supplier-invites/phones` | `org:orders:manage` | `{ phones: [{ phone, label? }] }` (≤ 50, Indian mobiles); a number already invited answers its invite; answers each invite's link |
| `POST /v1/me/supplier-invite` | signed-in user | `{ code }`: V1, V2; the same code again answers the same attribution; another seller's after the first, `ALREADY_INVITED` |
| `GET /admin/network/parties` | as before | Each party gains `invitedBy` (the seller's name) and invited applications come first among those submitted |

Network's application save (`/v1/orgs/:orgId/network/application`, a `trade_buyer`) records the trade organisation on the user's attribution.

## 4. Calls to other modules

- **Identity** (`/internal/subjects/facts`): when the user was made, for V2's window (as Growth's claims).
- **Network**: names and standings of trade organisations (the seller's view); the queue reads `invitedBy` through a port.
- **Commerce**: the seller's own orders from an invitee's trade organisation (checkouts bought for it).

## 5. Tests

- Integration (`supplier-invites.test.ts`): a seller's link and phone invites (deduped by number, masked); a signed-in user claims a code once (again: the same; another seller's: refused; the seller's own member: refused; an account older than 7 days: refused); applying for a trade account records the organisation; Ops' queue puts the invited application first with `invitedBy`; the seller sees its invitee and its own orders from them, and another seller sees nothing.
- Web: the cookie through sign-in and the claim on the trade page; Seller Hub: the invites page.

## 6. Failure modes

| Case | Behaviour |
|---|---|
| The invitee opens the link signed out | The code waits in a cookie (7 days) through sign-in; claimed on the trade page |
| A code from two sellers | The first wins (V2); the second is refused with a message, nothing else changes |
| A phone number invited twice by one seller | The same invite answers |

## 7. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Does {Brand} send the invitation message | **No**: the seller sends its own (WhatsApp or SMS from its phone), so {Brand} needs no consent to message the number |
| Q2 | Does the seller get a reward | **No**; a trade referral (R2-02) is the reward path |
| Q3 | How long an unused invite lasts | **For good**; Ops can end a seller's invites with its account |
