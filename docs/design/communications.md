# Communications service — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-13 |
| **Plan task** | R0-07 (depends on R0-08 Templates) |
| **Inputs** | PRD §10 (message templates), §13.3 (senders are config), §14.1, §14.2 (`comms` is a separate deployable: high volume, flaky providers); plan §5.5, §5.9; compliance note §5.7 |
| **Deployable** | `services/comms` (API + channel workers) |

---

## 1. Purpose and boundary

Communications turns **facts that happened** (events) and **urgent requests** (direct sends) into messages on the right channel, with the right template, respecting the recipient's preferences and the law, and records what happened to each message.

Owns: notification records, channel deliveries, preferences, suppressions, provider adapters, a read model of published message templates, and the routing table from event to template.

Does not own: template authoring and versioning (R0-08 Templates module in `core-api`, consumed as events), the conversation inbox (R1), marketing campaigns (bought tool, R2), WhatsApp/SMS provider choice (R1 procurement; R0 ships the interfaces and a mock).

Invariants:

| # | Invariant |
|---|---|
| I1 | A message is never sent with a missing or unrendered variable |
| I2 | Transactional and security messages are always delivered regardless of marketing preference; marketing messages are never delivered without recorded consent |
| I3 | Every delivery attempt is recorded with provider reference and outcome |
| I4 | The same event never produces the same notification twice (dedupe key) |
| I5 | No message body containing PII is logged; only template key, recipient hash and status |
| I6 | A suppressed address (bounce, complaint, unsubscribe) is never sent to again on that channel, except security messages on email where the law allows |

---

## 2. Data model

PostgreSQL schema `comms`, role `comms_rw`. IDs: `ntf_`, `dlv_`, `tpl_`, `tpv_`, `pref_`, `sup_`.

```
template_versions_rm   (template_key, channel, locale, version INT, body, subject NULL, variables_schema JSONB,
                        provider_template_ref NULL, status ('published'|'retired'), published_at,
                        PK(template_key, channel, locale, version))         -- read model from Templates events
routing_rules          (id PK, event_type, template_key, channels TEXT[], category, recipient_resolver,
                        dedupe_expr, priority ('p0'|'p1'|'p2'), enabled BOOL)
notifications          (id PK, recipient_user_id NULL, recipient_address_hash NULL, category
                        ('security'|'transactional'|'lifecycle'|'marketing'), template_key, locale,
                        payload JSONB (variables), dedupe_key UNIQUE, source_event_id NULL, priority,
                        status ('created'|'dispatched'|'delivered'|'partially_failed'|'failed'|'suppressed'),
                        deep_link NULL, created_at, updated_at)
channel_deliveries     (id PK, notification_id FK, channel ('email'|'sms'|'whatsapp'|'push'), provider,
                        address_hash, template_version INT, provider_message_id NULL,
                        status ('queued'|'sent'|'delivered'|'read'|'failed'|'bounced'|'suppressed'),
                        attempts INT, next_attempt_at NULL, last_error_code NULL, sent_at NULL,
                        delivered_at NULL, created_at, updated_at)
preferences            (user_id, category, channel, enabled BOOL, updated_at, PK(user_id, category, channel))
suppressions           (id PK, channel, address_hash UNIQUE, reason ('hard_bounce'|'complaint'|'unsubscribe'|
                        'invalid'), source, created_at, expires_at NULL)
recipient_cache        (user_id PK, phone_enc NULL, email_enc NULL, locale, marketing_consent BOOL, refreshed_at)
provider_events        (id PK, provider, provider_event_id UNIQUE, payload JSONB, received_at, processed_at NULL)
audit_log, outbox_events, consumed_events   (shared shapes)
```

Notes
- `recipient_cache` is filled from Identity events (`identity.identity.verified.v1`, `identity.consent.recorded.v1`) and refreshed on miss via Identity's internal API; addresses are encrypted at rest and decrypted only inside the channel worker at send time.
- `address_hash` is HMAC-based so suppressions and reporting work without storing addresses in clear.
- Message bodies are **not** stored after sending; `payload` keeps the variables (which may contain names or amounts) with a 90-day purge, and 1-year retention for `notifications`/`channel_deliveries` metadata (compliance note §5.7).

