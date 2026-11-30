# WhatsApp, SMS and push — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-14: built. Slice A: registered templates, the mock provider, receipts and links. Slice B: the inbox. Slice C: web push |
| **Plan task** | R1-08 |
| **Inputs** | PRD §10 (messages that deep-link), §11 (WhatsApp as the lead channel); R1 plan T7, §5.8, §5.9; `docs/design/communications.md` §3, §5, §6; ADR-0008, ADR-0013; compliance note §5.7 (DPDP) |
| **Deployable** | `services/comms`, and a `link` registry in `@platform/contracts` |

---

## 1. Purpose and boundary

R0 built Comms with live email and logging stand-ins for SMS and WhatsApp. R1-08 makes the phone channels real in shape, so that switching on the procured provider (MSG91 or Gupshup, plan §3) is an adapter, not a redesign:

- **Registered templates.** WhatsApp template messages need Meta's approval through the provider, and Indian SMS needs each text registered on the telecom DLT platform. Comms keeps a registration per template, channel and version, submits it through the provider, follows its approval, and sends phone messages **only** with an approved registration.
- **Delivery receipts and inbound messages** arrive on a signed provider webhook.
- **A conversation inbox**: an inbound WhatsApp or SMS message lands in the thread for that phone number, and staff reply on WhatsApp inside the 24-hour customer-service window.
- **Web push** for the PWAs (`web`, `pro`), as a third channel beside email and phone.
- **Deep links**: every message can carry a `link` to the exact screen, built from one route registry.

It does **not**:
- choose or contract the provider (procurement, owner); until then the **mock provider** stands in, in local development and CI, and is refused in production;
- own leads: an inbound message is published as an event, and the CRM (R1-40) turns conversations into leads and links them to people;
- send marketing broadcasts (a bought tool, R2).

| # | Invariant |
|---|---|
| M1 | No SMS or WhatsApp template message goes out without an **approved** registration for that template's current version and channel, when the provider requires one (DLT, Meta). An unapproved channel is skipped for that notification, never sent unregistered |
| M2 | A registration's provider body is derived from the template mechanically: each `{{expression}}` becomes a numbered placeholder, in order; a template with logic (`#if`, `#each`) on a phone channel cannot be registered. At send time each placeholder is that expression rendered alone |
| M3 | Webhooks are acted on only after their signature checks out, and each provider message id is applied once (inbound messages are deduplicated) |
| M4 | A thread is keyed by the HMAC of the phone number; the number itself is stored encrypted (AES-256-GCM) only on the conversation, so staff can reply. Message text is kept in the inbox, never logged |
| M5 | Staff reply free-form on WhatsApp only within 24 hours of the customer's last message (Meta's customer-service window); SMS replies are not free-form (DLT) |
| M6 | A push subscription belongs to one signed-in user; one the push service reports gone (404, 410) is deleted |
| M7 | A `link` is always on the brand's own domain, built from the registry; templates never take URLs from event data except a consultation's video link |

## 2. Data model (`comms` schema)

**`provider_templates`** (`ptp_…`): `template_key`, `channel` (`sms` · `whatsapp`), `template_version`, `provider`, `provider_ref`, `body` (the submitted text with numbered placeholders), `expressions` (the Handlebars expression behind each placeholder, in order), `status` (§3), `reason`, `submitted_by`, timestamps. Unique on (`template_key`, `channel`, `template_version`, `provider`).

**`conversations`** (`cnv_…`): `channel`, `phone_hash` (unique with the channel), `phone_enc`, `status` (`open` · `closed`), `last_inbound_at`, `last_message_at`, `assigned_to` (staff user, optional).

**`conversation_messages`** (`cmg_…`): `conversation_id`, `direction` (`in` · `out`), `body`, `provider_message_id` (unique per provider for inbound, M3), `status` (`received` · `queued` · `sent` · `delivered` · `read` · `failed`), `sent_by` (staff user for replies), `created_at`. Deleted 366 days after `created_at` (Q3); indexed on `created_at` for that.

**`push_subscriptions`** (`psb_…`): `user_id`, `endpoint` (unique), `p256dh`, `auth`, `created_at`, `last_used_at`. The endpoint and keys are what the browser gave; they identify a browser, not a person, and are deleted with the user.

`channel_deliveries.status` gains `read` (WhatsApp read receipts).

## 3. Registration state machine

| From → to | Trigger |
|---|---|
| — → `submitted` | Ops submits the current version of a template for a channel (`comms:templates:submit`) |
| `submitted` → `approved` · `rejected` | The provider's answer, by polling (every few minutes) or its webhook |
| `rejected` → `submitted` | Ops resubmits after editing the template (a new version) |

A new template version needs a new registration; the old one stays for audit. The notifier queues a phone channel only when the template's current version has an approved registration (M1); otherwise the notification goes by email and push alone.

## 4. API

