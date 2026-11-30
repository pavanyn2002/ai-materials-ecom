# Trade community and events — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-23: built (R2-63) against the defaults in §6 |
| **Plan task** | R2-63 |
| **Inputs** | R2 plan §6 row R2-63; `content.md` (the CMS, C1, C4, C5; content API; revalidation on publish); `crm.md` (L6: the site's lead form, one lead per number, the latest campaign wins); `@platform/attribution` (a touch: source, medium, campaign); `trade-accounts.md` (`/account/trade`); `supplier-invites.md` (`/trade/join`) |
| **Deployable** | `apps/cms` (collection `events`, one Payload migration); `apps/web` (`/trade`, `/trade/events/:slug`, the RSVP form); no core-api change |

---

## 1. Purpose and boundary

Ops publish **events** (a showroom evening, a product launch, a training session) in the CMS. The website gains a **trade section** at `/trade`: what a trade account gives (business prices, GST invoices), the way to apply, and the events to come. An event's page takes an **RSVP**: name, phone, an optional email and business, and the visitor's consent to be contacted. An RSVP is a **CRM lead** through the site's lead form (L6): its attribution's latest touch is `source: event`, `medium: rsvp`, `campaign: event:<slug>`, so the event is the lead's campaign and Ops' lead inbox shows it.

It does **not**: keep a guest list or seats (the CRM lead is the RSVP; a capacity shown is editorial); send invitations or reminders (Comms' broadcasts stay a bought tool); take payments for events.

| # | Invariant |
|---|---|
| E1 | Only published events reach `web` (C1); an event past its end shows as past and takes no RSVP |
| E2 | An RSVP is a lead through `POST /v1/leads` with the visitor's consent; the same number again joins its lead (L6), and the event becomes its latest campaign |
| E3 | The campaign tag holds no personal data (C5): `event:<slug>` only |

## 2. Data model (Payload collection `events`, schema `cms`)

`title`, `slug` (unique), `kind` (`event` · `launch` · `training`), `startsAt`, `endsAt`, `venue` (text; empty for online), `city`, `online` (boolean), `summary` (≤ 300), `body` (rich text), `audience` (`trade` · `everyone`), `capacity` (optional number, shown only), `heroImage` (media), drafts and versions as the other page collections, revalidation of `/trade` and the event's page on publish (C4).

## 3. Web

- `/trade`: the trade account's offer and the way in (`/account/trade`), upcoming published events soonest first, and past ones collapsed.
- `/trade/events/:slug`: the event, structured data `Event`, and the RSVP form (closed once ended). Submitted, it answers "We have your RSVP" without saying whether the number was known (L6).

## 4. Tests

- Web: the RSVP body (attribution touch `event:<slug>`, consent), the upcoming/past split, the closed form after the end; the CMS collection's fields and access as the other collections' tests do.

## 5. Failure modes

| Case | Behaviour |
|---|---|
| The CMS is down | `/trade` shows the trade offer without events |
| core-api refuses or is down | The form says to try again; nothing is kept in `web` |

## 6. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | A guest list per event | **No**: Ops filter leads by campaign; seats are not counted |
| Q2 | Who sees events | **Everyone**; `audience` only labels trade-only events |
