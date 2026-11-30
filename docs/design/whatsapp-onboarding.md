# WhatsApp onboarding and enquiries — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-24: built (see §11) |
| **Plan task** | R2-62 |
| **Inputs** | PRD §11 (WhatsApp as the lead channel); R2 plan §4 ("Comms + WhatsApp onboarding flows"), §5.3; `messaging.md` (M1–M7: the provider, the signed webhook, the inbox, the 24-hour window); `crm.md` (L1, §4, §6: WhatsApp conversations become leads); `network.md` (I1, I4, I5: the application, PAN and GSTIN at the source, consent to the background check); `seller-hub.md`, `trade-accounts.md` (the seller and trade applications); `media.md` (I2, I3, `kyc_document`, `ingest`); `gst-services.md` (GSTIN fill on the web); compliance note §5.7 (DPDP) |
| **Deployable** | `services/comms` (the flows), `services/core-api` modules `network` (onboarding drafts) and `crm` (the enquiry), `media` (ingest with retention), `apps/pro`, `apps/seller`, `apps/web` (the hand-over), `apps/ops` (documents and enquiry facts) |

---

## 1. Purpose and boundary

Two conversational flows run on the WhatsApp channel that R1-08 built:

- **A customer enquiry** with reply buttons and lists: the service, the property type, the pincode and the budget. Its last answer opens (or joins) the number's CRM lead in the Ops lead inbox, with those facts, without a form.
- **A vendor, seller or trade application started on WhatsApp**: the business's name and type, the legal name, GST registration and GSTIN (or PAN), the vendor's main trade and pincodes or the trade buyer's profession, and photos of documents (into Media). The flow then hands over to the app the application belongs to (Pro, Seller Hub, the storefront's trade page) with a one-time link: after sign-in, that app's own application form opens **filled from the draft**, and the person checks it, gives any consent or declaration, saves and submits it there. The application is the one the web would have made: the same route, the same checks at the source, the same consent records.

It does **not**:
- take consent or a declaration over WhatsApp. The background check's consent (network.md I1), an unregistered vendor's turnover declaration and the submission for review happen only on the app's page after sign-in, recorded as today;
- create organisations, applications or parties. Comms keeps the conversation; core-api keeps a **draft**, which is not an application until the person saves it on the web;
- verify PAN or GSTIN at the source. The flow checks their format and that a GSTIN carries its PAN; the source checks run when the person saves on the web (I4);
- replace the inbox or the CRM. A message the flows do not take goes to the inbox and the CRM as before (crm.md §6); "talk to a person" leaves the flow at any step;
- send anything outside the 24-hour customer-service window (M5). Every message the flows send answers the customer's own message, so no registered template is needed for them (§9 Q5).

