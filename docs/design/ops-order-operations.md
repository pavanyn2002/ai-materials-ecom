# Ops order operations: the screens for exceptions, handovers, returns and shared trips

**Status:** built (FS-01, 2026-11-25); waits for the batch gate. Source: the screens gap audit
([screens-gap-audit.md](screens-gap-audit.md), rows TD-09, TD-11 + TD-10, TD-19, TD-24) and the
rule of 2026-11-25 that a task with a user-facing part is done only when a person can complete its
main flow in an app. The back ends are built, gated and merged:
[supplier-fulfilment.md](supplier-fulfilment.md) F7 to F10 (the exception workspace, TD-09),
[handover.md](handover.md) H1 to H6 (TD-19), [returns.md](returns.md) R2, R3, R6, R7 (TD-11) with
[goods-receiving.md](goods-receiving.md)'s shortfalls (TD-10), and
[shared-transport.md](shared-transport.md) S11 to S14 (TD-24). This note covers only their screens.

## 1. Purpose and boundary

Ops could list an order's exceptions and ask for their AI summary on the marketplace order page,
but could not take, answer or resolve one; could not see an order's handovers; could not decide a
return the supplier refused, ask a failed refund again or credit a shortfall; and could not see or
reorder a shared trip. A business could not give its sites' delivery details on the web (a person
could, for their own addresses). FS-01 adds those screens. It changes no rule: every check stays in
core-api, and the screens only read forms, call the routes as the signed-in person and say what
came back.

Out of scope: TD-10's receipt corrections and specification-approval withdrawals on the web
(FS-02), and the editing or archiving of a business site (FS-02).

## 2. Invariants

| # | Invariant |
|---|---|
| O1 | **core-api decides.** Each screen shows a step only when its rule (a pure function in `apps/ops/src/lib`) says core-api would take it, and core-api checks the permission, the city, the owner, the state and the version again. A refusal comes back as its code and is shown in words; the URL carries codes, never text. |
| O2 | **Permissions as the routes have them.** Reading needs `commerce:read`; taking, giving, answering and resolving an exception and reordering a trip need `commerce:manage`; deciding a return, asking a refund again and crediting a shortfall need `commerce:claims:resolve`. Without the permission a step is not offered, and its action refuses it (`forbidden`) before calling core-api. |
| O3 | **Only the owner answers and resolves** an exception (F8, F9); anyone who manages takes it (with a reason when someone owns it) or gives it to someone. |
| O4 | **A stale form is refused, never applied.** A trip's reorder names the version read (409 `TRIP_CHANGED`); a return decided meanwhile is 409 `RETURN_DECIDED`; a shortfall beside an open credit is 409 `RETURN_OPEN`. The shortfall's lines are read from core-api in the action, not from the form. |
| O5 | **Another city's record looks absent** (cities.md C7): the pages show 404 as core-api does. |
| O6 | **The record stands without AI.** The exception's page shows its record and history; the AI summary is asked on demand beside it (grounded-assistance.md §3.5). |

## 3. Data

None new. One field is added to a response: each return in `OrderReturnsDto` now carries
`objectionDecidedAt` (from `commerce_returns.objection_decided_at`, already stored), so Ops' screen
offers the objection's decision only while it waits (R6). No migration.

## 4. Routes used, with their permissions

| Screen | Route | Permission |
|---|---|---|
| Exception queue | `GET /admin/order-exceptions` (status, owner, escalated, kind) | `commerce:read` |
| Exception page | `GET /admin/order-exceptions/:id`; `POST …/summary` | `commerce:read` |
| Take, give, answer, resolve | `POST /admin/order-exceptions/:id/take` · `/assign` · `/respond` · `/resolve` | `commerce:manage` |
| Staff names in "Give it" | Identity `GET /admin/staff` | `staff:manage` (else the user id is typed) |
| Handovers panel | `GET /admin/seller-orders/:id/handovers` | `commerce:read` |
| Returns and credits | `GET /admin/seller-orders/:id/returns` | `commerce:read` |
| Decide, retry, credit | `POST …/returns/:returnId/decision` · `…/returns/:returnId/refund/retry` · `POST …/shortfall` | `commerce:claims:resolve` |
| Shared trips | `GET /admin/shared-trips` (status) · `/:id` | `commerce:read` |
| Reorder a trip | `POST /admin/shared-trips/:id/sequence` | `commerce:manage` |
| A business's site (web) | `GET` · `PUT /v1/orgs/:orgId/addresses/:addressId/site-facts` | `org:purchases:read` · `org:purchases:prepare` |

## 5. Events

None new. The routes' own audit rows and events stand (`commerce.order_exception.*`,
`commerce.return.*`, `commerce.shared_trip.sequenced`, `commerce.site_facts.set`).

## 6. Screens

