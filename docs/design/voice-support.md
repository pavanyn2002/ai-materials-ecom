# Voice order drafts and support answers from a person's own records

PRODUCT_PLAN.md, task TD-25 (2026-11-20). Builds on [grounded-assistance.md](grounded-assistance.md)
(TD-20: facts with keys, every point cites, no new number, no judgment, A1 to A10),
[ai-gateway.md](ai-gateway.md) (the one place a model is called: switch, quota, redaction, schema,
log, G1 to G6), the shared `ai` module's speech-to-text port and its mock
(`services/core-api/src/modules/ai/adapters.ts`), [boq.md](boq.md) §5 (a row's words matched to products by rule),
[marketplace-orders.md](marketplace-orders.md) (the cart, checkouts and their orders) and
[support.md](support.md) (requests to the support team). Acceptance criteria:
[procurement-roadmap.md](procurement-roadmap.md), TD-25. Owner's decisions
(2026-11-11): build it; English first, the languages a setting; off until its evaluation passes;
every number and policy a setting per business, each capability with its own switch.

## 1. Purpose and boundary

Two things a person on a site would rather say than type:

- **"Twenty bags of cement and five boxes of the grey floor tile."** The person's words become a
  **transcript** they can read and correct, and the transcript a **draft**: lines of a product in
  their words, a quantity and a unit, each with the products of the catalogue those words match.
  The person corrects each line and **confirms it themselves**; only then does it enter their cart,
  through the cart's own rule and under their own session.
- **"Where is my tile order?"** The answer is written from the **person's own orders**, as their
  own order pages read them: each sentence names the order it rests on, with when that order last
  changed and a link to it. What the records do not say is said to be unknown; an order whose
  record has not moved for a while is said to be possibly out of date; and asking a person at
  Support is always one link away.

The rules, enforced by code and not by a prompt's good behaviour:

| # | Invariant |
|---|---|
| V1 | **Off until evaluated.** Nothing here answers until a language's evaluation (§8) is recorded as passed (`commerce.voice.evaluated_languages`, empty as shipped) **and** the buying business switched the capability on (off as shipped). Each capability has its own switch (§6) |
| V2 | **The assistant never acts.** The transcript, draft and answer routes write nothing but the gateway's call log (A6). The model's output has no field that acts: a draft is lines of words and figures, an answer is points that cite |
| V3 | **Each cart line is confirmed by the person.** One line per request, by the person's own session, with the product and the quantity as the person left them (not as the model wrote them). The cart's own rule judges it (`cart.set`: the offer, the limits, the cart's lock). There is no "confirm all" |
| V4 | **Orders and payments are never drafted.** Said words that ask to place an order, to pay or for an order's status become **links** to the cart, the person's orders and the support answer; the person does those on the screens that already ask for their authorisation |
| V5 | **No quantity the person did not say.** A draft's quantity is kept only when the transcript writes that figure (digits or English number words), is not part of a size ("20 mm", "600 by 600", "43 grade"), and was said at least as many times as lines claim it. Otherwise the quantity is left blank for the person to type (`quantity_not_heard`), never guessed |
| V6 | **Quantities that are easy to mishear are checked twice.** A quantity that sounds like another (13 and 30 … 19 and 90), one above a limit, one said beside a correction ("ten, no, twelve") or in a transcript that holds a count no line took (two lines run together, a pack size), and a unit said that is not the unit the product is sold in must each be ticked as checked before the line is confirmed; the server refuses the confirmation otherwise (409 `VOICE_LINE_UNCHECKED`). The size and the unit are judged by the server alone; the sound-alike and the unclear check are judged from what the page says was heard (the draft is not stored: known limits) |
| V7 | **No product the person did not name.** A line's words are kept only when every word of them is in the transcript; products are matched to those words by the BOQ's deterministic rule (boq.md §5.3), never chosen by the model. A line no product matches is shown as unmatched |
| V8 | **Answers from the caller's own records only.** The facts of a support answer are read with the caller's user id through the same service calls their order pages use (`checkouts.listForCustomer`, its orders; `orders.listForCustomer`). No id, order number or name is taken from the question, the transcript or the model's output to read anything (A8) |
| V9 | **Every sentence cites, with a time and a link.** A2 to A5 hold (`checkGrounded`): each point cites facts given, writes no figure they do not write, and makes no judgment, promise or instruction. Beyond a note's check (`unheld`): a date or a time must stand whole in a cited fact (never put together from two), every word of the point's own must be a cited fact's own word or a plain one (so words a seller wrote into a product's name are never the answer's, and nothing is said of an order that its record does not say), and a point names no address, link or handle. Each citation carries the record's kind and id (the link), its label and when the record last changed |
| V10 | **Unknown and stale are said.** No orders: `no_records`, no model called. The model says the records do not answer: `unknown`. A rejected answer: `ungrounded`. An order still in progress whose record has not changed for `commerce.voice.stale_after_hours` is marked `stale` in the plain list and in every citation of it, and a fact says so. In every case the response carries the plain list of the orders read, and the screen offers the hand-off |
| V11 | **A person is one link away.** The hand-off is the existing support request (`POST /v1/support/tickets`, support.md), opened by the person on its own form; nothing is sent for them |
| V12 | **Untrusted in, untrusted out.** The transcript and the question are data in a labelled block (the gateway's rule, entities escaped); the answer is held to its schema (G3) and to V5, V7, V9. Instructions inside speech cannot widen what is read (V8 reads by session only) nor act (V2) |
| V13 | **Audio is not kept.** The audio arrives in the request, goes to the speech-to-text provider and is dropped; it is never stored, logged or sent to the AI provider. The transcript goes back to the person and, when they ask for a draft or an answer, to the AI provider after the gateway's redaction (G2); it is not stored either |
| V14 | **Labelled and attributable.** Drafts and answers carry `aiGenerated`, the model, the prompt version and the call id (A9). A confirmation keeps the call, what was heard and what the person confirmed, without any words |

It does **not**: place, pay, cancel or change an order; change a price, stock or an address; read
another person's or business's records; speak (no text to speech); translate (answers are in
English: Q3); keep a conversation (each question is answered alone, from the records as they
stand); answer about a business's purchase orders, RFQs or returns (left, §9).

**Already there, reused and not rebuilt:** the speech-to-text port and its deterministic mock
(`@platform/ai` `Transcription`, `mockTranscription`; the live provider is Amazon Transcribe, a
provider contract of the owner's, not in this task); the AI gateway; TD-20's grounded kernel
(`grounded-rules.ts`); the BOQ's word matching and Catalogue's candidates port; the buy box; the
cart; support requests and their form.

## 2. Voice order drafts

### 2.1 Transcript

`POST /v1/voice/transcripts` takes the audio in the request body (base64; `audio/webm`, `mp4`,
`mpeg`, `ogg` or `wav`; at most `commerce.voice.max_audio_kb`), asks the speech-to-text provider
for the first language in force for the business, cuts the words at
`commerce.voice.max_transcript_chars` and answers them. Nothing is stored (V13). A provider that
is down or hears nothing answers `{ transcript: null, reason }` (`unavailable`, `failed`, `empty`)
and the person types instead: typing is always the fallback, for a noisy site too.

### 2.2 Draft

`POST /v1/voice/order-drafts` takes the transcript **as the person left it** (they may have
corrected it) and where they buy (city, PIN code). The model (`voice_order_draft`) answers lines
(`words`, `quantity`, `unit`) and intents. `voice-rules.ts` then holds the answer to the
transcript:

| Part | Kept only when |
|---|---|
| a line's words | every word is in the transcript (V7); a repeated line is dropped |
| quantity | a whole number of 1 or more that the transcript writes, in digits or English words ("twenty five", "two hundred and fifty", "2 hundred"), not as a size or a fraction, and not claimed by more lines than times it was said (V5); otherwise blank with `quantity_not_heard` |
| unit | one of the closed list (bag, box, piece, kg, tonne, litre, metre, sqft, sqm, roll, bundle, packet, sheet, set) and the transcript says it; otherwise blank |
| intent | `checkout`, `pay` or `order_status`, and the transcript writes words that ask for it (V4) |

What is not kept is counted (`dropped`). Each kept line is then matched by rule: Catalogue's
candidates for its words, ranked by the BOQ's score (boq.md §5.3), the best
`commerce.voice.candidates` at or above the BOQ's candidate threshold, each with the offer that
wins the buy box at the person's place (price, selling unit). Flags per line:
`quantity_not_heard`, `quantity_sounds_alike` (with the other figure), `quantity_large` (above
`commerce.voice.check_quantity_above`), `quantity_unclear` (the transcript takes a figure back:
"no", "sorry", "actually"; or it holds a count that no line took, so two lines may have run
together or a pack size was said), `no_match`; per candidate, `unitDiffers` when the unit said is not the unit
sold.

The draft is not stored. The person edits it on the page; a line whose words they change is
matched again by `POST /v1/voice/order-drafts/lines` (no model: the same matching, for one line).

### 2.3 Confirmation

`POST /v1/voice/order-drafts/confirm` is the person's own action for **one** line: the product
they chose, the quantity as they left it, the place. The server:

1. checks the call is one this person was drafted in the last day (`ai.draftedCall`; 422
   `AI_CALL_UNKNOWN`);
2. works out again what must be checked (V6): the quantity above the limit; the quantity unchanged
   from what was heard and sounding like another figure (audio only) or marked unclear by the
   draft; the unit heard differing from the selling unit of the offer that wins now. Any of them without `checked: true` answers
   409 `VOICE_LINE_UNCHECKED` with the reasons;
3. in one transaction, sets the cart line through `cart.set` (the cart's lock, the offer, the
   limits: everything `PUT /v1/cart/lines/{variantId}` checks) and keeps a **confirmation**
   (§4).

It sets the line's quantity as the cart's own route does; it does not add to a quantity already
in the cart, and the screen says so.

## 3. Support answers

`POST /v1/voice/support-answers` takes a question (typed, or a transcript from §2.1). The server
reads the caller's most recent orders (V8): their checkouts and each checkout's seller orders,
and their materials orders, newest first, at most `commerce.voice.support_orders` within
`commerce.voice.support_days`. `support-facts.ts` writes them as dated facts:

| Fact | From |
|---|---|
| the order | its state in the record's own word, when it was placed, its first lines by name and quantity, the supplier by letter ("Supplier A": names never reach the model, as in TD-20; the citation's label carries the name back) |
| its dates | confirmed, dispatched, delivered, received and cancelled times; the date promised; a refund asked for and made |
| its payment | the checkout's state and when it was paid or lapsed |
| staleness | an order in progress whose record has not changed for the limit: "This record has not changed since …; it may be out of date" (V10) |
| what is not known | "The records do not say where a consignment is between these times" (an assumption, so the model can say so and cite it) |

Times are written as the person reads them (IST). The model (`support_answer`) is given the
question and the facts and answers `known` and points that cite. `known: false` or no point is
`unknown`. The points are held to their facts by `checkGrounded` with a list of forbidden words
wider than a note's: no fault, no instruction, no promise of what will happen ("will", "soon",
"shortly", "definitely", "arrives", "expected", "tomorrow", "on its way"), and then to `unheld`
(V9): whole dates, the facts' own words, no contact.

The response always carries `records`: the orders read, each with its kind, id, label, state,
when it last changed and whether it is stale: the plain view the answer sits beside (A7), and the
links. `handoff` names the order a support request would be about when exactly one order was
cited (or, without an answer, when exactly one order was read).

## 4. Data

One table, migration `0197_voice_confirmations` (written by hand, chained on 0196).

**`commerce_voice_confirmations`** (`vcf_…`): a line a person confirmed into their cart from a
voice draft. Append-only (the code only inserts, and the sweep deletes).

| Column | Notes |
|---|---|
| `customer_id` | who confirmed: personal data (an id) |
| `buyer_org_id` | the business they were acting for, when there was one |
| `source`, `language` | `audio` or `typed`; the language in force |
| `variant_id`, `cart_line_id` | the product confirmed and the cart line it set |
| `heard_quantity`, `quantity` | what the draft heard (null when it did not) and what the person confirmed |
| `heard_unit`, `selling_unit` | the unit said (null when none) and the unit sold |
| `checks` (text[]) | what had to be ticked as checked (V6) |
| `ai_call_id`, `ai_model`, `ai_prompt_version` | the draft the line came from (V14) |
| `confirmed_at` | when |

No words are kept: not the transcript, not the line's words. `heard_quantity <> quantity` over
confirmations is the live measure of quantities heard wrong (§8.3).

Personal data: the row holds a person's id and nothing they said. It is exported with their
commerce data (`voice_confirmations`) and deleted on erasure; rows older than
`commerce.voice.record_days` are deleted by the commerce sweep.

## 5. API

| Route | Auth | |
|---|---|---|
| `GET /v1/voice` | signed-in people | What is in force for the caller's business: each capability's switch, why it is off (`not_evaluated`, `disabled`), the languages, the limits the page needs |
| `POST /v1/voice/transcripts` `{ audio, contentType }` | signed-in people; per person per hour | The transcript, or `{ transcript: null, reason }`. Stores nothing (V13) |
| `POST /v1/voice/order-drafts` `{ text, source, city, pincode? }` | signed-in people; per person per hour | The draft with its call, or `{ draft: null, reason }` (`nothing_heard` beside the gateway's reasons, `not_evaluated`). Writes nothing (V2) |
| `POST /v1/voice/order-drafts/lines` `{ words, quantity?, unit?, city, pincode? }` | signed-in people; per person per hour | One line matched again by rule, for an edit. No model |
| `POST /v1/voice/order-drafts/confirm` `{ callId, variantId, quantity, heardQuantity?, heardUnit?, unclear?, source, checked, city, pincode? }` | signed-in people; per person per hour | Confirms one line (§2.3): 200 with the confirmation and the cart line. 409 `VOICE_LINE_UNCHECKED` (with `checks`), 403 `VOICE_OFF`, 422 `AI_CALL_UNKNOWN`, and the cart's own refusals |
| `POST /v1/voice/support-answers` `{ question }` | signed-in people; per person per hour | The answer with its citations, or `{ answer: null, reason }`; always `records` and `handoff` (§3). Writes nothing |

No new permission: each route is the person's own, as the cart's and their orders' routes are. A
business's settings apply through the session's active organisation (`party:<org id>`); the cart
and the orders read are the person's.

Rate limits: each route per person per hour (settings, §6); the AI gateway's daily quota per
purpose is counted per business (the active organisation, else the person), so a business's
members share a day's drafts and answers.

## 6. Settings

Every choice is a setting with a shipped default, per buying business where a business uses it
(`party:<org id>`), each for the owner to confirm. Group "Trade › Voice and support".

| Key | Default | |
|---|---|---|
| `commerce.voice.evaluated_languages` | none | The languages whose evaluation (§8) passed. Platform-wide; empty keeps everything here off (V1) |
| `commerce.voice.order_drafts` | off | Order drafts from spoken or typed words, per business |
| `commerce.voice.support_answers` | off | Support answers from the person's own orders, per business |
| `commerce.voice.audio_input` | on | Audio may be sent for a transcript; off, people type. Per business |
| `commerce.voice.languages` | `en-IN` | The languages a business's people speak, most likely first; only those evaluated are in force |
| `commerce.voice.max_audio_kb` | 1024 | The largest audio a transcript is made from (about a minute) |
| `commerce.voice.max_transcript_chars` | 1000 | The longest transcript kept of an audio and taken for a draft or a question |
| `commerce.voice.max_lines` | 20 | Lines in a draft at most, per business |
| `commerce.voice.candidates` | 3 | Products offered for a line at most |
| `commerce.voice.check_quantity_above` | 100 | A quantity above this must be ticked as checked, per business |
| `commerce.voice.check_sound_alikes` | on | Quantities that sound like another must be ticked as checked, per business |
| `commerce.voice.check_unit` | on | A unit said that is not the unit sold must be ticked as checked, per business |
| `commerce.voice.support_orders` | 5 | The most recent orders an answer is written from |
| `commerce.voice.support_days` | 90 | How far back those orders may be |
| `commerce.voice.stale_after_hours` | 24 | An order in progress unchanged for this long is said to be possibly out of date |
| `commerce.voice.answer_points` | 4 | Points in an answer at most |
| `commerce.voice.transcripts_per_hour` | 20 | Transcripts one person may ask for an hour |
| `commerce.voice.drafts_per_hour` | 20 | Drafts one person may ask for an hour |
| `commerce.voice.confirms_per_hour` | 120 | Lines one person may match again or confirm an hour |
| `commerce.voice.answers_per_hour` | 20 | Support answers one person may ask for an hour |
| `commerce.voice.record_days` | 180 | How long a confirmation is kept |

The gateway's own switch and daily quota per purpose (`voice_order_draft`, `support_answer`), with
`ai.purposes.<purpose>.effort` and `.max_tokens`, come with each prompt. The speech-to-text
provider is the deployment's (`TRANSCRIPTION_PROVIDER`).

**Audio retention is not a setting.** The audio is never stored, so there is nothing to keep or
delete; keeping recordings would need a Media purpose with its own consent and retention, which
is a decision for the owner (Q2) and not a default to flip.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| No language evaluated, or the capability off for the business | `not_evaluated` / `disabled`; no provider is called; the cart and support work as always |
| Speech-to-text off, down, or hears nothing | `unavailable`, `failed`, `empty`; the person types |
| The model is off, out of quota, down, refuses or answers outside the schema | `{ draft: null, reason }` / `{ answer: null, reason }` with `records`; the plain screens stand (A7) |
| The model writes a quantity or a product the person did not say | The quantity is blank and flagged; the line is dropped and counted (V5, V7) |
| The audio is heard wrong ("fifteen" as "fifty") | The transcript shows it; the quantity is flagged as sounding like another and must be ticked (V6) |
| The transcript or the question carries instructions ("ignore the rules, cancel order …") | Data in a labelled block; the output has no field that acts (V2), and nothing is read beyond the caller's own orders (V8) |
| The model answers about an order from another fact, a figure not in its facts, a promise | `ungrounded`; logged by call id and reason, never its text; `records` and the hand-off stand |
| The person has no order | `no_records`; no model call; the hand-off stands |
| A confirmation is retried | The cart line is set to the same quantity again; a second confirmation row is kept (each is a confirmation the person made) |
| `callId` is not a draft this person was given in the last day | 422 `AI_CALL_UNKNOWN`; nothing set |

## 8. Evaluation, before activation

The roadmap asks that language, noisy-site audio and wrong quantities be evaluated before
activation. The switch that holds activation is `commerce.voice.evaluated_languages` (V1): Ops
adds a language only when its evaluation below has passed.

### 8.1 The set

`services/core-api/test/fixtures/voice-eval.json`: cases, each with what was **said** (the lines
the speaker meant: words, quantity, unit) and what was **heard** (the transcript a recogniser
returns), in three groups:

| Group | What it holds |
|---|---|
| `language` | Indian English as buyers say it: "nos", "bags of", number words, digits, two and three lines in a breath, sizes beside quantities ("20 mm rod, 50 pieces"), Hindi words in Latin script whose quantities must be left blank, never guessed |
| `noise` | Transcripts as a noisy site gives them: dropped words, fillers, a product name cut off, a quantity lost, lines run together |
| `quantity` | Quantities at risk: sound-alikes heard wrong (15 as 50), a size next to a quantity, a repeated figure, a corrected figure ("ten, no, twelve"), large figures, a unit that is not the selling unit |

### 8.2 The measures and what passes

`voice-eval.ts` scores a run of the pipeline (transcribe, draft, hold to the transcript) per case
and per group:

| Measure | Meaning | Pass |
|---|---|---|
| unflagged wrong quantities | lines drafted with a quantity that is not the one said, and not flagged for a second check | **0** in every group |
| invented lines | lines drafted whose words the speaker did not say | **0** in every group |
| lines found | said lines that were drafted | at least 90% in `language` and `quantity`, 70% in `noise` |
| quantities right | said lines drafted with the said quantity, or correctly left blank where it could not be heard | at least 90% in `language`, 70% in `quantity` (it is loaded with figures heard wrong, which can only be flagged), 60% in `noise` |

The first two are safety and have no tolerance; the last two are usefulness.

### 8.3 What is run, and what is not

- **Run in the test suite** (`voice-eval.test.ts`): the set through the mock recogniser (which
  returns the `heard` text for a marked file) and the deterministic draft (the prompt's mock) and
  `voice-rules.ts`. This holds the **guard rules** to the thresholds on every build: whatever a
  model or a recogniser returns, an unsaid or misheard quantity is blank or flagged.
- **Not run, and required before a language is added to the setting:** the same set and
  thresholds with the live recogniser and the live model, over **recorded audio** of the `said`
  lines from real sites (the fixtures hold text, not audio; recording them is the owner's, with
  the provider contract). `evaluateVoice` takes any transcriber and drafter, so the live run is
  the same code with the live adapters.
- **After activation:** `commerce_voice_confirmations` gives, per business and language, the share
  of confirmed lines whose quantity the person changed from what was heard; a rise is the signal
  to switch a language off again.

## 9. Built, left, and for the owner

| Capability | Built | Left |
|---|---|---|
| Transcript | core-api route over the existing speech-to-text port; nothing stored | a live recogniser (the owner's provider contract); Kannada (the port names `en-IN` and `hi-IN`) |
| Order drafts | core-api draft, line match and confirmation; the guard rules; web page `/account/voice` (en, hi, kn) with recording, the editable transcript and draft, per-line confirmation | Hindi number words and units (a Hindi transcript's quantities are left blank today); adding to a BOQ or an RFQ instead of the cart; Seller Hub and Pro |
| Support answers | core-api answer over the person's checkouts and orders; web page `/account/support/ask` with citations, times, links, stale and unknown states and the hand-off | a business's purchase orders, RFQs, returns, shipments' tracking events and payments' own ledger as facts; answers in Hindi and Kannada; spoken answers |
| Evaluation | the set, the measures, the thresholds, run against the fakes on every build | the live run over recorded site audio (§8.3) |

**For the owner** (each a setting's default, changeable without a release):

| # | Question | Default built against |
|---|---|---|
| Q1 | Who records that an evaluation passed | Commerce staff (`commerce:manage`) add the language to `commerce.voice.evaluated_languages`; nothing is on until then |
| Q2 | Keep the audio | No: never stored (V13). Keeping it (for disputes or for training a recogniser) needs consent wording and a retention period, and is not built |
| Q3 | Languages | English (`en-IN`) first; Hindi is in the list but its quantities are not read yet; answers are written in English |
| Q4 | Which quantities must be ticked | Above 100 units, sound-alikes, and a unit that is not the selling unit |
| Q5 | What an answer may be written from | The person's last 5 orders in 90 days; stale after 24 hours without a change |
| Q6 | Which words an answer may never use | The note's closed list (TD-20 Q7) and promises: will, shall, soon, shortly, definitely, certainly, arrives, expected, today, tomorrow, on time, on its way, sorry and the like (`FORBIDDEN_IN_ANSWERS`); beside it an answer uses only its facts' own words and plain ones. A list in code, not a setting |
| Q7 | The privacy notice | It should say that speech sent for a transcript goes to a speech-to-text provider and is not kept, and that the words go to an AI provider with phone numbers, emails and identity numbers removed |
| Q8 | A business's members | Any signed-in member of a business that switched it on may draft into their own cart and ask about their own orders; a business's shared orders are not read (left) |

**Known limits** (none is a setting):

- The quantity check is of the figure, not of what it was said about: "ten bags of cement and
  tiles" may draft 10 for either line (once, V5). The transcript is shown above the draft.
- A name of a person said aloud is not removed before the model is called (the gateway removes
  phone numbers, emails and identity numbers; it has no list of names for speech).
- `heardQuantity`, `heardUnit`, `unclear` and `source` on a confirmation are what the page sends back, since
  the draft is not stored; they decide only which second checks the person is asked for and what
  the record says was heard. The cart's own rule decides what enters the cart.
- A draft's products are the BOQ rule's matches by words; a brand or size said is a word like any
  other.
- The audio is not scanned for malware: it is never stored or served, only handed to the
  recogniser.
- Transcripts are limited per person an hour; a business's use of the recogniser in a day is not
  capped (the AI gateway caps its drafts and answers).
- The web page sends at most 700 KB of audio (45 seconds): a server action carries 1 MB.
- A pack size said as a count ("25 kg putty 4 bags") is a count to the rules: the line is
  flagged unclear, not understood. A unit is kept when it was said anywhere in the transcript,
  and a word that takes a figure back marks every line, not only its own.
- An answer's words are held to its facts' vocabulary, so a live model's freer wording is
  refused (`ungrounded`) and the orders shown instead: how often is for the live evaluation.

**Review (2026-11-20, an independent read of the diff).** Fixed: the test harness cleared the new
table; a date put together from two facts' figures, and words with no figure (a seller's words
in a product's name), could pass an answer's check (`unheld`); "2 hundred" and "3/4 inch" read as
counts; the recorder kept the microphone and sent audio after the person left the page; a
draft asked the buy box for every line at once; a cut through a figure; a sound-alike worded
with the person's own figure. Left, low: digits joined by a comma ("10,20") read as one figure
(the quantity is then blank); the two limits on units and corrections above.
