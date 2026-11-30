# Grounded assistance: substitutions, offer explanations, catalogue drafts, search and exception summaries

PRODUCT_PLAN.md, task TD-20 (2026-11-18). Builds on [ai-gateway.md](ai-gateway.md) (the one place a
model is called: switch, quota, redaction, schema, log, G1 to G6), the shared `ai` module's
number check (`checkNumbers` in `services/core-api/src/modules/ai/number-check.ts`: a summary is
shown only when every number in it is in the data), [alternatives.md](alternatives.md)
(interchangeable products of one spec group, A1, A2), [boq.md](boq.md) (TD-02: a BOQ's rows and
their matches), [rfqs.md](rfqs.md) §10 (TD-03: the BOQ-linked comparison of bids),
[goods-receiving.md](goods-receiving.md) R9 (TD-10: a specification approval and what a substitute
does to it), [invoice-matching.md](invoice-matching.md) (TD-15: findings, reviewed extraction),
[listing-extraction.md](listing-extraction.md) and [supplier-fulfilment.md](supplier-fulfilment.md)
(TD-09: Ops' order exceptions). Acceptance criteria:
[procurement-roadmap.md](procurement-roadmap.md), TD-20 and its 2026-11-01 addition.

## 1. Purpose and boundary

Five places where a person reads many records to decide one thing: whether another tile can stand
in for the one the BOQ names, why one supplier's bid is dearer, what a brochure says about a
product, which filters a sentence means, and what happened to an order that is now an exception.
TD-20 adds an **assistant's note** in each. The note is written by a model from records the
platform already holds and the reader may already see; every sentence of it names the records it
rests on; the screen shows it as a draft beside those records, never instead of them.

"Grounded" is the rule, enforced by code and not by the prompt's good behaviour:

| # | Invariant |
|---|---|
| A1 | **Records only.** The model is given facts built by the server from stored records (catalogue attributes, offers, BOQ rows, bids, receipts, match findings, exceptions and their events), each with a key (`f1`, `f2`, …). It is given no text other than those facts, and never a platform id (the gateway removes them; keys stand in). A fact may quote words a person or a catalogue wrote (a title, an attribute's value, a buyer's line, a carrier's note): they are quoted as data, one line, their double quotes written as single ones so they cannot close the quotation, and the gateway removes phone numbers, emails and identity numbers from them. A person's name written inside such words is not recognised and can reach the provider (§9) |
| A2 | **Every sentence cites.** A note is a list of points; each point names one to six fact keys. A key that was not given, or a point with none, rejects the whole note (`ungrounded`) |
| A3 | **No new number.** Every number a point writes is written in the facts it cites, in digits (`checkNumbers`: no words for numbers, no "lakh", no percentages worked out). Else the whole note is rejected. The point is checked and shown in one plain form (compatibility forms folded, invisible characters removed). The check is of the figure, not of what it is said about: a point may write a cited figure against the wrong thing, which is why the screen shows each point's cited facts beneath it (§9) |
| A4 | **No judgment the platform cannot make.** A point that claims equivalence, suitability, authenticity, certification, a guarantee or a recommendation is rejected (a closed word list with its negations, failing closed; an exception's summary also may not say whose fault it is or what must be done). Words a point quotes whole from a cited fact are the record's and are not judged. AI cannot verify authenticity, approve a technical substitution, certify quality, alter a rate agreement or finalise a stock movement |
| A5 | **Untrusted output.** The model's answer is held to its schema by the gateway (G3) and then to A2 to A4 by the feature. A rejected note is logged by its call id and reason, never its text, and the screen keeps the plain view |
| A6 | **Never acts.** An assist route writes nothing but the gateway's call log. Price, stock, orders, bids, money and the BOQ change only through the routes a person already uses, with that person's authorisation, and those routes take no text from the model |
| A7 | **Degrades to the plain view.** Each capability has a deterministic view that needs no model (the differences table, the comparison, the typed form, the filters, the exception's events). Switched off, out of quota, refused, failed or rejected: `{ draft: null, reason }`, always 200, and the plain view stands (G6) |
| A8 | **The reader's own records.** The facts are read through the same access checks as the plain view (a BOQ's `withAccess`, an RFQ's `ofAccess`, Ops' permissions); a note never widens what its reader may see |
| A9 | **Labelled and attributable.** A note carries `aiGenerated`, the model, the prompt version and the call id, and is labelled "Drafted by AI" where shown (G5). Where a person's decision followed a note (a substitution approved), the record keeps the call |
| A10 | **Each capability has its own switch**, per buying business where a business uses it (`party:<org id>`), beside Ops' switch and daily quota per purpose at the gateway (G1) |

It does **not**: rank or recommend an offer; decide a substitution (the buyer does, §3.1); decide a
technical equivalence (TD-10's specification approval is the business's own judgment, R9); change
the buy box, the comparison's arithmetic or the matching's findings (deterministic rules stay
authoritative); translate notes (English first: a note is written in English; the screens around
it are in en, hi and kn); keep a note (it is not stored; asking again writes it again).

**Already there (TD-01 audit: partial), reused and not rebuilt:** the AI gateway, its mock and its
Ops screen; spec-group alternatives and the cart's swap (`alternatives.ts`); the BOQ's AI match,
labelled until confirmed; listing extraction drafts; the RFQ comparison; the storefront search with
its applied filters and stock; Ops' exceptions workspace; the number check (`summary-numbers.ts`).
What the audit found missing and TD-20 adds: a substitution approval tied to a BOQ row and its
specification, and explanations of offers and exceptions.

## 2. The shared kernel

`commerce/grounded-rules.ts` (pure): a `Fact` (`key`, `text`, `source`), the output every note
prompt shares (`points: [{ text, cites }]`), and `checkGrounded(output, facts)` (A2 to A4).
`source` is what the screen links: `{ kind, id, label, at }` with kinds `variant`, `offer`,
`boq_row`, `spec_approval`, `rfq_bid`, `rfq_line`, `order`, `shipment`, `payment`, `receipt`,
`return`, `match_finding`, `exception`, `assumption` (an assumption has no id: it states what the
figures leave out, such as freight not yet priced). `commerce/grounded.ts`: `note(prompt, facts,
caller)` calls the gateway, checks the answer, and returns the points with their citations
resolved to sources, or the reason there is none (`ungrounded` beside the gateway's reasons, and
`nothing_to_explain` when there are no facts).

Seller names never reach the model: bids and offers are named "Supplier A", "Supplier B" in the
facts; the citation's `label` carries the real name back
to the reader, who may already see it.

## 3. The five capabilities, in the roadmap's order

### 3.1 Substitutions (a buyer's BOQ row)

A BOQ row matched to a product can be offered **substitutes**: the products Catalogue calls
interchangeable with it (one spec group, A1) that are offered now at the buyer's place and the
row's quantity (alternatives.md A2, its price band and count). The plain view is a table of
**differences**, worked out by rule from the two variants' attributes and their winning offers:

| Difference | From |
|---|---|
| `attribute:<key>` | each catalogue attribute whose value differs, or that one side does not state ("not stated": missing evidence is said, never filled) |
| `brand` | the products' brands |
| `pack` | the box's or roll's coverage, or the pack's litres, when they differ |
| `unit` | the selling unit (alternatives are already held to the same unit; kept as a check) |
| `price` | each side's unit price before GST, from its winning offer, dated by the offer's last change |
| `delivery` | each side's delivery days |

**The buyer approves a substitution**; nothing substitutes by itself. Approving names the
substitute and the difference keys the buyer acknowledged. The server works the differences out
again at the request, and saves only if the BOQ is unchanged under its lock since (`BOQ_CHANGED`;
an offer or a setting changed in that instant is not seen): the substitute must still be one
(`NOT_A_SUBSTITUTE`), and every
**material** difference in force now must be acknowledged, else 409 `DIFFERENCES_CHANGED` with
the differences as they now stand (so a price or attribute that changed since the buyer looked is
seen before it is accepted). Then, in one transaction, the row's product becomes the substitute
(as the buyer's own choice: source `buyer`, confirmed, quantity converted again unless the buyer
gave their own) and a
**substitution record** is kept: who, when, from and to, the differences as acknowledged, and the
AI call when a note was shown.

A row with a **specification approval** (TD-10) for its current product is shown as such, and the
fact is given to the note. Per business: `warn` (default) lets the buyer substitute after
acknowledging `spec_approval` as a material difference, and TD-10 then holds the bulk until the
substitute is approved (R9, its own setting); `block` refuses with 409 `SPEC_APPROVED`, here and
when the row's product is changed by the row's own fix (`PUT /v1/boqs/{id}/rows/{rowNo}`), so the
block cannot be gone round. The other controls (the switch, the acknowledgements, the record) are
the substitutes page's: choosing a product for a row directly stays the buyer's plain choice.

The note (`substitution_note`) explains the differences in plain words, each point citing the
difference facts. It may not say a substitute is equivalent or suitable (A4).

### 3.2 Offer explanations (the RFQ comparison)

The plain view is TD-03's comparison: per line, each supplier's bid with its version, when it was
last changed, its validity, price, GST, delivery date, stock freshness and whether it can be
chosen. The note (`offer_explanation`) explains where bids differ and what the figures assume
(freight is not in them until a combination is priced; an expired bid cannot be chosen; stock not
counted recently is said to be so; a line a supplier did not answer is said to be unanswered).
Each point cites dated bids. It never says which to choose.

### 3.3 Catalogue drafts (a seller's product proposal)

Listing extraction already answers each attribute with `raw`, the words as the material writes
them, maps the value onto the category's schema and refuses what does not fit (E2); Seller Hub
shows that evidence beside each value. One gap let an unsupported value through: an attribute the
model gave with no `raw` was offered like the others. TD-20's rule: **an attribute without its
evidence is left blank**. It is listed under "Not used" with the reason `no_evidence` (the guess
is shown there so the seller knows what was dropped, never as a value to keep; a guess carrying
contact details is not shown back), and when the attribute is required it is asked of the seller
as missing. The rule has its own switch, `listings.extraction.require_evidence`. The names
(title, brand, model) have no `raw` in the prompt's schema and are unchanged: the seller edits
them, labelled as drafted.

### 3.4 Search (the storefront)

The storefront already shows the filters applied and each result's stock; both stay Search's.
TD-20 adds, on the search page, a sentence box for signed-in shoppers ("matt grey floor tiles
under 80 in stock"). core-api builds a **vocabulary** from what the catalogue has now: its live
categories (in the storefront's order, up to a setting), each category's facets that have listed
choices, the brands with the most products on sale, and the dispatch windows in force; each
under a short key. The model answers keys and, for a price or a window, a figure. The answer is
held to the vocabulary and the sentence (`search-draft-rules.ts`), part by part:

| Part | Kept only when |
|---|---|
| category | its key was offered |
| a facet's choice | the facet is the chosen category's and the choice is one it lists |
| brand | its key was offered |
| minimum or maximum price | the sentence writes that figure (a range the wrong way round is put right) |
| dispatch window | it is one the storefront offers and the sentence writes it |
| in stock | the sentence asks for stock or availability |
| words searched | every word is the shopper's own; else the sentence itself is searched |

What is not kept is dropped and counted (`dropped`), never guessed. The draft is shown as filters
in words, labelled as AI's, with one link, "Search with these filters", to the category's or the
search page with exactly those filters; nothing is applied until the shopper follows it, and the
page it opens shows the filters Search actually applied and each result's stock. A draft that
filters nothing answers `nothing_drafted`. The sentence is English (Q4).

### 3.5 Exception summaries (Ops' order exceptions)

The plain view is the exception's own record (supplier-fulfilment.md F7 to F10), which Ops' order
page now lists: what it is, since when, the next step and its deadlines, whether the buyer was
told, the carrier's or supplier's note. The summary (`exception_summary`) is written from that
record as dated facts (`exception-facts.ts`): the order's state and promised date, the exception,
its shipment, its deadlines and escalation, its owner and next step, the buyer's notice, each
entry of its history, and its resolution. Nobody is named (an actor is "staff", "the system" or a
side); times are written as Ops read them (IST). It may not say who is at fault or what to do
(A4). It is for staff who may read the exception (`commerce:read`; another city's looks absent).

## 4. Data

One table, migration `0195_boq_substitutions` (written by hand, chained on `batch/13`'s 0191; the
lane rechains at the batch).

**`commerce_boq_substitutions`** (`bsb_…`): a buyer's approved substitution of a BOQ row's
product. Append-only (the code only inserts); goes with its BOQ.

| Column | Notes |
|---|---|
| `boq_id`, `row_no` | the BOQ (cascade) and the row's stable number (B8) |
| `from_variant_id`, `to_variant_id` | the product replaced and its substitute |
| `city`, `pincode`, `quantity` | the place and quantity the offers were judged at |
| `differences` (jsonb) | every difference as the server worked it out at approval: key, kind, label, from, to, material |
| `acknowledged` (text[]) | the keys the buyer acknowledged (a superset of the material ones) |
| `spec_approval_id` | the row's specification approval then in force, when there was one |
| `ai_call_id`, `ai_model`, `ai_prompt_version` | the note the buyer was shown, when one was (A9); checked against the call log (the same person, this row and the product it then had, the last day) |
| `approved_by`, `approved_at` | who and when: personal data (an id), exported and erased with the BOQ |

Personal data: the row holds a person's id and nothing they wrote. It is exported with their BOQs
(`boq_substitutions`) and deleted with them (cascade); a business's BOQ and its substitutions stay
the business's (B11).

## 5. API

| Route | Auth | |
|---|---|---|
| `GET /v1/boqs/{id}/rows/{rowNo}/substitutes?city=&pincode=` | the BOQ's readers | The row's product, its substitutes with their differences, the row's specification approval, the substitutions approved for it; `enabled: false` and no substitutes when the business switched it off. 409 `ROW_NOT_MATCHED` |
| `POST /v1/boqs/{id}/rows/{rowNo}/substitutes/note` `{ city, pincode? }` | the BOQ's readers; per person per hour | The note over that view, or `{ draft: null, reason }`. Writes nothing (A6) |
| `POST /v1/boqs/{id}/rows/{rowNo}/substitution` `{ variantId, city, pincode?, acknowledged, aiCallId? }` | those who prepare the BOQ | Approves (§3.1). 409 `DIFFERENCES_CHANGED` (with `differences`), `SPEC_APPROVED`, `ROW_NOT_MATCHED`; 422 `NOT_A_SUBSTITUTE`, `AI_CALL_UNKNOWN`; 403 `SUBSTITUTIONS_OFF` |
| `POST /v1/rfqs/{id}/comparison/note` | the RFQ's readers; per person per hour | The note over the comparison (§3.2) |
| `POST /v1/catalogue/search-draft` `{ sentence }` | signed-in people; per person per hour | The filters drafted from the sentence (§3.4), or `{ draft: null, reason }` (`nothing_drafted` beside the gateway's reasons). Searches and writes nothing |
| `POST /admin/order-exceptions/{id}/summary` | `commerce:read`, staff; per person per hour | The summary of the exception's record (§3.5), or `{ draft: null, reason }`. Writes nothing |

No new permission: each route is held to the permission of the plain view it explains.

## 6. Settings

Every choice is a setting with a shipped default, per buying business where a business uses it
(`party:<org id>`), each for the owner to confirm.

| Key | Default | |
|---|---|---|
| `commerce.substitutions.enabled` | on | The substitutes view and approval on BOQ rows |
| `commerce.substitutions.material` | `attribute`, `brand`, `pack`, `unit`, `spec_approval` | The kinds of difference a buyer must acknowledge; `price` and `delivery` can be added |
| `commerce.substitutions.spec_approved` | `warn` | `warn` or `block` for a row whose product has an approved specification |
| `commerce.assist.substitution_notes` | on | The AI note on substitutes |
| `commerce.assist.offer_explanations` | on | The AI note on an RFQ comparison |
| `commerce.assist.exception_summaries` | on | The AI summary of an order exception, for Ops |
| `commerce.assist.note_points` | 6 | The most points a note may have |
| `commerce.assist.notes_per_hour` | 30 | Notes one person may ask for an hour |
| `listings.extraction.require_evidence` | on | A drafted attribute without its evidence is left blank (§3.3) |
| `catalogue.search_draft.enabled` | on | Search filters drafted from a sentence (§3.4) |
| `catalogue.search_draft.max_categories` | 80 | Live categories a draft may choose from |
| `catalogue.search_draft.max_brands` | 60 | Brands a draft may choose from |
| `catalogue.search_draft.per_hour` | 30 | Drafts one person may ask for an hour |

The gateway's own switch and daily quota per purpose (`substitution_note`, `offer_explanation`,
`search_filters_draft`, `exception_summary`, and `listing_extract` as before), with
`ai.purposes.<purpose>.effort` and `.max_tokens`, come with each prompt. The price
band and the count of alternatives are alternatives.md's existing settings.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| The model is off, out of quota, down, refuses or answers outside the schema | `{ draft: null, reason }`; the plain view stands (A7) |
| The note cites nothing, an unknown key, a number not in its facts, or makes a forbidden claim | `ungrounded`; logged by call id and reason; the plain view stands (A5) |
| An attribute's value or a seller's words carry instructions | They are data inside a labelled block (the gateway's rule); the output schema has no field that acts, and the citations and number checks reject what was not in the facts |
| A substitute's price, stock or attributes changed between looking and approving | The differences are worked out again under the lock; an unacknowledged material one answers `DIFFERENCES_CHANGED`; one no longer offered answers `NOT_A_SUBSTITUTE` |
| Two people approve substitutes for one row at once | The BOQ's row lock orders them; the second is judged against the row as the first left it (its product changed, so its substitute is judged anew) |
| `aiCallId` not a note this person was drafted for this row | 422 `AI_CALL_UNKNOWN`; nothing kept |

## 8. Tests

Pure: `grounded-rules.test.ts` (citations, numbers, forbidden claims; a substitute's differences,
missing values said, what must be acknowledged; a comparison's facts), `listing-rules.test.ts`
(no evidence, left blank), `search-drafts.test.ts` (each part kept or dropped). Integration:
`substitutions.test.ts` (the plain view without AI; a grounded note with its sources; scripted
model answers rejected; switched off per business and at the gateway; nothing written by a note;
approval changing only the BOQ row and keeping the record; `DIFFERENCES_CHANGED`,
`NOT_A_SUBSTITUTE`, `AI_CALL_UNKNOWN`; another buyer's BOQ absent; export and erasure),
`offer-explanations.test.ts`, `search-drafts.test.ts` (over HTTP), and the exception summary in
`supplier-fulfilment.test.ts`. The redaction test (G2, `ai-assists.test.ts`) covers each new
prompt's sample. Web: `assist.test.tsx`, `search-draft.test.tsx`; Ops: `order-exceptions.test.ts`.

## 9. Built, left, and for the owner

| Capability | Built | Left |
|---|---|---|
| 3.1 Substitutions | core-api (view, note, approval, record, migration 0195), web page and link from each matched BOQ row (en, hi, kn) | a substitution is not offered from the cart or the RFQ; the seller is not told; no e2e test |
| 3.2 Offer explanations | core-api note over TD-03's comparison, web panel on the RFQ page | catalogue offers beside bids are TD-03's own remainder; a bid's offer is dated by the bid's last change, not the stock count's date (the comparison has only its freshness) |
| 3.3 Catalogue drafts | `no_evidence` in core-api, its switch, Seller Hub's words | evidence is "the model gave the words it read", not checked against the file's text (a PDF's or photo's text is not read by the server); names have no evidence field |
| 3.4 Search | core-api draft route, web box on the search page (en, hi, kn) | signed-in shoppers only; English sentences; number facets (a typed thickness) are not drafted; not on category pages |
| 3.5 Exception summaries | core-api summary route, the order's exceptions and the summary panel on Ops' order page | Ops still has no screen to work an exception (take, answer, resolve: TD-09's API); buyers and suppliers have no summary; payment and shipment events beyond the exception's own record are not facts yet |

**For the owner** (each a setting's default, changeable without a release):

| # | Question | Default built against |
|---|---|---|
| Q1 | Which differences must a buyer acknowledge before substituting | Attributes, brand, pack, unit and an approved specification; price and delivery are shown and not required |
| Q2 | May a row with an approved specification be substituted | Yes, after acknowledging it (`warn`); TD-10 then holds the bulk until the substitute is approved |
| Q3 | Who approves a substitution in a business | Anyone who may prepare its BOQs; a second approver would be TD-05's approval process, not built here |
| Q4 | Notes in Hindi and Kannada | English only; the screens around a note are translated |
| Q6 | Who may have search filters drafted | Signed-in shoppers (each has a daily quota); visitors use the search box |
| Q7 | Which words a note may never use | A closed list in code (`FORBIDDEN_CLAIMS`): equivalent, suitable, recommend, genuine, certified, better, safe and the like; a note using one is not shown. A setting was not made of it: loosening it is a product decision to review, not an Ops switch |
| Q5 | The privacy notice | It should say that an AI writes notes from the buyer's own BOQ rows, bids and orders, with names and contact details removed (as boq.md Q9 asks for PDFs) |

**Known limits of the checks** (review, 2026-11-19; none is a setting):

- A3 checks that a figure is in a cited fact, not that it is said of the right thing; A4 is a word
  list, so a judgment in words outside it passes. Both screens therefore show the note as a draft
  with its cited facts, never in place of the records.
- Names of people inside quoted words (a carrier's note saying whom to call) are not removed
  before the model is called: the prompts have no list of names to give the gateway. Phone
  numbers, emails and ids are removed.
- An exception's history entry leaves out ids, who it passed between and lengths; other detail
  values are quoted as written.
- A search draft may take any figure the sentence writes as a price ("600x600 tiles under 80"
  may draft 600); the shopper sees the filter in words before following the link.
- The search vocabulary is read from the catalogue at each draft (30 an hour a person); it is not
  cached.
