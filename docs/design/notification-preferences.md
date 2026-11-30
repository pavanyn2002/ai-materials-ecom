# Notification preferences and quiet hours — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-22: built against the defaults in §9 |
| **Plan task** | R2-67 |
| **Inputs** | R2 plan §6 row R2-67; `communications.md` §6 (the preference table, quiet hours deferred to R2) and I2; `growth.md` §5 (`growth.referral.rewarded.v1`'s message deferred here); `compliance.md` K5 (marketing consent is Identity's); `configuration.md` §S3 (named defaults become settings) |
| **Deployable** | `services/comms` (rules, the consent copy, quiet hours in the notifier and dispatcher, the referral route; migrations `0007_notification_preferences`, `0008_marketing_consent_fixes`); `packages/contracts` (the referral link); `apps/web` (`/account/notifications`), `apps/pro` and `apps/seller` (`/notifications`) |

---

## 1. Purpose and boundary

Every person — customer, trade buyer, vendor or seller — chooses which kinds of message reach them on which channel, and lifecycle and marketing messages wait for the morning instead of arriving at night. Comms keeps the choices (they are per person, so an organisation's message follows each owner's own). Identity stays the authority for marketing consent: Comms keeps a copy fed by `identity.consent.recorded.v1` and never turns marketing on without it.

It does **not** run campaigns, keep per-organisation choices, or let anyone silence security or money messages.

| # | Invariant |
|---|---|
| N1 | `security` (sign-in codes, new device) cannot be switched off on any channel; direct sends (OTP) never read preferences |
| N2 | `transactional` (orders, payments, payouts, projects) keeps at least one channel on; a message whose template's channels the person has all switched off goes on the template's channels anyway (§5) |
| N3 | `marketing` is on for a channel only while Identity's marketing consent is given: switching it on without consent is `CONSENT_MISSING` (409), a withdrawal switches every channel off, and neither the notifier nor the dispatcher sends marketing without the consent copy. Consent comes **only** from Identity's `identity.consent.recorded.v1`; the newest event by `occurredAt` wins (a withdrawal wins a tie), so a late or redelivered older event changes nothing |
| N4 | A `lifecycle` or `marketing` delivery due between the quiet hours' start and end (21:00–08:00 Asia/Kolkata by default) is held until the end, without counting an attempt; `security` and `transactional` ignore quiet hours |
| N5 | A change to the matrix is all or nothing: the whole new matrix is checked against N1–N3 before any row is written |

## 2. Data model

**`preferences`** (exists): (`user_id`, `category`, `channel`) → `enabled`; a missing row is the default (security, transactional and lifecycle on; marketing off).