---

## 3. Templates

Templates are authored and versioned in the Templates module (R0-08) with `type = message`. On `templates.version.published.v1` Comms upserts `template_versions_rm`. Each version carries:

- `body` in a restricted Handlebars dialect: variables, `#if`, `#each`, and whitelisted helpers (`money`, `date`, `pluralise`). No raw HTML blocks; the email layout is a fixed shell from `@brand/*`.
- `variables_schema`: a JSON Schema; rendering validates the payload against it first (I1).
- `provider_template_ref` for channels where the provider pre-approves templates (WhatsApp template messages; SMS under India's DLT regime, where sender IDs and template texts must be registered with a telecom DLT platform before sending). Comms refuses to send on such channels without a ref.

R0 seeds these template keys: `otp.login`, `otp.step_up`, `session.new_device`, `org.invite`, `hold.held`, `hold.released`, `hold.refunded`, `payout.settled`, `payout.failed`, `reconciliation.break_found` (staff email).

Rendering is pure and deterministic; the test suite renders every seeded template against its schema's example payload for every channel and locale.

---

## 4. Two input paths

### 4.1 Event-driven (default)

```
SQS (per-consumer queue) ─▶ event consumer
  ├─ dedupe on consumed_events(event_id)
  ├─ routing_rules lookup by event_type (0..n rules)
  ├─ per rule: resolve recipient (user id → recipient_cache / Identity), compute dedupe_key,
  │            check category vs preferences and suppressions, build notification + one delivery per channel
  └─ enqueue deliveries to the channel work queues (Redis streams or SQS, per channel)
```

Typical routes: `identity.user.created.v1 → welcome (lifecycle)`, `identity.session.created.v1 (new device) → session.new_device (security)`, `payments.payment.captured.v1 → hold.held (transactional) to customer` (for a project milestone instead `projects.milestone.funded.v1 → hold.held` naming the milestone, plus `project.milestone_funded` to the vendor; TP-10), `projects.project.requested.v2 → project.requested` to the customer for their own request only, `projects.quote.sent.v2 → project.quote_revised` (when it replaces a version the customer had) or `project.quote_received`, `projects.quote.not_selected.v1 → project.quote_not_selected` to each vendor whose quote lost, never naming the winner or a price (TP-19, projects.md §5), `payments.hold.released.v1 → hold.released to customer + payout.processing to vendor`, `payments.payout.settled.v1 → payout.settled to vendor`, `payments.reconciliation.break_found.v1 → staff finance list (email)`.

### 4.2 Direct send (synchronous, for OTP and security only)

`POST /internal/send` from a service client with `comms:send:direct`: body `{template_key, channel, to:{kind,value}, variables, priority:'p0', dedupe_key}`. The call renders, sends through the primary provider and returns the delivery id and provider acceptance **within the request** (timeout 3 s). On provider failure it tries the configured fallback channel once (phone: SMS ↔ WhatsApp; email: none) before returning `502 DELIVERY_FAILED`. Identity uses this for OTP so login latency is bounded. The OTP code is a variable in the payload; the payload for `otp.*` templates is flagged `ephemeral` and is **not persisted** (only the delivery metadata is).

---

## 5. Channels and providers

```ts
interface Channel {
  kind: 'email' | 'sms' | 'whatsapp' | 'push';
  send(msg: RenderedMessage, opts: { idempotencyKey; priority }): Promise<{ providerMessageId; accepted: boolean }>;
  parseStatusWebhook(raw, headers): ProviderStatusEvent[];   // sent/delivered/read/bounced/failed/complaint
  capabilities(): { requiresRegisteredTemplate: boolean; maxPerSecond: number; supportsRead: boolean };
}
```

| Channel | R0 adapter | Notes |
|---|---|---|
| Email | `SesEmailChannel` (live) | Configuration set with SNS notifications for bounce/complaint → `suppressions`; sender identity from `brand.config.email.sender`; DKIM/SPF/DMARC set in Terraform (R0-11); List-Unsubscribe header on marketing |
| SMS | `MockSmsChannel`; interface ready for an Indian provider | DLT: sender id and template registration are a procurement/legal prerequisite; the adapter carries `provider_template_ref` |
| WhatsApp | `MockWhatsAppChannel`; interface ready for a Business API provider | Template messages need provider approval; session messages (24-hour window) are R1 inbox territory |
| Push | stub | R1 with the PWA |

Each channel worker enforces the provider rate limit (token bucket in Redis), retries with exponential backoff (1 min, 5 min, 30 min, 2 h, 12 h), and after the last attempt marks the delivery `failed` and, if every delivery of the notification failed, the notification `failed`. `p0` deliveries skip the queue backlog (separate stream).

Circuit breaker per provider: 5 consecutive provider errors open the breaker for 60 s; while open, `p0` sends go to the fallback channel immediately and `p1/p2` wait.

---

## 6. Preferences, consent and suppression

| Category | Preference honoured? | Consent required? | Suppression honoured? |
|---|---|---|---|
| `security` (OTP, new device, password-less changes) | No | No (account consent) | Email: hard bounce only; SMS/WhatsApp: yes |
| `transactional` (holds, payouts, orders, project steps) | Channel choice only; cannot opt out entirely | No (transactional consent at signup) | Yes |
| `lifecycle` (welcome, tips, reminders) | Yes | No | Yes |
| `marketing` | Yes | **Yes**, `marketing_consent` from Identity | Yes; unsubscribe link mandatory |

Defaults at signup: all channels on for security and transactional; lifecycle on; marketing off until consent is recorded. Quiet hours for `lifecycle`/`marketing` (21:00–08:00 IST), the batch preference change and Comms' copy of the marketing consent are built in R2-67 (`notification-preferences.md`), on `next_attempt_at`.

---

## 7. API surface

| Method | Path | Permission |
|---|---|---|
| POST | `/internal/send` | service `comms:send:direct` |
| POST | `/webhooks/:provider` | public, signature-verified; stores `provider_events` first |
| GET | `/me/notifications?app=&before=&beforeId=&limit=`; GET `/me/notifications/unread-count?app=`; POST `/me/notifications/:id/open`, `/me/notifications/:id/read`, `/me/notifications/read-all` | session, signed-in people only (the in-app centre, §7.1) |
| GET/PUT | `/me/preferences` | session |
| POST | `/unsubscribe/:token` | public (signed token from marketing emails) |
| GET | `/admin/notifications?user_id=&status=&template_key=` ; GET `/admin/notifications/:id` | staff `comms:read` (shows metadata and delivery timeline, never bodies) |
| POST | `/admin/notifications/:id/resend` | staff `comms:resend` (transactional only) |
| GET/PUT | `/admin/routing-rules` | staff `comms:routing:manage` |
| GET | `/admin/suppressions?address=`; DELETE `/admin/suppressions/:id` | staff `comms:suppressions:manage` (dual control for delete) |
| GET | `/admin/templates` (read model) | staff `comms:read` |

### 7.1 The in-app notification centre (TP-17)

Web (`/account/notifications/inbox`), Pro (`/notifications/inbox`) and Seller Hub
(`/notifications/inbox`) each show the signed-in person's notifications, read from Comms with the
person's own session. Each app's frame shows the unread count beside its link to the inbox (web's
account navigation, Pro's top bar, Seller Hub's index). The list and the badge are `@brand/ui`'s
`NotificationInbox` and `UnreadBadge`; web and Pro pass their `uiInbox` words (en, hi, kn), Seller
Hub keeps English (D31).

- **Whose.** Every query names the caller's user id; another person's notification is a 404, as a
  missing one is. A notification to an organisation is fanned out to its members when it is made
  (§4.1), so each member reads only their own copy: there is no organisation-wide inbox, and a
  member who leaves keeps what was already sent to them, as with email. The inbox is the person's,
  not the active organisation's: someone in two vendor organisations sees both in Pro, as both
  emails reach them. Staff tokens are refused (403); Ops has no inbox.
- **Which app.** `notifications.app` (migration 0012) keeps the app whose domain the `link`
  variable is on, worked out when the row is made and kept after the variables are purged. An app's
  inbox lists its own and those with no link (no `app`); a row from before 0012 has no `app` and
  shows in every inbox. Without `app` the API lists every app's.
- **What each shows.** A one-line title rendered from the current template in the page's language
  (the app passes `locale`; English when that language has no version of the template): the
  email's subject, else the SMS, else the push text; and the link as `{app, path, url}`, on the brand's own domains only (§11). After the 90-day payload purge an item keeps its
  time and state but has no title (the apps show "A notification") and no link.
- **Opening one.** `POST /me/notifications/:id/open` marks it read (keeping the first time it was
  read) and returns its link; the app's server action redirects to the path when the link is its
  own, or to the URL of the other app. The browser posts only the id, so a crafted form cannot send
  anyone elsewhere; the apps also refuse a path that would leave them (`//`, `\`).
- **Read state.** `read` marks one (for an item with no link); `read-all` marks every unread one of
  that app's inbox created up to `upTo`, the time the page was shown, so one that arrived while the
  page was open stays unread.
- **Paging.** Newest first, 20 a page (at most 50); the next page is `before` the last item's
  `createdAt` and `beforeId` its id, so notifications made at the same instant (one event, several
  routes) are neither lost nor repeated.
- **How long (D N7).** The inbox shows, counts and marks the last **180 days** (`INBOX_DAYS`, the
  safe default). The rows stay for the compliance year (§2) for Ops' delivery timeline; only the
  inbox stops showing them.
- **Index.** `notifications_user_unread_idx` (partial, `read_at is null`) serves the unread count
  every app frame asks for on each page; the list uses `notifications_user_idx`.
- **The quote notification** (`project.quote_received`) opens the comparison
  (`/account/projects/:id/quotes`), where the new quote is read beside the others.
- **Tests.** `services/comms/test/notification-centre.test.ts` (own rows only, per app, paging,
  retention, open, read-all), `packages/ui/test/notification-inbox.test.tsx`,
  `apps/web/test/inbox.test.tsx`, and `apps/web/e2e/notification-centre.spec.ts` (a quote
  notification opened from the inbox lands on the comparison).

Domain errors: `TEMPLATE_NOT_FOUND`, `TEMPLATE_NOT_REGISTERED_FOR_CHANNEL`, `VARIABLES_INVALID`, `RECIPIENT_UNRESOLVED`, `RECIPIENT_SUPPRESSED`, `CONSENT_MISSING`, `DELIVERY_FAILED`, `RATE_LIMITED`.

---

## 8. Events

Emitted:

| Event | When |
|---|---|
| `comms.notification.created.v1` | notification built (analytics) |
| `comms.delivery.sent.v1` / `.delivered.v1` / `.failed.v1` / `.bounced.v1` | provider outcomes |
| `comms.suppression.added.v1` | bounce/complaint/unsubscribe |
| `comms.consent.unsubscribed.v1` | unsubscribe link used (Identity records the withdrawal) |

Consumed: `identity.*` (recipient cache, routes), `payments.*` (routes), `templates.version.published.v1` / `.retired.v1` (read model). Every consumer is idempotent on event id.

---

## 9. Jobs

| Job | Schedule | What |
|---|---|---|
| `comms.event-consumer` | continuous | §4.1 |
| `comms.channel-<kind>` | continuous, one per channel | send, retry, breaker |
| `comms.status-processor` | continuous | applies provider webhooks to deliveries; opens suppressions |
| `comms.purge` | daily | payload purge at 90 days; metadata purge at 1 year; `otp.*` payloads never stored |
| `comms.health` | every minute | metrics: queue depth per channel, p50/p95 send latency, failure rate per provider, DLQ depth; alarms per plan R0-13 |

---

## 10. Failure modes

| Failure | Response |
|---|---|
| Provider outage | Breaker opens; p0 falls back to the other phone channel; p1/p2 wait; alarm after 5 min open |
| Duplicate event delivery | `consumed_events` + `dedupe_key` (I4); second copy acknowledged |
| Missing variable | `VARIABLES_INVALID`, nothing sent, event goes to DLQ with the schema error; alarm (I1) |
| Template retired while queued | Delivery re-renders with the latest published version; if none, fails with `TEMPLATE_NOT_FOUND` |
| Recipient unresolved (no verified address for channel) | Delivery `suppressed` with reason; notification continues on other channels |
| Bounce storm (SES reputation) | Suppressions applied immediately; sending rate halves while bounce rate > 5% over 1 h; alarm |
| Webhook replay or forgery | Signature check; `provider_event_id` unique; 5-minute timestamp window |
| Redis down | Rate limiting degrades to per-process limits; breaker state defaults closed; alarm |
| Comms DB down during direct send | OTP path returns 503; Identity surfaces `OTP_DELIVERY_FAILED` with retry_after |

---

## 11. Security and privacy

- Addresses encrypted at rest; decrypted in-memory only in channel workers; never in logs (redaction paths `to`, `phone`, `email`, `variables.code`).
- Bodies not stored post-send; `otp.*` payloads never stored.
- Provider credentials from Secrets Manager; webhook secrets rotated with the provider.
- Unsubscribe tokens are signed and single-purpose; staff cannot see message bodies in the admin view.
- Deep links are built from `brand.config.domains` and validated against an allow-list to prevent open redirects.
- **SES events (SVC-14):** `SES_EVENTS_TOPIC_ARN` is required with `EMAIL_PROVIDER=ses` and must be an SNS topic ARN. AWS signs messages from anyone's topic, so the webhook accepts a notification or a subscription confirmation only from that topic (`unexpected_account` / `unexpected_topic` otherwise), confirms only a `SubscribeURL` naming it, and refuses everything when no topic is set.
- **Push endpoints (SVC-15):** Comms POSTs to them from inside the VPC, so only browser push services are accepted (`fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.notify.windows.com`, `web.push.apple.com`; https, no IP literal, port or credentials), at registration (`PUSH_ENDPOINT_NOT_ALLOWED`) and again at send, where one is forgotten without being contacted. An endpoint registered to someone else moves only when the request carries that browser's keys (a shared device); otherwise `PUSH_SUBSCRIPTION_TAKEN` (409).
- **Template variables:** the read model holds platform templates only, so their schemas are trusted; validators are cached by schema content, so sends do not compile again (templates.md T7).
- **Sealed inbox numbers:** AES-256-GCM with the tag length pinned to 16 bytes on both sides (SVC-27); the stored format is unchanged.

---

## 12. Testing

- Render tests for every seeded template × channel × locale.
- Routing tests: each consumed event type produces exactly the expected notifications with correct categories and dedupe keys.
- Preference matrix test (§6) as a table-driven suite.
- Integration: `payments.hold.held.v1` → email in Mailpit with the brand sender and a working deep link; direct-send OTP path under a simulated primary-provider failure uses the fallback within 3 s.
- Breaker and retry tests with fault-injecting mock providers; DLQ test for a permanently failing channel → alarm metric.
- Coverage ≥ 80% on `router`, `renderer`, `dispatcher`, `preferences`.

---

## 13. Open points

- The event path, retries, the SES webhook and the in-app list as built are recorded in ADR-0013 (rules in code, addresses looked up per attempt, email plus one phone channel).
- WhatsApp and SMS provider selection (R1 procurement) determines template-approval workflows and DLT registration ownership; the interfaces here assume both.
- ~~Whether the in-app notification list lives here or in each web app's BFF.~~ Settled by TP-17: it lives here (§7.1), read by each app with the person's own session, as the preferences are.
- Marketing sends may move entirely to the bought marketing-automation tool (PRD §17); if so, Comms only exports consent and suppression state to it.
