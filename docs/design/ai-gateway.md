# AI gateway — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-18: built (R2-01); §10 lists what the review changed |
| **Plan task** | R2-01 |
| **Inputs** | PRD §10 (AI assists save typing, never decide; labelled), §13.1 (label AI-generated text), §14.1 (AI Gateway: provider routing, prompts, quotas, safety, logging), §14.3 rule 6; R2 plan U2, §5.1, D24; ADR-0024; ADR-0017 (security baseline); `compliance.md` (DPDP: purpose limitation, minimisation) |
| **Deployable** | `packages/ai` (`@platform/ai`); a core-api module `ai` (settings, quotas, the call log, Ops routes); an Ops screen; a label in `@brand/ui` |

---

## 1. Purpose and boundary

One place through which every AI call is made. A feature (a quote draft, a ticket summary, a listing's attributes) declares a **prompt**: its purpose, version, instructions, how its input becomes the request, and the schema its output must match. The gateway checks the purpose is switched on and the organisation is within its daily quota, removes personal data from the input, calls the provider, validates the output, logs the call without its content, and returns either a **draft** or a reason there is none. The caller always has a manual path: a gateway answer of "no draft" never blocks a person's work.

It does **not**:
- store drafts: the feature that asked keeps the accepted result with its `ai_generated` mark (its own table);
- decide anything: a draft is shown to a person who accepts, edits or discards it (§5.1 of the R2 plan);
- hold prompts' wording in the database: prompts are code, versioned, reviewed like code;
- embed images or transcribe speech: those are their own provider interfaces (R2-12, R2-32).

| # | Invariant |
|---|---|
| G1 | A call happens only if its purpose is enabled and the organisation's count for the purpose today (IST) is below the purpose's daily quota; the count is taken atomically, so concurrent calls never exceed it |
| G2 | Text sent to a provider has phone numbers (mobiles in their usual groupings, landlines with STD codes, with +91), email addresses, PAN, GSTINs and Aadhaar numbers (the shape and its Verhoeff check) replaced by placeholders, and the names the caller lists replaced by `[name]` (whole in any spacing, and each word of 3+ letters); prices after ₹, Rs or INR, measurements and years stay. Two five-digit figures side by side read as a mobile and are replaced: privacy wins. A test runs every registered prompt's sample input through the request builder and finds none |
| G3 | A result is returned only if it parses as JSON and validates against the prompt's schema; anything else is `invalid_output`, logged, and no draft |
| G4 | The call log holds the purpose, prompt version, model, provider, organisation, actor, outcome, token counts and latency, never the input or output |
| G5 | Every draft carries `aiGenerated: true`, the model and the prompt version, so the feature can store and label it |
| G6 | Provider failures, refusals, timeouts, a prompt that cannot build its input, and quota or switch refusals are answers, not exceptions: the caller gets `{ ok: false, reason }`. A call log that cannot be written is reported to the service log and the answer stands. A call that reached no model (provider down, input not built) gives its quota unit back; one that timed out or was aborted keeps it, since the model may have answered and billed it after the wait (R2-70, AI-1) |

## 2. Data model

core-api, schema `core_api`:

**`ai_purpose_settings`** (one row per purpose that Ops changed; absent means the prompt's defaults): `purpose` (key), `enabled`, `daily_quota` (calls per organisation per IST day, 0–100,000), `updated_by`, `updated_at`, `version`.

**`ai_quota_usage`**: `purpose`, `org_key` (the organisation's id, or `user:<id>` for a person without one, or `staff`), `day` (IST date), `used`; key (`purpose`, `org_key`, `day`). Rows older than 35 days are deleted by the daily sweep.

**`ai_calls`** (`aic_…`): `purpose`, `prompt_version`, `provider`, `model`, `org_key`, `actor_ref` (user or staff id), `outcome` (`ok`, `invalid_output`, `refused`, `failed`, `quota`, `disabled`), `input_tokens`, `output_tokens`, `latency_ms`, `created_at`. No personal data beyond the actor's id. Kept 180 days.

## 3. State machines

None: settings are configuration (audited), the quota is a counter and the log is append-only.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/admin/ai/purposes` | `ai:read`, staff | Every registered purpose with its effective settings (default or Ops'), its description, model and prompt version, and today's and the last 7 days' calls by outcome |
| `PUT /v1/admin/ai/purposes/{purpose}` | `ai:manage`, staff | `{ enabled, dailyQuota, version? }`; audited `ai.purpose.updated` with before and after; 404 for an unknown purpose; 409 `STALE` on a version mismatch |

New permissions `ai:read` and `ai:manage`; the admin role gets both, Ops gets `ai:read`. Features call the gateway in process through the `ai` module's index; there is no public AI route.

## 5. Events

None in R2-01. Usage reaches the KPI pipeline later through the call log (R2-69).

## 6. Calls to other modules and providers

**`AiProvider`** (in `@platform/ai`): `complete({ model, system, content, jsonSchema, maxTokens, effort })` → `{ text, stopReason, inputTokens, outputTokens }`.

| Adapter | When | Notes |
|---|---|---|
| `mockAiProvider` | Local and CI unless configured otherwise | Deterministic: each prompt supplies a `mock(input)` that builds a plausible output from its input, so e2e tests can assert on drafts; fault injection (fail, refuse, invalid output) for tests |
| `anthropicAiProvider` | `AI_PROVIDER=anthropic` with `ANTHROPIC_API_KEY` | `@anthropic-ai/sdk`; model `claude-opus-5-5`; structured output through `output_config.format` (JSON schema from the prompt's Zod schema); the server-side refusal fallback (`fallbacks: "default"`) on |
| `bedrockAiProvider` | `AI_PROVIDER=bedrock` in AWS (D24) | `@anthropic-ai/bedrock-sdk`'s Mantle client in `ap-south-1`, IAM credentials from the task role, model `anthropic.claude-opus-5-5`; a refusal is the answer `refused` (no fallback model on Bedrock) |

All prompts use Claude Opus 5.5 with an effort per prompt (`low` for summaries, `medium` or `high` for drafts); thinking is the model's default (adaptive). A call times out after 60 seconds with one retry.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Provider down, slow or rate-limited | `failed` after the timeout and one retry; logged; the feature shows its manual path |
| The model refuses | `refused`; logged; no draft |
| Output not JSON or not matching the schema | `invalid_output`; logged; no draft (G3) |
| Quota reached | `quota` before any call; the counter is not taken for a refused purpose |
| A purpose switched off in Ops | `disabled` at once, without a deploy |
| Prompt injection in user text or images | User content goes in labelled blocks after the instructions, which say it is data; the output schema leaves no room for instructions to act on; nothing the model writes is executed or sent without a person |
| The quota row races | `insert … on conflict do update … where used < quota returning` takes one unit or none |

## 8. Tests

`@platform/ai` unit tests: redaction (G2) over each registered prompt's sample; schema conversion; the gateway with the mock (disabled, quota, refused, invalid output, failed, ok) and with a fake Anthropic client (request shape: model, effort, JSON schema, no personal data; refusal mapping). core-api integration: concurrent quota consumption against Postgres (G1), the admin routes with authz and audit, the log written without content (G4). Ops Playwright: an admin switches a purpose off and sets a quota.

## 9a. Hardening (from the review)

- People's text inside a labelled block has `<`, `>` and `&` turned into entities, so it cannot close its block or forge another; the shared rules say everything in the user turn is data.
- Output schemas cannot hold records (`z.record`): a closed schema could only hold them empty, so a prompt with one is refused at start. Fields named like schema keywords (`pattern`, `minimum`) are kept.
- With the server-side fallback, the call log counts every model that ran (`usage.iterations`).
- Without a provider (`AI_PROVIDER=off`) Ops' screen shows each purpose "Unavailable here".
- Two first saves of a purpose's settings at once answer one of them `STALE` (409), never 500.

## 9. Open questions

| # | Question | Default built against |
|---|---|---|
| Q1 | Provider in production (D24) | Bedrock in `ap-south-1`; the Anthropic adapter is ready if Bedrock lacks a feature |
| Q2 | Default quotas | Per prompt, set with each feature (e.g. 50 quote drafts per vendor a day) |
| Q3 | Who may change AI settings | Admins (`ai:manage`); Ops can see them (`ai:read`) |
