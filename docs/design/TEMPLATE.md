# <Module or service> — design

Copy this file to `docs/design/<name>.md` before the module's first migration (R1 plan §6). Keep each section short; delete a section only by writing why it does not apply.

| | |
|---|---|
| **Status** | Draft v0.1, YYYY-MM-DD |
| **Plan task** | R1-NN |
| **Inputs** | PRD sections; plan decisions (T-, D-); compliance note sections; ADRs |
| **Deployable** | e.g. `services/core-api` module `<name>`, plus jobs in `services/workers` |

---

## 1. Purpose and boundary

What the module owns, in two or three sentences. Then **what it does not do**, naming the module that does. List the invariants the code enforces and tests:

| # | Invariant |
|---|---|
| I1 | |

## 2. Data model

One table per aggregate: columns, types, keys, indexes, and which columns hold PII (masked in audit and logs). Money is integer paise (`Money`); IDs are prefixed (`xyz_…`).

## 3. State machines

For each aggregate: the states, the transition table (from → to, trigger, who may do it, side effects), and what an invalid transition returns. Money-moving transitions name their idempotency key.

## 4. API

Each route: method and path, auth rule (public / authenticated / permission, org-scoped or not), request and response schemas, errors. New permissions go in the `@platform/authz` registry and onto roles.

## 5. Events

Events published (`<service>.<entity>.<action>.v1`, ids only, no PII) and events consumed (with the idempotency rule for each).

## 6. Calls to other modules and providers

Synchronous calls (through which client or module `index.ts`) and third-party providers (through which interface; what the mock does).

## 7. Failure modes

What happens when each dependency is slow or down, on duplicate requests, on concurrent edits, and on partial failure across a money movement. What alarms.

## 8. Tests

The property tests, integration tests and Playwright flows that prove the invariants and state machines, and the coverage target.

## 9. Open questions

Questions for the owner, each with the default being built against.