**`marketing_consents`** (new): `user_id` PK, `granted`, `consent_at` (the event's `occurredAt`), `updated_at`; upserted by the consent event in the consumer's transaction only when the event is newer than `consent_at`, and only then are the four marketing preference rows rewritten. Preference rows are never read as consent: `0007` backfilled consent from them, and `0008` resets every copy to withdrawn (`consent_at` `-infinity`, marketing off on every channel) until Identity's next event — acceptable with no production users.

No delivery columns change: a held delivery stays `queued` with `next_attempt_at` at the quiet hours' end (communications.md §6 kept the field for this).

## 3. Quiet hours

`src/quiet-hours.ts` exports `NOTIFICATION_DEFAULTS` (`quietStart` `21:00`, `quietEnd` `08:00`, `timeZone` `Asia/Kolkata`, the held categories) — the one place they live until `configuration.md` §S3 converts them to settings Comms reads through core-api's internal route. `quietUntil(now, category, settings)` is pure: the wall-clock minute in the zone, a window that may wrap midnight, and the release at the end's minute (start inclusive, end exclusive).

The notifier queues a held delivery at its release; the dispatcher checks again before every attempt (a retry or a backlog can land in the window) and moves it to the release, as it waits for an open breaker. A release is spread over the quarter hour after the end (`releaseAt`: 08:00–08:15, fixed per delivery id), and the dispatcher's sweep takes `security`, then `transactional`, then `lifecycle`, then `marketing`, each by `next_attempt_at`, so a night's backlog never delays a money message.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/me/preferences` | signed-in user | The matrix (category × channel), `marketingConsent`, and `quietHours` (start, end, zone) so the screens never hard-code them |
| `PUT /v1/me/preferences` | signed-in user | `{ preferences: [{category, channel, enabled}] }` (1–16); N5, then N1 `CATEGORY_LOCKED`, N2 `CHANNEL_REQUIRED`, N3 `CONSENT_MISSING`; 204 |

The PUT took one row before; nothing outside Comms' tests called it.

## 5. Rules (pure, `preferences.ts`)

- `applyChanges(matrix, changes, consent)`: the new matrix, or the first broken invariant.
- Channel choice at send (`notify.ts`): the template's channels, less those switched off for the category (all of them for marketing without consent), less unconfigured, unregistered or unreachable ones. Phone channels are alternatives: SMS, or WhatsApp when SMS is off (unchanged). **Fallback (N2):** if nothing is left for a transactional message, the person's choices are set aside and it goes on the template's channels, so a money message is never silent. Lifecycle or marketing with nothing left is recorded `suppressed` and still shows in the in-app list.
- Before every attempt at a person's `lifecycle` or `marketing` delivery (`dispatch.ts`) the consent copy and the preference row for its channel are read again; switched off since it was queued (above all while held for the morning), it ends `suppressed` with `OPTED_OUT`. Staff lists have no preferences and skip the check; transactional keeps N2's fallback.

## 6. The referral-reward message

`growth.referral.rewarded.v1` → template `growth.referral_rewarded` (`lifecycle`, so quiet hours apply): a customer referral tells both people, a trade referral both businesses' owners, a vendor referral the referring vendor's owners (only they are rewarded). The link is the referral page: `web /account/refer` (customer), `web /account/trade` (trade points), `pro /refer` (vendor). The local stack routes `growth.referral.rewarded.` from core-api to Comms' queue.

The template itself is seeded by core-api's Templates seeds (`email` + `sms`, variables `brand` and `link`); see Q3.

## 7. Screens

A form of checkboxes (kinds as rows, channels as columns) with one save; security shown as always on; marketing's boxes disabled with a way to give consent when it is not given (web links to Privacy; Pro and Seller Hub record it through Identity on the page, as web's Privacy does); the quiet hours sentence from the API. Pro and Seller Hub record a grant only when Identity does not already show one (Identity adds a row per grant), then say "Thanks — your choice will appear in a moment" and do not offer the button again on that page (`?notice=marketing_on`) while Comms' copy catches up.

## 8. Tests

- Pure: `quietUntil` at 20:59, 21:00, 23:59, 00:00, 07:59, 08:00, from a UTC instant, and a window that does not wrap; `applyChanges` for N1–N3 and N5.
- Integration (Comms harness): a lifecycle message at 22:00 IST is sent at 08:00, not before; an OTP at 22:00 is sent at once; a transactional message with every template channel switched off goes on the template's channels; a lifecycle one is skipped on an opted-out channel; marketing without consent sends nothing and cannot be switched on; a withdrawal is kept when an older grant arrives after it; a held marketing message is not sent at 08:00 after consent is withdrawn at 23:00, nor a held lifecycle one on a channel switched off in the night; a money message goes before the morning's held backlog; the referral reward reaches both customers.
- Pure: `releaseAt` stays within the quarter hour and is fixed per delivery.
- Apps: the form's parsing and labels.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Quiet hours per person? | **No**: one window for everyone, from `NOTIFICATION_DEFAULTS` (later a setting) |
| Q2 | Per-organisation preferences (a shop's phone, not the owner's)? | **No**: per person; organisations resolve to their owners |
| Q3 | Who seeds `growth.referral_rewarded` | core-api's Templates seeds; until it is published the event waits in the dead-letter queue (I1) |
