# ADR-0024: R2 architecture decisions

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-18 |
| **Deciders** | Product owner (asked for R2 and R3 to be built before deploying; chose D20 and D21); Claude Code (R2-00) |
| **Plan / design refs** | `R2_IMPLEMENTATION_PLAN.md` §2 (U1–U12), §3; `R3_IMPLEMENTATION_PLAN.md`; PRD §10, §14.1, §18; `PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md` §2.9, §5.4, §5.5, D11, D12 |

## Context

R2 adds AI assists, promotions, points and referrals, credit through partners, offline point-of-sale billing, a seller API and about twenty features across the apps. Several of them touch money in new ways (discounts someone other than the customer pays for, partner-funded payments, sample-fee refunds) or send data to new providers (AI models, embeddings, transcription). These decisions settle the shared shape before any R2 module is written, as ADR-0022 did for R1. This record keeps the decisions of the Materials product; those of the other product (bank escrow for projects, the contractor's toolkit, project work items) are left out.

## Decision

**U1. New domains are core-api modules:** `growth`, `aftersales` and `pos`. Promotions join `pricing`; samples and RFQs join `commerce`. No new deployable.

**U2. One AI gateway, `@platform/ai`,** used by core-api and workers:
- a provider interface with a deterministic mock (local and CI), and Claude adapters: Amazon Bedrock in `ap-south-1` in production, or the Anthropic API;
- versioned prompts, each with an output schema the result must validate against;
- personal data redacted before any call; quotas per organisation and purpose; a usage log without raw personal data; a kill switch per purpose.

Every AI result is a draft: stored with its model, prompt version and `ai_generated`, labelled in the UI, and used only after a person accepts it.

**U3. Visual search uses image embeddings** from an `ImageEmbeddings` provider (+ mock), stored in OpenSearch's k-NN field and rebuilt like the rest of the index. Query photos are not kept.

**U4. R2 promotions are {Brand}-funded.** The seller's invoice and share stay at the offer price; Payments records {Brand}'s contribution to the order's intent. Customer paid + contribution = order total. Seller-funded promotions wait for R3 (W6).

**U5. Points, referral rewards and the sample fee never become money.** Points and rewards are discount entitlements in Growth; the sample fee is refunded to source on a qualifying order (D12).

**U6. Credit and EMI come only from regulated partners.** EMI and pay-later are the PA's methods; trade credit goes through a `LendingPartner` interface (+ mock) where the lender pays the intent and repayment runs between borrower and lender.

**U8. The POS works offline** with IndexedDB queues and idempotent writes; POS devices draw blocks of invoice numbers so offline bills stay gap-free.

**U9. Sellers call the API with credentials from Identity** (client credentials scoped to their organisation); webhooks are HMAC-signed and sent through the outbox.

**U10. The visualiser renders in the browser** from tileable product textures at their real size on preset room scenes.

**U12. Ops gets a dark theme** from the existing tokens.

## Alternatives considered

| Option | Why not |
|---|---|
| An AI service (a new deployable) | No measured reason yet; a package keeps one policy for redaction, quotas and labelling without a network hop |
| Calling the Anthropic API from each module | Redaction, quotas and labelling would be written several times and drift |
| Seller-funded promotions first | Changes the seller's invoice and 194-O gross on day one; {Brand}-funded ones keep the seller's money untouched while promotions are proven |
| Points as a balance in the ledger | Stored value under the PPI Directions (compliance §5.5) |
| {Brand}'s own credit limits for trade buyers | Lending from its own books needs an NBFC licence (compliance §2.9) |
| A separate POS app | The tablet POS shares Seller Hub's sign-in, catalogue and stock; a route group in the same app is enough |
| Server-side visualiser rendering | GPU cost and latency for something a browser canvas does well |

## Consequences

- Promotions (R2-03) are early on R2's path: samples, points, referrals and no-cost EMI all use its contribution leg.
- Every AI feature carries a redaction test and a schema test; the AI gateway's mock must behave deterministically so e2e tests can assert on drafts.
- Partner-dependent flows (lending, embeddings, transcription) ship behind mocks and switch on by configuration once procurement signs.
- Revisit U4 when R3's seller-funded promotions land (W6), and U2's provider choice if Bedrock lacks a model feature R2 needs.