| # | Invariant |
|---|---|
| W1 | Consent is never taken over WhatsApp. No flow step records consent, a declaration or a submission; the draft carries none, and saving it on the web needs them as any application does |
| W2 | A draft becomes an application only through the application's own route (`PUT /v1/orgs/:orgId/network`) by a signed-in owner of the organisation, which checks PAN and GSTIN at the source as for any save |
| W3 | A hand-over link is a one-time secret sent only to the WhatsApp number the draft came from: 32 random bytes, kept as its SHA-256, valid 7 days, and claimed by one signed-in person; a second person is refused, a new link replaces the old |
| W4 | PAN and GSTIN are never in logs, audit rows or events. In Comms they are sealed on the flow and erased when it ends; the message that carried one, or the legal name, is kept in the inbox masked; in core-api the PAN is sealed on the draft as on the application, and a draft that ends (applied, discarded, expired) keeps no PAN, GSTIN, names or link |
| W5 | Each provider message advances a flow once (M3's dedupe holds: the step moves in the transaction that records the message), and a flow message is not also a CRM contact: the enquiry's lead is made once, from the completed flow (one activity per flow) |
| W6 | A document photo is checked as an upload is (Media I2, I3: purpose `kyc_document`, type, size, first bytes), kept no longer than `kyc_document`'s retention, and readable only by the organisation that applied with it and staff with `network:manage` |

## 2. Data model

### 2.1 Comms: `whatsapp_flows` (`wfl_…`), migration comms `0009`

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | |
| `conversation_id` | text FK → `conversations` | The WhatsApp thread |
| `kind` | `enquiry` · `vendor` · `seller` · `trade` | |
| `status` | §3.1 | |
| `step` | text | The question waiting for an answer (§3.2) |
| `answers` | jsonb | Choices and plain answers (service, property type, pincode, budget, business name and type, trade, pincodes, profession, document refs). Erased (`{}`) when the flow ends |
| `secrets_enc` | text null | **PII**: the legal name, PAN and GSTIN, sealed (AES-256-GCM, `COMMS_DATA_KEY`) as one JSON value; null once the flow ends |
| `draft_ref` | text null | core-api's draft (`obd_…`) once handed over |
| `attempts`, `next_attempt_at`, `last_error` | int, timestamptz null, text null | The hand-over job (§6.2) |
| `last_input_at`, `created_at`, `updated_at` | timestamptz | |

One open flow per thread: unique on `conversation_id` where `status in ('active', 'handing_over')`. Indexed on (`status`, `next_attempt_at`) for the job and (`status`, `last_input_at`) for the sweep.

`conversation_messages.author_kind` gains `bot` (the flows' own messages, `direction = 'out'`, `sent_by` null).

### 2.2 core-api: `network_onboarding_drafts` (`obd_…`), migration core-api `0120`

| Column | Type | Notes |
|---|---|---|
| `id` | text PK | |
| `kind` | `vendor` · `seller` · `trade_buyer` | The party kind it can become |
| `status` | §3.3 | |
| `phone_hash` | text | Keyed hash (`CORE_API_HMAC_KEY`) of the WhatsApp number; the number is not kept here |
| `conversation_ref` | text | Comms' thread (`cnv_…`), for Ops |
| `display_name`, `legal_name` | text | The business as customers know it; the name on the PAN (`legal_name` is masked in audit, as on the party) |
| `business_type`, `gst_classification` | text | As `network_parties` |
| `pan_enc` | text null | **PII**, sealed with `CORE_API_DATA_KEY`. With `gstin`, `legal_name`, `display_name` and the token, set to null when the draft ends (W4) |
| `flow_ref` | text null | Comms' flow: the same flow saved again (a retried hand-over) updates the draft; another flow from the number discards it and opens a new one, without its documents or link |
| `documents_assigned_at` | timestamptz null | When the documents became the applying business's; the job retries until set |
| `gstin` | text null | Registered only; as `network_parties.gstin` |
| `trades`, `service_pincodes` | text[] | Vendors |
| `profession` | text null | Trade buyers |
| `documents` | jsonb | `[{ mediaId, sourceRef, contentType, at }]`, at most 4; `sourceRef` is the provider's media id, so a retried upload lands once |
| `token_hash`, `token_expires_at` | text null, timestamptz null | W3; unique where set |
| `claimed_by`, `claimed_at` | text null, timestamptz null | The signed-in person who opened the link |
| `applied_org_id`, `applied_at` | text null, timestamptz null | The organisation whose application was saved from it |
| `expires_at` | timestamptz | 30 days after it was made: the `kyc_document` retention |
| `version`, `created_at`, `updated_at` | | |

One open draft per number and kind: unique on (`kind`, `phone_hash`) where `status = 'open'`. Indexed on `applied_org_id` (Ops' party page) and (`status`, `expires_at`) (the sweep).

### 2.3 core-api: `crm_leads`, migration core-api `0120`

Gains `property_type` and `budget_band` (text null, the values of `PROPERTY_TYPES` and `BUDGET_BANDS`): what a WhatsApp enquiry said. Filled when unknown, like `service_code` and `pincode` (merge rule, crm.md §2); presales' qualification stays its own record.

## 3. State machines

### 3.1 Flow (`stateMachine('whatsapp flow', …)`)

| From → to | Trigger |
|---|---|
| (none) → `active` | An entry word or a menu choice (§3.2) |
| `active` → `completed` | The enquiry's last answer: publishes `comms.conversation.enquiry_completed.v1` in the same transaction |
| `active` → `handing_over` | An application's documents step ends (`DONE`, `SKIP`, the button or a fourth document) |
| `handing_over` → `handed_over` | The job saved the draft, its documents and a link at core-api and sent the link |
| `handing_over` → `failed` | Five attempts failed, or the window closed before the link could be sent; the customer is told to start again later, once. A draft already at core-api is discarded by the job |
| `handing_over` → `abandoned` | `STOP` while the link is prepared; the job checks again under its lock before asking for the link, and a draft already at core-api is discarded |
| `active` → `escalated` | "Talk to a person", `AGENT`, `HUMAN`: the message goes to the inbox and the CRM as before |
| `active` → `abandoned` | `STOP`, `CANCEL`, a menu choice, or another flow's entry word typed at a question that is not a name (at the business or legal name, "SELLER" is a name) |
| `active` → `expired` | 24 hours without an answer (the window); the sweep, or the next message |

Each transition writes an audit row (`comms.whatsapp_flow.<status>`, `{ kind, step }`; no answers). Ending a flow erases its `answers` and `secrets_enc`.

### 3.2 Steps

Entry words are the whole message, case and punctuation aside: `ENQUIRY`, `ENQUIRE`, `QUOTE` (enquiry); `VENDOR`, `PRO` (vendor); `SELLER`, `SELL` (seller); `TRADE` (trade); `MENU`, `START` (a list of the four and "Talk to a person"). Commands at any step: `STOP`/`CANCEL`, `AGENT`/`HUMAN`/`PERSON`, `MENU`. Any other first message (a "hi") goes to the inbox and the CRM as before (§9 Q1). Two messages on one thread are taken one after the other: the thread's row is locked for each.

| Flow | Steps |
|---|---|
| Enquiry | `service` (list: up to nine active services from Catalogue, then "Something else") → `property_type` (list: `PROPERTY_TYPES`) → `pincode` (six digits) → `budget` (list: `BUDGET_BANDS`) |
| Vendor | `business_name` → `business_type` (list) → `legal_name` (text, or "Same as business name") → `gst` (buttons) → `gstin` (its PAN is read from it) or `pan` → `trade` (list: up to nine active trades, or "Choose on the app") → `pincodes` (up to 20) → `documents` |
| Seller | `business_name` → `business_type` → `legal_name` → `gstin` (sellers are registered, network.md I3) → `documents` |
| Trade | `business_name` → `business_type` → `legal_name` → `gst` → `gstin` or `pan` → `profession` (list) → `documents` |

A wrong answer repeats the question with what was wrong; a list or button step also takes the option's title typed out. `documents` takes up to four photos (JPEG, PNG) or PDFs, each acknowledged; anything else is refused with the reason. What the flow does not ask stays for the web form: capacity, materials, more trades, the registered address (filled from GST records on the web, gst-services.md), and every consent and declaration.

### 3.3 Draft (`stateMachine('onboarding draft', …)`)

| From → to | Trigger | Who |
|---|---|---|
| (none) → `open` | Comms saves the flow's answers (an open draft of another flow for the same number and kind is discarded first) | Comms (`network:drafts:write`) |
| `open` → `open` | Documents added, a new hand-over link | Comms |
| `open` → `claimed` | The link opened and claimed by a signed-in person | that person |
| `claimed` → `applied` | An application saved with `whatsappDraftId` by the person who claimed it, as owner of an organisation of the draft's kind | that person |
| `open` · `claimed` → `discarded` | The person discards it on the web; or Comms, for an open one whose flow ended without its link | the claimer; Comms |
| `open` · `claimed` → `expired` | 30 days after it was made | core-api job |

`claimed` → `claimed` by the same person is a no-op (a second tap). An undeclared move returns 409 `INVALID_TRANSITION`. Each transition is audited (`network.onboarding_draft.<status>`, PAN and GSTIN masked by key).

## 4. API

**Comms** (no new route): the signed webhook (`POST /v1/webhooks/messaging/:provider`, M3) carries the flows' answers. Its inbound items gain `replyId` (a button or list choice) and `media` (`{ ref, contentType, caption? }`). The inbox's message DTO gains `authorKind: 'bot'`.

**core-api:**

| Route | Auth | Purpose |
|---|---|---|
| `PUT /internal/onboarding-drafts` | service, `network:drafts:write` | Comms saves a flow's answers: the open draft for that number and kind, made or replaced. Returns `{ id }` |
| `POST /internal/onboarding-drafts/:id/documents` | service, `network:drafts:write` | One document: `{ sourceRef, contentType, dataBase64 }` (at most 10 MB), ingested as `kyc_document`; 200 when `sourceRef` was taken before, 409 `DRAFT_DOCUMENTS_FULL` past four |
| `POST /internal/onboarding-drafts/:id/discard` | service, `network:drafts:write` | Discards an open draft whose flow ended without its link; a claimed one stays its person's. Returns the draft's state |
| `POST /internal/onboarding-drafts/:id/handover` | service, `network:drafts:write` | A new one-time link token for an open draft (the old one stops working): `{ token, expiresAt }` |
| `POST /v1/me/onboarding-drafts/claim` | signed-in user | `{ token }` → the draft, now the caller's. 404 `DRAFT_LINK_INVALID` for an unknown, used or expired token; 409 `DRAFT_CLAIMED` when someone else holds it |
| `GET /v1/me/onboarding-drafts/:id` | signed-in user | The caller's claimed draft, to fill the form (the PAN in full: the person's own, as the form would hold it) |
| `DELETE /v1/me/onboarding-drafts/:id` | signed-in user | Discard it |
| `PUT /v1/orgs/:orgId/network` | `org:network:manage` | Gains `whatsappDraftId`: checked before the save (claimed by the caller, its kind the organisation's, else 404 `DRAFT_NOT_FOUND` or 409 `DRAFT_KIND_MISMATCH`), marked `applied` after it, and its documents become the organisation's |
| `GET /admin/network/parties/:orgId` | `network:read` | Gains `documents`: the files of drafts applied to it, opened through Ops' `/files/:id` (`network:manage` reads them, W6) |

The CRM's lead DTO gains `propertyType` and `budgetBand`.

New permission: `network:drafts:write`, given to Comms' service client.

## 5. Events

Published by Comms: **`comms.conversation.enquiry_completed.v1`** `{ conversationId, flowId, serviceCode (null for "Something else"), propertyType, pincode, budgetBand }`. No number and no free text. It travels on the `comms.conversation.` route to core-api's queue with the other conversation events (no routing change).

Consumed by core-api's CRM: like a message event (crm.md §6), the thread's number is read from Comms before the transaction; the lead for that number is joined or opened (L1) with the channel `whatsapp`, the service, pincode, property type and budget, and one `inbound_message` activity whose `ref` is `whatsapp-enquiry:<flowId>`, so a redelivered event adds nothing (W5).

Messages a flow takes publish no `message_received` event (they are the bot's to answer, not presales'); a message that leaves the flow for a person does.

## 6. Calls to other modules and providers

### 6.1 The provider

`MessagingProvider` gains, behind the same interface and mock:
- `sendSession({ to, text, idempotencyKey, options? })`: `options` (at most ten `{ id, title, description? }`) become reply buttons (up to three) or a list message (up to ten) in the real adapter; titles are cut to WhatsApp's 24 characters;
- `fetchMedia(ref)` → `{ bytes, contentType }`: the provider's download of an inbound photo or document.

The **mock** records each session message with its options, and `fetchMedia` returns the bytes a test registered for that ref, else a 1×1 PNG (deterministic, so the stack's e2e can send a "photo").

### 6.2 Comms → core-api

Comms reads Catalogue's active services (`GET /v1/catalogue/services`) and Network's active trades (`GET /v1/network/trades`), kept 5 minutes; when core-api cannot answer, the enquiry offers "Something else" alone and the vendor flow leaves the trade to the web.

The hand-over is a **job** in Comms' job loop (§3.1 `handing_over`), so the webhook answers at once and core-api's outage only delays it: save the draft (`PUT`), download and send each document not yet sent (`fetchMedia`, then `POST …/documents`; a refused one is reported in the message, the rest go on), ask for a link (`POST …/handover`), send it inside the window, then erase the flow's answers. Retries back off from 30 seconds; the fifth failure ends the flow `failed` with an apology.

The link opens the app the draft belongs to (`@platform/contracts` `appLink`, kind `whatsapp_application`): Pro `/whatsapp/<token>`, Seller Hub `/whatsapp/<token>`, the storefront `/account/trade/whatsapp/<token>`.

### 6.3 The apps

Each hand-over page asks for sign-in first (OTP, as every sign-in), then claims the draft with one tap (a POST: a link preview cannot claim it) and leads on:
- **Pro**: with no vendor business yet, a one-field "Set up <business name>" (prefilled) makes it; then `/verification?draft=<id>` opens the application form filled from the draft, with a note that it came from WhatsApp and how many documents arrived. Saving sends `whatsappDraftId`; the background check's consent and the submission follow on the same page as today.
- **Seller Hub**: the same through `/setup` and `/onboarding?draft=<id>`; the registered address is filled from GST records on the page (R2-09).
- **Storefront**: `/account/trade?draft=<id>` fills the trade application, which saves and sends for review in one step as today.

### 6.4 Media

`ingest` (a file a provider sent) takes the purpose's retention: a `kyc_document` expires after `privacy.retention.kyc_documents_days` (30), like an upload. `assignOwner(ids, org)` moves platform-owned `kyc_document`s to the organisation that applied with them, so its owners and Ops' `network:manage` read them (W6).

## 7. Failure modes

| Case | Behaviour |
|---|---|
| The same provider message twice | The message is deduped (M3); the flow moves only with the recorded message (W5) |
| Two messages at once on a thread | The flow row is locked for the step; the second waits and answers the next question |
| core-api down at hand-over | The job retries with backoff; the customer was told "we are preparing your link"; after five failures, `failed` and an apology |
| A document the provider cannot give, or Media refuses (type, size) | That document is skipped and named in the hand-over message; the others go on |
| The provider refuses a bot message | The reply is recorded `failed`; the customer's next message is answered from the same step |
| The link is opened by someone else first | 409 `DRAFT_CLAIMED`: they are told to ask for a new link from WhatsApp; the claimer's draft is untouched |
| The link is old (7 days) or replaced | 404 `DRAFT_LINK_INVALID`: start again on WhatsApp |
| The draft's PAN or GSTIN fails at the source on save | The form shows the error, as for any save (W2); the draft stays `claimed` |
| A flow left half-way | Expired after 24 hours; its answers and secrets erased by the sweep |

## 8. Tests

- Comms units (`whatsapp-flows.test.ts`): each flow's steps and branches, entry words and commands, validation of PAN, GSTIN (its PAN), pincodes, list choices by id and by title, masking of PAN/GSTIN answers, the options' limits.
- Comms integration (`whatsapp-bot.test.ts`, Testcontainers): the plan's verify for the enquiry (buttons → `enquiry_completed` once, no `message_received` for flow messages, escalation publishes it); a vendor flow through signed webhooks to `handing_over`, the job against a fake core-api port (draft, documents, link), the link sent in the window, answers erased; retries and `failed`; the sweep; no PAN or GSTIN in audit rows, events or stored message bodies.
- core-api integration (`onboarding-drafts.test.ts`): Comms' routes with authz; claim once, second person refused, token rotation and expiry; saving an application with the draft (same route, source checks) marks it applied and moves its documents; kind mismatch; discard; expiry sweep; audit masking. The same file covers the review fixes (PII erased on apply, discard and expiry; two claims at once; a restarted application; the save and the draft's end in one transaction; documents moved later) and the CRM: the enquiry event opens a lead with its facts once, and joins an open lead.
- Playwright (`apps/pro/e2e/whatsapp.spec.ts`, stack): a vendor flow posted to Comms' signed webhook ends, after sign-in on Pro, as the verification form filled from it (nothing re-typed), saved through the normal route; the consent step is the page's own.

## 9. Open questions

| # | Question | Default being built |
|---|---|---|
| Q1 | What starts a flow | **Entry words and the menu only**; a plain "hi" keeps going to presales as in R1. The site's and ads' "Chat on WhatsApp" links carry the entry word as prefilled text (owner follow-up) |
| Q2 | Binding the link to the person | **A one-time link sent only to that WhatsApp number** (W3): opening it proves the number, as a WhatsApp OTP does, and the claim needs a signed-in account; a verified-phone match was not required because people sign in by email too |
| Q3 | Questions asked on WhatsApp | The ones in §3.2; capacity, materials, extra trades and the address stay on the web form |
| Q4 | Draft lifetime | **30 days** (the `kyc_document` retention); the link 7 days |
| Q5 | Templates to register with the provider | **None are needed for these flows**: every message they send answers the customer inside the 24-hour window (M5). The provider account must allow interactive session messages (reply buttons and lists) and media downloads. **Owner:** if follow-ups after the window are wanted later, register `application_reminder` (utility: "Your {{1}} application on {{2}} is waiting: {{3}}") and `enquiry_received` (utility: "We have your enquiry for {{1}}; our team will call you from {{2}}") |

### Known limits

| # | Limit | Mitigation |
|---|---|---|
| K1 | The link's token is in the URL path, so it may reach browser history and server logs | One claim only, valid 7 days, sent only to that WhatsApp number; claiming is a POST after sign-in, so a link preview cannot use it; the inbox keeps it masked |
| K2 | The mock provider's webhook replay protection rests on the provider's message id (M3), not a timestamp | Each message id is applied once; the real adapter must also check the provider's signed timestamp and refuse old deliveries |

## 10. Decisions taken unattended

- The flows live in Comms (plan §4); the draft in core-api's Network module, beside the application it becomes. Comms never sees an application, core-api never sees a conversation.
- Hand-over by prefilling each app's existing form rather than a new "apply from draft" route, because an unregistered vendor's turnover declaration and every consent must be given on the page (W1) and the existing save is the one path for an application (W2).
- The link's binding (Q2) and the entry words (Q1) as above.
- GSTIN first for registered businesses: its PAN is read from it, so the PAN is typed once.
- An entry word typed mid-flow switches flows (§3.1), except at the business and legal name questions, where it is the answer: a business may be called "Pro" or "Trade", and a choice question cannot be answered with an entry word anyway.

## 11. Built

- **Comms** (migration `0009_whatsapp_flows`, which also lets `conversation_messages.author_kind` be `bot`): `src/whatsapp-flows.ts` (the steps, pure), `src/whatsapp-bot.ts` (state, replies, the enquiry event, the hand-over job in the jobs loop, the sweep in the retention loop), the inbox taking messages through it, the mock provider's options and `fetchMedia`. Tests: `test/whatsapp-flows.test.ts`, `test/whatsapp-bot.test.ts`.
- **core-api** (migration `0120_whatsapp_onboarding`): Network's `onboarding-drafts.ts`, `routes-onboarding.ts`, the application route's `whatsappDraftId`, Ops' party `documents`; Media's `ingest` keeping a purpose's retention and `assignOwner`; the CRM's enquiry event and `property_type`, `budget_band`. Tests: `test/onboarding-drafts.test.ts`.
- **Apps**: Pro `/whatsapp/[token]`, `/whatsapp/draft/[id]` and the verification form filled from the draft; Seller Hub the same into `/onboarding`; the storefront `/account/trade/whatsapp/[token]` into the trade application; Ops' party page lists the documents and the lead page shows the enquiry's facts. Playwright: `apps/pro/e2e/whatsapp.spec.ts` (stack).
- **Owner follow-ups**: Comms' service client needs `network:drafts:write` in each environment (`PLATFORM_CLIENTS` has it for local and new clients); the procured WhatsApp provider's adapter must render options as reply buttons or lists, report taps as `replyId` and download media (`fetchMedia`); interactive messages enabled on the provider account; the site's and ads' "Chat on WhatsApp" links prefilled with the entry words (Q1); the optional templates of Q5 if follow-ups outside the window are wanted.
