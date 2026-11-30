# Need-by scheduling, order-by dates and procurement alerts

**Status:** built (plan TD-23, P0 slice, 2026-11-10); waits for the batch gate. Source: the
[direct-procurement roadmap](procurement-roadmap.md) row TD-23 and its pain-point extension
(owner, 2026-11-01), the [TD-01 audit](procurement-journey-audit.md) §3 and §4 (owner's
decisions, 2026-11-08), [purchasing.md](purchasing.md) P1–P2 and [boq.md](boq.md) B11.

## 1. Purpose and boundary

A contractor's materials must be on site when the work needs them. Today a business's BOQ says
what to buy, not when; nothing tells the purchaser that a row must be ordered today to arrive in
time. TD-23 records when each row of a business's BOQ is needed on site, works back the date to
order it by from the seller's lead time and disclosed buffers, shows each row's risk and next
action, and alerts the business when a row is overdue, at risk or has no known lead time.

Deterministic: no AI, no budgets (TD-14), no forecasting (TD-22). Planned demand is not reserved
stock: a need-by date holds nothing and a stock count is never a reservation (offers.md §3.1).
Money, orders and stock keep their owners.

## 2. Decisions

| # | Decision |
|---|---|
| N1 | **A business's BOQ only, by the BOQ's access rule (B11).** The business's members (`org:purchases:read`, active organisation) read its schedule; members who prepare (`org:purchases:prepare`: owners, purchasers) set it; anyone else is told the BOQ does not exist (404). A person's own BOQ has no schedule (409 `SCHEDULE_FOR_BUSINESS`). The schedule names the **city** the goods go to; each row may carry a **need-by date** (an IST calendar date from today to two years ahead) and its **responsible purchaser** (the member who set the date). |
| N2 | **Order-by date worked back in working days.** `order-by = need-by − (approval + lead + transit + unloading + inspection)` working days (Logistics' working week and holidays, `logistics.promise.working_days`). The lead time is the seller's lead days on the **buy box's winner** for the row's variant at the schedule's city, for every unit the BOQ's open rows of that variant would buy; transit is the city rule's (0 within a city). Approval, unloading and inspection are settings (owner to confirm). Every part is shown to the buyer, with the offer read and its stock freshness (TD-08: confirmed, stale or unconfirmed, and the IST date counted). |
| N3 | **What a row says today.** Bought in a paid order for the business: `done`; left out: `not_needed`; no date: `no_date` (set one); no product chosen or no seller delivering to the city: `lead_time_unknown` (review it; nothing is guessed); order-by before today: `overdue`; within `commerce.schedule.at_risk_working_days` working days (today included): `at_risk`; else `on_track`. The next action follows (`set_need_by`, `choose_product`, `find_seller`, `order_now`, `check_out` when in a cart, `order_by`). Order-by dates are worked out at each read from the offers in force, so a changed lead time, a seller gone or a row ordered is reflected at once. |
| N4 | **Alerts raised once, resolved when they end.** The sweep judges a schedule after any change, each day from `commerce.schedule.alert_hour_ist` (IST), and hourly while it has an open alert. A row `overdue`, `at_risk` or `lead_time_unknown` gets one open alert of that kind (a partial unique index: a sweep run twice, retried, or on two servers raises it once); a kind that moves (at risk to overdue) resolves the old and raises the new; an alert whose risk ended is resolved with why (`ordered`, `changed`, `cleared`, `not_needed`, `discarded`, `site_closed`). The hourly look before the day's alert hour raises nothing (a row turning overdue at midnight is told from that hour; only a member's change is judged with alerts at once), and an open alert's dates follow its row's while its risk holds, with no new message. Each judging that raised alerts publishes one `commerce.boq.schedule_alerted.v1` (counts only, no item words) in the same transaction, and Comms tells the business's **owners** (`marketplace.boq_schedule_alert`, en/hi/kn) with a link to the schedule. Open alerts stay in the workspace (the schedule page and the business's list of BOQs) whether or not a message was delivered. |
| N5 | **History kept.** Every need-by date set, moved or cleared is kept with who and when (`commerce_schedule_changes`, append-only); moving or clearing one needs a reason. An order-by date the sweep finds moved (a lead time changed, a seller gone) is kept as a system change with its working days before and after, and the schedule shows the previous date beside the new one. |
| N6 | **Quantities.** A row shows the quantity it buys (B4's cart quantity) and its buying state from the BOQ's lineage (B8): to order, in a cart, ordered (a paid order for the business), left out. A row counts once; rows of one variant share one buy-box read. |

## 3. Data model (`core_api`, migration `0174_need_by_schedules`)

- `commerce_boq_schedules`: `boq_id` (PK, cascade with the BOQ), `buyer_org_id`, `city`, `version`, `updated_by`, timestamps, `checked_at` (null after a change).
- `commerce_need_dates`: (`boq_id`, `row_no`) PK, `need_by`, `purchaser_id`, `set_at`, `planned_order_by` and `planned_days` (the last order-by judged, to explain a move).
- `commerce_schedule_changes` (`nbc_`): `kind` `need_by` | `order_by`, `before`, `after`, `reason`, `detail` (`daysBefore`, `daysAfter`), `actor_type` `user` | `system`, `actor_id`, `changed_at`. Append-only (trigger), going only with its BOQ.
- `commerce_schedule_alerts` (`sca_`): `buyer_org_id`, `boq_id`, `row_no`, `kind`, `need_by`, `order_by`, `raised_on` (IST), `raised_at`, `resolved_at`, `resolution`; one open per (`boq_id`, `row_no`, `kind`).

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/boqs/:id/schedule` | the BOQ's readers (B11) | The schedule today: city and version, buffers, counts by risk, each row (need-by, purchaser, order-by, previous order-by, working, lead time and stock freshness or why there is none, risk, next action), the latest 200 changes, the open alerts |
| `PUT /v1/boqs/:id/schedule` | the BOQ's preparers | `city`, `rows` (`rowNo`, `needBy` date or null), `reason` (required to move or clear), `version`. 422 `SCHEDULE_INVALID`, `SCHEDULE_REASON_REQUIRED`; 409 `SCHEDULE_CHANGED`, `SCHEDULE_FOR_BUSINESS`. Audited `commerce.boq.schedule_set` |
| `GET /v1/orgs/:orgId/schedule-alerts` | `org:purchases:read`, active organisation | The business's open alerts across its BOQs (not discarded), newest first, at most 200 |

The sweep runs in Commerce's sweep (`scheduleSweep`), 20 schedules a pass; audited `commerce.boq.schedule_alerted`.

## 5. Settings (owner to confirm each)

| Key | Default | |
|---|---|---|
| `commerce.schedule.approval_buffer_days` | 1 | Working days for the business to approve and place an order |
| `commerce.schedule.unloading_buffer_days` | 1 | Unloading at the site |
| `commerce.schedule.inspection_buffer_days` | 1 | Checking the goods before use |
| `commerce.schedule.at_risk_working_days` | 3 | Warning before an order-by date |
| `commerce.schedule.alert_hour_ist` | 8 | The day's judging and alerts from this hour |

## 6. Owner to confirm

- The buffers and warning above (conservative: one day each, three days' warning).
- **Who is messaged:** the business's owners only (Comms resolves an organisation to its owners). Purchasers see alerts on the schedule and the list; messaging the responsible purchaser too needs a membership check through Identity at send time, so a member who left is never told. Conservative choice: owners only.
- **Lead time source:** the buy box's winner at the city today. A buyer who buys from another seller may wait longer; the slowest serving offer is the more cautious reading.
- **Transit:** the city rule (0 within a city, no PIN-code carrier estimate), so a schedule does not call the carrier on every judging.
- A seller's lead days count as working days, as checkout's promise does.

## 7. Left for later (explicit)

1. **TD-06 order progress (before the pilot).** Built in part ([purchasing.md](purchasing.md) P18): a BOQ's ordered row names the purchase order that bought it, where its goods stand (issued, acknowledged, dispatched, delivered, cancelled) and the delivery date promised; a cancelled or refunded order's rows are to be ordered again (B8); and an order placed without a date wanted takes the earliest need-by date, from today on, of the rows it buys. Still left: the schedule's own rows showing that progress and the promised date in place of the lead-time estimate, and partly delivered quantities (TD-10). A row is "ordered" once a paid seller order for the business bought it (B8), whole rows only.
2. Approved quantities (TD-05) and accepted quantities (TD-10); remaining quantity after partial delivery.
3. A schedule for a procurement context (site) without a BOQ, and a site-level default need-by date.
4. Choosing the responsible purchaser (today the member who set the date) and messaging them (above).
5. Reminder escalation (a second message after N days overdue) and an exception workspace with owners and deadlines (TD-09).
6. A PIN code for carrier transit; per-category buffers; TD-26 site stock and TD-14 budgets.
7. Ops' view of a business's schedules and alerts.

## 8. Tests

- `services/core-api/test/schedule-rules.test.ts` (pure): working days back over Sundays and holidays, the working disclosed, each risk and next action, which dates may be set, alerts raised once and resolved with a reason, the alert hour in IST.
- `services/core-api/test/boq-schedules.test.ts`: who may read and set (members, preparers, another business, a person, a person's own BOQ); order-by worked back with each part and the offer's freshness; an unmatched row and a city no seller serves; at risk and overdue; a stale version; moves kept with reasons, refused past dates and unexplained moves, the history append-only; the sweep raising once (run twice and retried), one event with counts, the business's alert list (and 403 to another business); an alert resolved when the date moves; a lead time change kept as an order-by move; a discarded BOQ's alerts resolved and its schedule let go.
- `services/comms/test/units.test.ts`: the event routed to the business's owners with the schedule's link.
- `apps/web/test/boq-schedule.test.ts`: the link, the form sending only changed dates, the refusals' words.
