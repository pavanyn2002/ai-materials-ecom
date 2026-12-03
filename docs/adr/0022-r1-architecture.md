# ADR-0022: R1 architecture decisions

| | |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-10-13 |
| **Deciders** | Product owner (accepted the R1 plan's decisions and §3 defaults); Claude Code (R1-00) |
| **Plan / design refs** | `R1_IMPLEMENTATION_PLAN.md` §2 (T1–T12), §3; PRD §14, §16, §17; `PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md` §5 |

## Context

R1 adds about ten business domains, new apps and several third-party providers onto the R0 platform. Each domain could have become a new service and could have priced, taxed and stored files its own way. These decisions settle the shared shape once, before any R1 module is written. This record describes them for the Materials product: the store, sellers, delivery and trade buying. The other product's domains, app and journeys (projects, quotes and contracts, the Pro app, field inspections) were removed from this product and are left out here.

## Decision

**T1. New domains are modules in `core-api`** behind their `index.ts`, under R0's boundary lint:
- CRM;
- Catalogue;
- Pricing;
- Commerce;
- Seller Network;
- Logistics;
- Support;
- Scheduling;
- Documents & Media.

`search` is the only new deployable. A module becomes a service only for a measured reason: scale, security or ownership.

**T2. Search is OpenSearch.** It is fed by an idempotent indexer that consumes catalogue and offer events, and the index can be rebuilt from Catalogue's export. Product and price pages never read prices from search.

**T3. One pricing module computes every amount** a customer or seller sees:
- offer price, trade tier, fees and commission;
- GST, TCS (s.52), TDS (194-O, including the ₹5 lakh threshold) and the 9(5) path.

Carts and orders store its result as a **price snapshot**: the inputs, the breakdown and `pricing_version`. A placed order is never repriced; a change makes a new version.

**T4. One checkout creates one order, split into seller shipments.** There is one payment intent per order. Each seller's share is a held transfer, released 7 days after delivery unless a return or claim is open (D14). There is no COD (D15).

**T5. Media goes straight to S3 through presigned URLs**, with a purpose, a size limit and a type. Image variants are made by a `workers` job, which strips EXIF location. Private media is read through short-lived signed URLs after an access check.

**T6. Every PDF is rendered by one `workers` job** with headless Chromium, from templates: invoices, statements and packing slips. Each is stored with a content hash.

**T7. Every third-party provider sits behind an interface with a mock adapter**, as `PaymentProvider` does: GST/KYC verification, logistics, WhatsApp/SMS, voice and maps. CI and local development never call a real provider.

**T8. The apps are Next.js 15 App Router on `@brand/ui`.**
- `web` renders public pages on the server, with caching.
- `web` is an installable PWA.

**T9. Customers, trade buyers and sellers sign in with R0's OTP** and switch organisation through R0 memberships.

**T10. Content uses Payload CMS, self-hosted**, in its own schema.

**T11. KPI dashboards use Metabase** over the analytics lake (Athena in AWS; the JSONL sink locally). Redshift is considered only if Athena's cost or speed fails.

**T12. Tax is computed by Pricing and posted by the ledger.** 194-O, s.52 TCS and 9(5) GST are never computed in a spreadsheet.

**Working model (owner, 2026-10-13).** Everything is built and verified on the local stack. New infrastructure gets a local container (OpenSearch, Payload, Metabase, LocalStack S3). The owner does all AWS work, CI/CD setup and deploys after the whole project passes locally.

## Alternatives considered

| Option | Why not |
|---|---|
| A service per domain from the start | Ten more deployables, network hops and contract surfaces before any of them has a reason to scale separately (PRD §14.2) |
| Pricing inside each domain (cart, order, payout) | The same tax rule would be written several times, and the compliance edge cases (threshold crossing, 9(5)) would drift apart |
| Postgres full-text search instead of OpenSearch | Typo tolerance, synonyms and facets at catalogue scale are what the PRD asks for (§5.1); OpenSearch is the PRD's stated choice |
| Uploads through the API | API memory and bandwidth would be spent on file bytes, and private media would pass through more code |
| Calling providers' sandboxes from CI | Flaky and rate-limited, and they need credentials in CI |

## Consequences

- Every R1 module gets a design page (`docs/design/TEMPLATE.md`) before its first migration.
- Pricing is on the critical path: carts, orders, payouts and invoices all wait for it (R1-02).
- `core-api` grows large. The boundary lint and module `index.ts` rule keep it splittable, and a split needs an ADR.
- Provider choices stay open until procurement signs, without blocking code; the mock adapters must pass the same contract tests the real ones will.
