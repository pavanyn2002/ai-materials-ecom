# ADR-0009: Ledger invariants enforced by the database, and maker-checker manual entries

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner; Claude Code (R0-06 slice 1) |
| **Plan / design refs** | `docs/design/payments-ledger.md` §1–§6, §11; PRD §14.3 rule 2; decisions D4, D5 |

## Context

The ledger is the book of record for money the platform does not hold (D5). Its two core invariants, every entry balances (I1) and nothing posted ever changes (I2), are too important to rest on application code alone: a bug, a script or a hurried fix must not be able to break them. Manual corrections are unavoidable, and a single person should never be able to move money on their own.

## Decision

**Database guards (migration 0001).**
- `BEFORE UPDATE OR DELETE` triggers on `journal_entries` and `postings` raise `P0001`. Corrections are new, reversing entries.
- Deferred constraint triggers on both tables check at commit that every entry has at least two postings summing to zero, raising `P0002` otherwise.
- A unique index on `journal_entries.reverses_entry_id` (migration 0002) means an entry can be reversed once.

**Application rules on top.** `postEntry` validates first, for clear errors: at least two non-zero lines summing to zero (`ENTRY_UNBALANCED`, `ENTRY_INVALID`), known active accounts (`ACCOUNT_UNKNOWN`, `ACCOUNT_INACTIVE`), and party rules per account (`PARTY_REQUIRED`, `PARTY_NOT_ALLOWED`). Amounts are signed bigint paise (debit positive). Every entry carries a unique idempotency key and a hash of its content: a replay returns the original entry, and a replay with different content is refused (`IDEMPOTENCY_MISMATCH`). Each posting emits `payments.entry.posted.v1` through the outbox.

**Chart as code.** The D4 chart (17 accounts, including TDS 194-O, GST TCS by component and output GST under s.9(5)) is a versioned constant, seeded by `db:migrate`; seeding adds missing accounts and never changes existing ones. Balances are read in each account's normal direction, for an account and optional party, as of any time.

**Maker-checker manual entries.** Finance staff propose adjustments, tax remittances, write-offs or reversals; a different staff member approves, and only then is the entry posted (`MAKER_CHECKER` otherwise). A reversal mirrors the original postings exactly and is refused if the entry is already reversed or a reversal is pending (`ALREADY_REVERSED`). Proposals are validated when made; decisions are audited.

## Verification

13 tests: chart seeding; balanced posting with normal-direction balances; unbalanced and one-line entries refused by code; the database refusing an unbalanced commit (`P0002`) and any update or delete (`P0001`); idempotent replay and content mismatch; party and account rules; balances as of a time; a property test over random balanced entries keeping the trial balance at zero; maker-checker approval, self-approval refused, rejection with a note, a single reversal; permissions.

## Consequences

- No code path, including a future bug, can post an unbalanced entry or edit history; a deliberate migration would be needed to change that, and it would be reviewed.
- `TRUNCATE` bypasses row triggers, which keeps test resets simple; production roles have no reason to truncate ledger tables, and R0-15 can revoke `TRUNCATE` from the service role.
- Event type names use the `payments.` prefix (`payments.entry.posted.v1`) so routing by service prefix works; the design's `ledger.entry.posted` names are updated accordingly.