**Ops** (English, the admin's look and its list-and-modal pattern):

- **Order exceptions** (`/marketplace/exceptions`, in the navigation and linked from Marketplace
  orders): the queue, open ones by default, filtered by state, owner (mine, nobody's), escalation
  and kind; each row its kind, order, seller, owner, next step and the deadline in force with its
  state (on track, at risk within an hour, breached). Counts: nobody owns, escalated.
- **An exception** (`/marketplace/exceptions/:id`): its record (order, seller, owner, next step and
  note, deadline, escalation, the buyer told, what was reported, the seller's failings, how it was
  resolved), the AI summary on request, the history in words, and the steps: **Take it** (a reason
  to take one over), and in dialogs **Give it** (the staff list for those who may read it, else a
  user id), **Answer** (next step, note, due time in IST) and **Resolve** (how, evidence). The order
  page's exceptions card links each exception here.
- **Handovers** on the marketplace order page: each delivery or counter pickup with its proof's
  strength (code checked, signed for, photos only), who handed it to whom, the document's last four,
  where and when, the part, photos and signature, and a dispute with a link to its exception.
- **Returns and credits** on the marketplace order page: every return and shortfall credit with
  what it waits for in words (the supplier's answer, refused for Ops, an objection, a failed
  refund), the supplier's answer and Ops' decision with their notes, the inspection and the refund
  attempts; **Decide the return** (authorise or reject, with why) and **Decide the objection**
  (authorise the refund); **Retry the refund** (not once the supplier was paid: then the page says
  to recover it); **Credit a shortfall** on a delivered order with units never arrived (each line
  up to what may be credited, and why).
- **Shared trips** (`/marketplace/trips`, in the navigation): trips by state with the pickup day,
  stops booked, vehicle and freight; **a trip** (`/marketplace/trips/:id`): its facts, its stops in
  pickup order (supplier, order, state, window, load, share, own freight) and, while no stop has
  left, **Change the order** in a dialog: each stop's place and window, sent with the version read.

**Web** (en, hi, kn): a business's site details at `/account/purchases/sites/:addressId?for=<org>`,
linked as "Site details" from each site with an address on the BOQs page. The same fields as a
person's own address (one component for both); members who only read see them fixed.

## 7. Settings

None new. The routes' settings apply as before (`ops.exceptions.*`, `commerce.returns.*`,
`commerce.shared_transport.*`, `commerce.site.*`).

## 8. Tests

- `apps/ops/test/exception-workspace.test.tsx`: the queue's filters from the URL; the steps by
  owner and permission; the deadline in force and its state; the history and escalation in words;
  each step form read or refused; the queue, record, history and dialogs rendered; the actions
  calling the right route as the staff member, and coming back with the notice, core-api's refusal,
  a bad form's code or `forbidden`.
- `apps/ops/test/order-returns.test.tsx`: which decision a return waits for (a pickup, an objection
  not yet decided), when a refund may be asked again (not paid out), the state in words, the
  decision and shortfall forms, the returns card for the claims role and a reader, the handovers
  card with a dispute, and the actions.
- `apps/ops/test/shared-trips.test.tsx`: states and rules in words, when a trip may be reordered,
  windows in order (with a property test over back-to-back and overlapping windows), the
  re-sequencing form (each place once, times, version), the parts, and the action.
- `apps/web/test/org-site-facts.test.ts`: the page's link, a refusal's code, and the save acting
  for the business.
- `services/core-api/test/commerce-returns-parts.test.ts`: the decided objection's time in the
  route's answer.
- E2E: `apps/ops/e2e/order-exceptions.spec.ts` (a failed delivery's exception found by filter,
  taken, answered and resolved; the order page's handovers panel), `order-returns.spec.ts` (a
  refused shortfall credit authorised; a shortfall credited by Ops), `shared-trips.spec.ts` (a trip
  found and reordered); `apps/web/e2e/site-facts.spec.ts` (a business's site details saved).
  `e2e/market.ts` holds the order set-up the marketplace specs share.

## 9. Decisions taken unattended

| Decision | Why |
|---|---|
| The workspace is its own page (`/marketplace/exceptions`), not a tab of the derived board | The board shows what the system finds now; the workspace shows stored exceptions with owners and deadlines. Two lists with different rows read more clearly apart, linked both ways. |
| Open exceptions by default; `status=all` shows both | Ops work the open ones; a resolved one is history. |
| "At risk" within one hour of the deadline in force | A plain constant, as the queues' SLA badges are; the response deadline is four hours by default, so an hour is a quarter of it. Not a setting until someone asks. |
| Taking is a plain button; giving, answering and resolving are dialogs | Taking has one optional field; the others are forms, and the admin's pattern puts forms in dialogs. |
| "Give it" lists staff by name only to `staff:manage` holders; others type a user id | Identity's staff list needs that permission; widening it is not this task's. core-api already accepts any user id (supplier-fulfilment.md §7 item 4). |
| Returns are shown on the order page, not a cross-order returns queue | core-api has no list of returns across orders; the exceptions `return_response` and `refund_failed` are the cross-order queue (filter by kind) and link to the order. |
| `objectionDecidedAt` added to the returns response | Without it the screen cannot tell an objection waiting from one decided whose refund is pending, and would offer a decision core-api refuses. Additive; no migration. |
| The shortfall form offers each line up to `creditable` and reads the lines again in the action | The form's own numbers are not trusted; core-api checks them again. |
| A trip is reordered with a place select and two times per stop, all in one form | Works without script and states every stop once, as S12 requires; drag-and-drop can come with the re-skin. |
| The business's site page lives under purchases (`/account/purchases/sites/:addressId?for=`) and is linked from the BOQs page's sites | That is where a business's sites and their addresses are shown; the business in the link is made the session's as its other pages do. |
| One fields component for a person's and a business's site | The same facts and checks; one place to change them. |
| A shared e2e set-up (`e2e/market.ts`), with the marketplace spec moved onto it | Four specs now make paid marketplace orders the same way. |
