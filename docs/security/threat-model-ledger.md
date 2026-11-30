# Threat model: Payments & Ledger (STRIDE)

| | |
|---|---|
| **Scope** | `services/payments`: journal, holds, intents, refunds, releases, payouts, sub-merchants, webhooks, settlement import, reconciliation |
| **Date** | 2026-10-13 (R0-15) |
| **Refs** | `docs/design/payments-ledger.md`; ADR-0009 to ADR-0012; `PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md` |

## Assets and trust boundaries

**Assets**
- The journal: the book of record for money {Brand} does not hold.
- Settlement instructions to the payment aggregator (PA).
- Sub-merchant KYC, which is passed to the PA and not stored beyond the last four digits.
- Webhook secrets and PA API keys.

**Boundaries**
1. The PA's webhooks reach Payments over the public internet.
2. Payments calls the PA API.
3. Services (Projects, Commerce, Vendor Network) and Finance staff call Payments.
4. Payments reaches Postgres through the `payments_rw` role.
5. Payments publishes to the event bus.

## Threats and responses

| STRIDE | Threat | Response in R0 | Residual / next |
|---|---|---|---|
| **S**poofing | A forged webhook ("payment captured") | Signature verified before parsing (HMAC; constant-time compare); unknown or invalid signatures rejected with 401 and not stored; events stored with a unique id so a replay is a no-op (ADR-0010, ADR-0012) | Rotate webhook secrets with the PA (runbook, R0-11) |
| S | A service releasing a hold it should not | `payments:hold:release` held only by the core-api client; no staff release route (removed in R1-52); a release must pay the payee its auto-release was scheduled for (`PAYEE_MISMATCH`), and is refused while any dispute is open | Done (R1-52) |
| **T**ampering | Editing or deleting journal entries | Database triggers make postings and entries immutable and every entry sum to zero; corrections are reversals, once each (ADR-0009) | — |
| T | Releasing more than is held, or releasing twice | Row lock on the hold; one breakdown per hold; release only `amount − refunded`; refused while disputed, mismatched or refunding (ADR-0011) | — |
| T | Wrong tax or commission | The ledger checks arithmetic (F2/F3) and the 194-O ceiling against locked year totals; rates come from Pricing (R1) | Pricing's own controls (R1) |
| **R**epudiation | "Finance never approved that write-off" | Maker-checker manual entries (`approved_by ≠ created_by`); a write-off must name its approved F11 entry; audit rows on every mutation | — |
| **I**nformation disclosure | KYC or bank details leaking | Sent to the PA only; only `bankLast4` stored; logs redact `pan`, `accountNumber`, `ifsc`; analytics carries amounts and ids only | — |
| I | A customer reading another customer's hold | Owner check returns 404 for others' ids (ADR-0010) | — |
| **D**enial of service | Webhook floods | Body size limited to 256 KB; signature checked before any database write; WAF rate rules (R0-11) | — |
| D | PA outage blocking refunds or payouts | Instructions persist and are retried by sweeps; payouts fail visibly after 3 attempts (event, alarm) | — |
| **E**levation of privilege | Posting arbitrary journal entries | `POST` journal entries limited to manual kinds with maker-checker; services cannot post F9–F11 | — |
| E | Platform drifting into holding customer money (regulatory) | No stored-value account exists (D12); every hold is an instruction to the PA; daily reconciliation against the PA's report (I4, ADR-0012) | PA must hold funds until release (procurement, R0-11) |

## Checks that keep this true

- Payments' 82 tests: invariants, idempotency, the refund, release and payout state machines, webhook signature and replay, reconciliation breaks.
- The nightly reconciliation run: I1, I4 and I7 breaks, with an alarm on trial-balance failure.
- `pnpm authz:coverage`, and gitleaks on every commit and push.
