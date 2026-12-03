# ADR-0007: core-api modules and the Templates module

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-08) |
| **Plan / design refs** | `R0_IMPLEMENTATION_PLAN.md` §4, §5.6, R0-08; PRD §10, §14.2; `docs/design/communications.md` §3 |

## Context

core-api is one deployable holding many domain modules (templates now; CRM, catalogue, pricing, commerce, sellers and others in R1). The plan requires strict module boundaries so a module can later move to its own deployable mechanically. Templates are the first module; Communications needs published message templates.

## Decision

**Module structure.** Each module lives in `services/core-api/src/modules/<name>/` with `schema.ts`, `service.ts`, `routes.ts` and a public `index.ts`. ESLint classifies modules as `core-module` elements; the `boundaries/dependencies` rule allows importing a module only when the imported file is its `index.ts` (`fileInternalPath`), from core-api's app or from another module. (The plugin's separate `entry-point` rule was used first and replaced because it is deprecated.) Verified with fixtures: a deep import from another module and from the app both fail; imports through `index.ts` pass.

**One schema for core-api.** core-api uses the `core_api` schema and role `core_api_rw`. Module tables keep plain, distinct names (`templates`, `template_versions`) and are touched only by their module. Splitting a module out later means `ALTER TABLE … SET SCHEMA` plus its own role. Per-module schemas were rejected because drizzle-kit emits `CREATE SCHEMA` without `IF NOT EXISTS`, which the service role cannot run (ADR-0003).

**Templates model.** `templates` (type, key unique per owner, owner kind `platform | org | user` with `owner_id` empty for the platform, latest and published version) and `template_versions` (content and variables schema as JSON, `draft | published`). A version is editable while it is a draft and immutable once published; saving a published template starts a new draft; old versions keep rendering. All ten PRD §10 types are registered; `message` has a content schema and a renderer, the others accept any JSON object until R1 defines them.

**Validation when written.** Content is checked against its type's schema, the variables schema must be valid JSON Schema, and every message channel must compile. Rendering validates variables against the version's schema (`VARIABLES_INVALID`, 422).

**Rendering package.** `@platform/templating` (browser-safe, so Ops can preview) wraps Handlebars with strict variables, `knownHelpersOnly` with only `if`, `unless`, `each`, `money` and `date` (Indian rupee formatting, India time), no partials and no prototype access, plus Ajv for JSON Schema. Email bodies are HTML-escaped; SMS, WhatsApp and push are not.

**Events and feed.** Publishing emits `templates.version.published.v1` with the content and variables schema, so Communications keeps a read model without calling back; unpublishing emits `templates.template.unpublished.v1`. `GET /internal/templates/published?type=` lets a service with `templates:read` bootstrap.

**Scopes and permissions.** `/v1/platform/templates` for staff (`templates:read | manage | publish`) and `/v1/orgs/:orgId/templates` for organisations (`org:templates:read | manage`, org-scoped). Personal templates use the same model and get routes when R1 needs them.

**Seeds.** `pnpm seed:templates` creates and publishes the eleven R0 platform message templates (OTP for sign-in, contact verification and step-up; invitation; new sign-in; hold held, released and refunded; payout settled and failed; reconciliation break). Existing keys are never overwritten. Every seed carries an example that the tests render.

**Modules in this product.** core-api runs 33 modules here. Materials: ads, boards, commerce, listings, logistics, pos, rentals, rooms, sellerapi. Shared: ai, automations, breaches, cities, crm, customise, gst, languages, media, network, pricing, privacy, providers, reviews, scheduling, settings, statement, support, takedowns, templates. Shared with features per product: aftersales, catalogue, financing, growth. The modules of Projects, the platform's other product, were removed from this product; their folders keep only their table definitions, so every table stays in `core_api` (`docs/design/editions.md` E3). The structure above holds for every module.

## Consequences

- Communications (R0-07) renders from its read model with the same package Templates uses.
- R1 templates such as the BOQ add a content schema and a renderer each; storage, versioning, ownership and routes already exist.
- Template content is not PII, so carrying it in events is acceptable; very large future templates may need a reference instead of inline content.
