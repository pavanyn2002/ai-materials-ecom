# Consent on SMS and WhatsApp — design

| | |
|---|---|
| **Status** | v1.0, 2026-11-04 (TC-05) |
| **Plan task** | TC-05 (`PRODUCT_PLAN.md` §4 Phase FC) |
| **Inputs** | The TC-05 row; product plan §3.2 (every legal value a setting, "lawyer to confirm"); `notification-preferences.md` N1–N5 (the matrix, marketing behind Identity's consent); `messaging.md` M1–M5 (phone providers, the inbox); `whatsapp-onboarding.md` (the flows' STOP); `data-rights.md` §4.2 (Comms' part); `docs/compliance-checklist.md` §4, §12, §14 |
| **Deployable** | `services/comms` (consent records, preferences, the inbox, the dispatcher; migration 0013); `services/core-api` (the four `comms.consent.*` settings on the register) |

---

## 1. Purpose and boundary

Promotional SMS in India needs the recipient's recorded consent (TRAI's Telecom Commercial Communications Customer Preference Regulations 2018), and WhatsApp's business policy needs an opt-in before a business messages a number. Before TC-05 Comms kept a person's choice per category and channel (the preferences matrix) and Identity kept the general marketing consent, but nothing kept the proof of a choice on SMS or WhatsApp, and a number could not stop offers by replying. TC-05 adds:

- a proof record of every opt-in and opt-out on SMS and WhatsApp, per category (transactional, lifecycle and marketing kept apart, as the matrix already keeps them);
- marketing on SMS and WhatsApp only with a stored opt-in;
- a STOP from a number that stops offers to it on both phone channels.

It does **not** change email or push, the transactional fallback (N2), security messages, or Identity's consent record (which stays the record of the general marketing consent and its notice).

## 2. Rules

| # | Rule |
|---|---|
| MC1 | **The proof.** `consent_records` keeps one row per opt-in or opt-out on `sms` or `whatsapp` for a category: who (the person's id, or a number's keyed hash), the action, where it came from (`preferences`, `identity_consent`, `keyword`), the version of the words shown (`comms.consent.notice_version`, for a preferences choice) and ids as evidence (the request, Identity's consent event, or the message). Never changed (a trigger); the latest row decides |
| MC2 | **Where it is written.** The preferences page: each SMS or WhatsApp choice a save changes, with the request and the words' version, in the save's transaction (a save that changes nothing records nothing). Identity's marketing consent: an opt-in (or, withdrawn, an opt-out) on each phone channel it turns on (off), with its event as evidence, Identity keeping the notice read |
| MC3 | **Marketing on a phone channel.** It goes by SMS or WhatsApp only while the person's latest record there is an opt-in, besides the matrix and Identity's consent (N3). An opt-in from before TC-05 has no proof, so it waits for a new one. With `comms.consent.phone_own_opt_in` on, Identity's general consent turns marketing on for email and push only; SMS and WhatsApp each wait for the person's own opt-in on the preferences page. The preferences page shows such a channel off until it is proven, so switching it on records the opt-in |
| MC4 | **STOP across channels.** A message from a number, on SMS or WhatsApp, that is only one of `comms.consent.stop_words` (any case or width, a full stop at most) records an opt-out of marketing for that number on both SMS and WhatsApp, at the message's time; the dispatcher then sends that number no marketing on either, whoever it belongs to. Inside a WhatsApp flow a stop word also ends the flow, as STOP does. One of `comms.consent.start_words` lifts it when no flow takes it as an answer (offers still go only where the person opted in); without a flow open neither word opens the bot's menu. On WhatsApp the bot answers; the message still reaches the inbox |
| MC5 | **Data rights.** The person's own records are exported with their preferences and deleted with them on erasure (Identity keeps its consent record); a number's keyword records are the number's and stay, so an erasure never lets offers start again to a number that said STOP |

Transactional and lifecycle messages on SMS and WhatsApp need no opt-in record: the person gave the number for their orders, bookings and projects, and the matrix lets them switch either off (recorded, MC2). Whether WhatsApp's business policy asks more for utility messages is the lawyer's question (Q2).

## 3. Data model

Comms migration **0013**: `consent_records` (`ccr_…`): `user_id` or `phone_hash` (at least one), `channel` (`sms`, `whatsapp`), `category`, `action` (`opt_in`, `opt_out`), `source`, `notice_version`, `evidence` (jsonb, ids only), `occurred_at`; indexes by person and by number (each with channel, category and time). A trigger refuses any update. No row is seeded.

## 4. Settings

On core-api's register (Comms reads them every 30 seconds), commercial, immediate, two people:

| Key | Shipped | Who confirms |
|---|---|---|
| `comms.consent.notice_version` | `channels-2026-11` | lawyer (the words) |
| `comms.consent.phone_own_opt_in` | off | lawyer |
| `comms.consent.stop_words` | `STOP`, `UNSUBSCRIBE` | lawyer |
| `comms.consent.start_words` | `START` | lawyer |

## 5. Open questions (lawyer, owner)

| # | Question | Default until decided |
|---|---|---|
| Q1 | Does Identity's general marketing consent, as worded at sign-up, cover SMS and WhatsApp, or must each be chosen on its own? | It covers them; `phone_own_opt_in` switches to each its own |
| Q2 | Does WhatsApp's business policy (or TRAI for service messages) need a recorded opt-in for transactional and lifecycle messages? | No record needed; the matrix's choices are recorded |
| Q3 | The words shown next to each choice on the preferences page, and their version | The page's labels; version `channels-2026-11` |
| Q4 | Must a STOP also stop lifecycle messages (reminders, review requests)? | Marketing only |
| Q5 | Must the DLT consent template (TRAI) be registered for SMS offers, and the consent be shared with the operator's consent register? | Not built: the SMS provider's onboarding (TF-21) |