| Route | Auth | Purpose |
|---|---|---|
| `GET /admin/provider-templates` | `comms:read` | Registrations and their status |
| `POST /admin/provider-templates` | `comms:templates:submit` | Submit a template's current version for SMS or WhatsApp |
| `POST /v1/webhooks/messaging/:provider` | public, signed (M3) | Delivery receipts, template decisions and inbound messages |
| `GET /admin/conversations?status=` | `comms:inbox:read` | Threads, newest message first |
| `GET /admin/conversations/:id` | `comms:inbox:read` | A thread's messages and whether the reply window is open; the number is shown masked |
| `POST /admin/conversations/:id/replies` | `comms:inbox:reply` | A WhatsApp reply inside the window (M5) |
| `POST /admin/conversations/:id/close` · `/assign` | `comms:inbox:reply` | |
| `POST`/`DELETE /v1/me/push-subscriptions` | signed-in user | Register or remove this browser |

New permissions: `comms:templates:submit` (admin), `comms:inbox:read` (support, ops, admin), `comms:inbox:reply` (support, ops, admin).

## 5. Events

Published: `comms.conversation.message_received.v1` `{ conversationId, messageId, channel }`, for the CRM (R1-40), which reads the thread through Comms. No phone number or text in the event.

## 6. Providers

```ts
interface MessagingProvider {
  name: string;
  /** DLT (SMS) and Meta (WhatsApp) need registered templates. */
  requiresRegisteredTemplate: boolean;
  send(message): Promise<{ providerMessageId }>;            // template: ref + parameters; session: text
  submitTemplate(registration): Promise<{ providerRef; status }>;
  templateStatus(providerRef): Promise<'submitted' | 'approved' | 'rejected'>;
  verifyWebhook(rawBody, headers): boolean;
  parseWebhook(rawBody): WebhookItem[];                     // status | inbound | template decision
}
```

The **mock provider** keeps sent messages in memory, approves a template on the next status poll unless its text contains `REJECT`, signs its webhooks with HMAC-SHA256 over the raw body (`x-mock-signature`), and lets tests deliver an inbound message. Production refuses it, as it refuses the log channels. The real adapter (MSG91 or Gupshup) implements the same interface once procured.

**R2-62** (whatsapp-onboarding.md §6.1) adds `sendSession(…, options?)` (reply buttons or a list) and `fetchMedia(ref)` to the interface, `replyId` and `media` to inbound items, and the WhatsApp flows, whose messages are `author_kind = 'bot'` in the inbox; a message a flow takes publishes no `message_received` event.

**Push** uses the standard Web Push protocol with VAPID keys (`web-push`); keys are configuration (`PUSH_PROVIDER=webpush`, `VAPID_*`), generated per machine by `db:reset` locally. A notification is pushed to every browser its recipient registered, as JSON `{ title, body, link }` for the service worker; a template's `push` channel is queued only for people with a registered browser.

**Locally** WhatsApp runs through the mock provider and SMS keeps logging, so phone sign-in codes work without registered templates. The smoke suite registers a template, waits for the job loop to see it approved, posts a signed inbound WhatsApp message and answers it.

**Links.** `@platform/contracts` gains `appLink(environment, target)`: e.g. a booking opens `<web>/account/bookings/<id>`. Comms adds `link` to a notification's variables from the event; templates use `{{link}}`. The routes are the contract the apps must serve (R1-17, R1-24).

## 7. Failure modes

| Case | Behaviour |
|---|---|
| A template is not approved yet | Phone channel skipped (M1); email and push still go |
| The provider is down | Deliveries retry with the R0 backoff and breaker; an inbox reply returns 503 and is not recorded as sent |
| A webhook arrives twice | Statuses are idempotent; inbound messages dedupe on the provider id (M3) |
| A webhook signature fails | 401, nothing applied |
| A reply after the window | 409 `WINDOW_CLOSED`: use a template message instead |
| A push subscription expired | Deleted on 404/410; other errors retry |

## 8. Tests

- Units: placeholder extraction (M2) for both formats; refusal of logic; per-placeholder rendering; webhook signature checks; the reply window.
- Integration: submit → approve (mock poll) → a notification goes by WhatsApp with the template ref and parameters; unapproved → email only; rejected; receipts move a delivery to `delivered` and `read`. **The plan's verify:** a templated WhatsApp message is delivered through the mock provider, and an inbound reply from that number lands in the same thread, publishes its event, and staff can answer within the window.
- Push: subscribe, send, gone subscriptions removed.

## 9. Open questions

| # | Question | Default being built |
|---|---|---|
| Q1 | Provider | **Mock** until procurement; MSG91 or Gupshup adapter after |
| Q2 | Linking a conversation to a person | **The CRM (R1-40)** links threads to leads and users; Comms keeps the thread by number only |
| Q3 | How long inbox messages are kept | **1 year**, like notification metadata (compliance §5.7). Built (R2-05): `services/comms/src/retention.ts` deletes messages 366 days old, 1,000 per statement with `FOR UPDATE SKIP LOCKED`, at start-up and every `RETENTION_INTERVAL_MS` (hourly) on its own loop beside the delivery jobs. Conversations stay with their `last_*_at`, so a thread still opens, with whatever history is left. It logs `inbox retention purge done` and emits `MessagesPurged` (`platform/comms`) |
