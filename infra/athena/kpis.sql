-- R1-46 KPIs (docs/design/kpis.md) over analytics.events, one query per KPI. Each names the
-- analytics events it reads; their mapping from domain events is fromDomainEvent in
-- packages/analytics/src/index.ts, and kpisOf in packages/analytics/src/kpis.ts computes the
-- same numbers locally. Duplicate deliveries share an event id, so every query counts distinct
-- ids. Days are reported in IST.

-- GMV per day: money customers paid into holds. Events: payment_captured (payments.payment.captured.v1).
-- Matches the ledger: each capture is one F1 entry of the same paise (payments-ledger.md §5). A
-- duplicate or late payment posts F1 too, but is refunded at once with a break and raises no
-- event, so it is not GMV (`pnpm kpis:check` compares a day).
SELECT date(from_iso8601_timestamp(at) AT TIME ZONE 'Asia/Kolkata') AS day_ist,
  sum(CAST(json_extract_scalar(props, '$.amount_paise') AS bigint)) AS gmv_paise
FROM (SELECT DISTINCT id, at, props FROM analytics.events WHERE event = 'payment_captured')
GROUP BY 1 ORDER BY 1 DESC;

-- Transacting customers per month. Events: payment_captured.
SELECT date_trunc('month', date(from_iso8601_timestamp(at) AT TIME ZONE 'Asia/Kolkata')) AS month_ist,
  count(DISTINCT actor.id) AS transacting_customers
FROM analytics.events WHERE event = 'payment_captured'
GROUP BY 1 ORDER BY 1 DESC;

-- Funnel per month: leads, then distinct projects requested, inspected (a complete report) and
-- contracted (a re-signed version is the same project). Events: lead_created (crm.lead.created.v1),
-- project_requested (projects.project.requested.v1), inspection_completed
-- (projects.inspection.completed.v1), contract_signed (projects.contract.signed.v1).
SELECT month_ist,
  count(DISTINCT CASE WHEN event = 'lead_created' THEN id END) AS leads,
  count(DISTINCT CASE WHEN event = 'project_requested' THEN project END) AS requests,
  count(DISTINCT CASE WHEN event = 'inspection_completed' THEN project END) AS inspections,
  count(DISTINCT CASE WHEN event = 'contract_signed' THEN project END) AS contracts
FROM (
  SELECT id, event, json_extract_scalar(props, '$.project_id') AS project,
    date_trunc('month', date(from_iso8601_timestamp(at) AT TIME ZONE 'Asia/Kolkata')) AS month_ist
  FROM analytics.events
  WHERE event IN ('lead_created', 'project_requested', 'inspection_completed', 'contract_signed'))
GROUP BY 1 ORDER BY 1 DESC;

-- On-time milestones per month: the share of milestones whose first completion fell on or before
-- their due date, both IST days. Events: milestone_completed (projects.milestone.completed.v2;
-- v1 carries no due date and is left out).
WITH firsts AS (
  SELECT json_extract_scalar(props, '$.milestone_id') AS milestone,
    min(from_iso8601_timestamp(at)) AS t,
    min_by(json_extract_scalar(props, '$.due_on'), from_iso8601_timestamp(at)) AS due_on
  FROM analytics.events
  WHERE event = 'milestone_completed' AND json_extract_scalar(props, '$.due_on') IS NOT NULL
  GROUP BY 1)
SELECT date_trunc('month', date(t AT TIME ZONE 'Asia/Kolkata')) AS month_ist,
  CAST(count_if(date(t AT TIME ZONE 'Asia/Kolkata') <= date(due_on)) AS double) / count(*)
    AS on_time_rate
FROM firsts GROUP BY 1 ORDER BY 1 DESC;

-- Quick-job dispatch: median minutes from Ops confirming to the vendor accepting.
-- Events: quick_job_assigned, quick_job_accepted (projects.quick_job.*.v1), joined on job_id.
WITH assigned AS (
  SELECT json_extract_scalar(props, '$.job_id') AS job, min(from_iso8601_timestamp(at)) AS t
  FROM analytics.events WHERE event = 'quick_job_assigned' GROUP BY 1),
accepted AS (
  SELECT json_extract_scalar(props, '$.job_id') AS job, min(from_iso8601_timestamp(at)) AS t
  FROM analytics.events WHERE event = 'quick_job_accepted' GROUP BY 1)
SELECT approx_percentile(date_diff('minute', assigned.t, accepted.t), 0.5) AS median_accept_minutes
FROM assigned JOIN accepted ON assigned.job = accepted.job;

-- Payout time: median hours from a release to its payout settling.
-- Events: hold_released (payments.hold.released.v1), payout_settled (payments.payout.settled.v1),
-- joined on hold_id.
WITH released AS (
  SELECT json_extract_scalar(props, '$.hold_id') AS hold, min(from_iso8601_timestamp(at)) AS t
  FROM analytics.events WHERE event = 'hold_released' GROUP BY 1),
settled AS (
  SELECT json_extract_scalar(props, '$.hold_id') AS hold, min(from_iso8601_timestamp(at)) AS t
  FROM analytics.events WHERE event = 'payout_settled' GROUP BY 1)
SELECT approx_percentile(date_diff('minute', released.t, settled.t) / 60.0, 0.5) AS median_payout_hours
FROM released JOIN settled ON released.hold = settled.hold;

-- Materials attach rate: the share of contracted projects with a paid materials order for the
-- same project. Events: contract_signed, materials_order_paid (commerce.materials_order.paid.v2;
-- v1 carries no project and is left out).
WITH contracted AS (
  SELECT DISTINCT json_extract_scalar(props, '$.project_id') AS project
  FROM analytics.events WHERE event = 'contract_signed'),
supplied AS (
  SELECT DISTINCT json_extract_scalar(props, '$.project_id') AS project
  FROM analytics.events
  WHERE event = 'materials_order_paid' AND json_extract_scalar(props, '$.project_id') IS NOT NULL)
SELECT CAST(count(supplied.project) AS double) / nullif(count(*), 0) AS attach_rate
FROM contracted LEFT JOIN supplied ON contracted.project = supplied.project;

-- Tickets per 100 orders, per IST month (R1-46's KPI). Events: support_ticket_opened
-- (support.ticket.opened.v1), quick_job_completed, materials_order_delivered and, since R2-69,
-- seller_order_delivered.
SELECT date_trunc('month', date(from_iso8601_timestamp(at) AT TIME ZONE 'Asia/Kolkata')) AS month_ist,
  100.0 * count(DISTINCT CASE WHEN event = 'support_ticket_opened' THEN id END)
    / nullif(count(DISTINCT CASE WHEN event <> 'support_ticket_opened' THEN id END), 0)
    AS tickets_per_100
FROM analytics.events
WHERE event IN ('support_ticket_opened', 'quick_job_completed', 'materials_order_delivered',
  'seller_order_delivered')
GROUP BY 1 ORDER BY 1 DESC;

-- The same per IST week from Monday (R2-69's trend).
SELECT date_trunc('week', date(from_iso8601_timestamp(at) AT TIME ZONE 'Asia/Kolkata')) AS week_ist,
  100.0 * count(DISTINCT CASE WHEN event = 'support_ticket_opened' THEN id END)
    / nullif(count(DISTINCT CASE WHEN event <> 'support_ticket_opened' THEN id END), 0)
    AS tickets_per_100
FROM analytics.events
WHERE event IN ('support_ticket_opened', 'quick_job_completed', 'materials_order_delivered',
  'seller_order_delivered')
GROUP BY 1 ORDER BY 1 DESC;

-- Marketplace conversion per month (docs/design/seller-analytics.md §4): of the customers with a
-- product_viewed (sent only with their analytics consent, storefront.md SF9), the share who also
-- paid a marketplace checkout that month. Events: product_viewed (the storefront),
-- marketplace_checkout_paid (commerce.checkout.paid.v1).
WITH monthly AS (
  SELECT DISTINCT event, actor.id AS customer,
    date_trunc('month', date(from_iso8601_timestamp(at) AT TIME ZONE 'Asia/Kolkata')) AS month_ist
  FROM analytics.events
  WHERE event IN ('product_viewed', 'marketplace_checkout_paid') AND actor.id IS NOT NULL)
SELECT v.month_ist,
  CAST(count(p.customer) AS double) / count(*) AS marketplace_conversion
FROM (SELECT month_ist, customer FROM monthly WHERE event = 'product_viewed') v
LEFT JOIN (SELECT month_ist, customer FROM monthly WHERE event = 'marketplace_checkout_paid') p
  ON p.month_ist = v.month_ist AND p.customer = v.customer
GROUP BY 1 ORDER BY 1 DESC;

-- Marketplace acceptance on time, per month: of the seller orders whose acceptance fell due that
-- month (accepted, or cancelled by the system with no acceptance), the share accepted by their
-- deadline. Events: seller_order_paid (accept_by), seller_order_accepted, seller_order_cancelled
-- (commerce.seller_order.*.v1), joined on order_id across all time, each order's first.
WITH paid AS (
  SELECT json_extract_scalar(props, '$.order_id') AS order_id,
    min_by(json_extract_scalar(props, '$.accept_by'), from_iso8601_timestamp(at)) AS accept_by
  FROM analytics.events WHERE event = 'seller_order_paid' GROUP BY 1),
accepted AS (
  SELECT json_extract_scalar(props, '$.order_id') AS order_id, min(from_iso8601_timestamp(at)) AS t
  FROM analytics.events WHERE event = 'seller_order_accepted' GROUP BY 1),
lapsed AS (
  SELECT json_extract_scalar(props, '$.order_id') AS order_id, min(from_iso8601_timestamp(at)) AS t
  FROM analytics.events
  WHERE event = 'seller_order_cancelled' AND json_extract_scalar(props, '$.by') = 'system'
  GROUP BY 1),
due AS (
  SELECT accepted.t, accepted.t <= from_iso8601_timestamp(paid.accept_by) AS on_time
  FROM accepted JOIN paid ON paid.order_id = accepted.order_id
  WHERE paid.accept_by IS NOT NULL
  UNION ALL
  SELECT lapsed.t, false AS on_time
  FROM lapsed LEFT JOIN accepted ON accepted.order_id = lapsed.order_id
  WHERE accepted.order_id IS NULL)
SELECT date_trunc('month', date(t AT TIME ZONE 'Asia/Kolkata')) AS month_ist,
  CAST(count_if(on_time) AS double) / count(*) AS accepted_on_time_rate
FROM due GROUP BY 1 ORDER BY 1 DESC;

-- Marketplace delivery on time, per month of delivery: of the seller orders delivered with a date
-- promised at acceptance, the share delivered (IST day) on or before it. Events:
-- seller_order_accepted (promised_date), seller_order_delivered, joined on order_id across time.
WITH accepted AS (
  SELECT json_extract_scalar(props, '$.order_id') AS order_id,
    min_by(json_extract_scalar(props, '$.promised_date'), from_iso8601_timestamp(at)) AS promised
  FROM analytics.events WHERE event = 'seller_order_accepted' GROUP BY 1),
delivered AS (
  SELECT json_extract_scalar(props, '$.order_id') AS order_id, min(from_iso8601_timestamp(at)) AS t
  FROM analytics.events WHERE event = 'seller_order_delivered' GROUP BY 1)
SELECT date_trunc('month', date(delivered.t AT TIME ZONE 'Asia/Kolkata')) AS month_ist,
  CAST(count_if(date(delivered.t AT TIME ZONE 'Asia/Kolkata') <= date(accepted.promised)) AS double)
    / count(*) AS delivered_on_time_rate
FROM delivered JOIN accepted ON accepted.order_id = delivered.order_id
WHERE accepted.promised IS NOT NULL
GROUP BY 1 ORDER BY 1 DESC;

-- Seller orders never accepted, per 100 paid, per month: cancelled by the system with no
-- acceptance. Events: seller_order_paid, seller_order_accepted, seller_order_cancelled.
WITH paid AS (
  SELECT json_extract_scalar(props, '$.order_id') AS order_id, min(from_iso8601_timestamp(at)) AS t
  FROM analytics.events WHERE event = 'seller_order_paid' GROUP BY 1),
accepted AS (
  SELECT DISTINCT json_extract_scalar(props, '$.order_id') AS order_id
  FROM analytics.events WHERE event = 'seller_order_accepted'),
lapsed AS (
  SELECT DISTINCT json_extract_scalar(props, '$.order_id') AS order_id
  FROM analytics.events
  WHERE event = 'seller_order_cancelled' AND json_extract_scalar(props, '$.by') = 'system')
SELECT date_trunc('month', date(paid.t AT TIME ZONE 'Asia/Kolkata')) AS month_ist,
  100.0 * count_if(lapsed.order_id IS NOT NULL AND accepted.order_id IS NULL) / count(*)
    AS unaccepted_per_100
FROM paid
LEFT JOIN accepted ON accepted.order_id = paid.order_id
LEFT JOIN lapsed ON lapsed.order_id = paid.order_id
GROUP BY 1 ORDER BY 1 DESC;

-- Platform score per month and side (docs/design/two-way-feedback.md F5): the average 1–5 rating
-- each side gave the platform at a project's or quick job's final release, one per side per job.
-- Events: platform_rated (projects.platform_rating.submitted.v1); the comment never reaches here.
WITH rated AS (
  SELECT json_extract_scalar(props, '$.side') AS side,
    json_extract_scalar(props, '$.subject_id') AS subject,
    min_by(CAST(json_extract_scalar(props, '$.rating') AS double), from_iso8601_timestamp(at)) AS rating,
    min(from_iso8601_timestamp(at)) AS t
  FROM analytics.events WHERE event = 'platform_rated' GROUP BY 1, 2)
SELECT date_trunc('month', date(t AT TIME ZONE 'Asia/Kolkata')) AS month_ist, side,
  avg(rating) AS platform_score, count(*) AS platform_ratings
FROM rated GROUP BY 1, 2 ORDER BY 1 DESC, 2;

-- Sample → order conversion per month (docs/design/samples.md §5): of the sample lines delivered
-- in a month, the share whose product the same customer then ordered (paid within 90 days of the
-- sample's delivery) and received. Events: sample_delivered (commerce.sample.delivered.v1) and
-- sample_converted (commerce.sample.converted.v1), joined by sample_id across all time.
WITH delivered AS (
  SELECT json_extract_scalar(props, '$.sample_id') AS sample_id,
    min(from_iso8601_timestamp(at)) AS t
  FROM analytics.events WHERE event = 'sample_delivered' GROUP BY 1),
converted AS (
  SELECT DISTINCT json_extract_scalar(props, '$.sample_id') AS sample_id
  FROM analytics.events WHERE event = 'sample_converted')
SELECT date_trunc('month', date(d.t AT TIME ZONE 'Asia/Kolkata')) AS month_ist,
  count(*) AS samples_delivered,
  CAST(count(c.sample_id) AS double) / count(*) AS sample_conversion
FROM delivered d LEFT JOIN converted c ON c.sample_id = d.sample_id
GROUP BY 1 ORDER BY 1 DESC;

-- R2-69's KPIs (docs/design/kpis.md §1.1). Weeks are IST weeks from Monday (date_trunc('week')).

-- Repeat-purchase rate per month: of the customers who paid a marketplace checkout that month,
-- the share for whom one of them was not their first checkout ever. Events:
-- marketplace_checkout_paid (commerce.checkout.paid.v1 and .v2), each checkout once.
WITH checkouts AS (
  SELECT actor.id AS customer, json_extract_scalar(props, '$.checkout_id') AS checkout,
    min(from_iso8601_timestamp(at)) AS t
  FROM analytics.events WHERE event = 'marketplace_checkout_paid' AND actor.id IS NOT NULL
  GROUP BY 1, 2),
firsts AS (SELECT customer, min_by(checkout, t) AS first FROM checkouts GROUP BY 1),
buyers AS (
  SELECT date_trunc('month', date(c.t AT TIME ZONE 'Asia/Kolkata')) AS month_ist, c.customer,
    bool_or(c.checkout <> f.first) AS repeat
  FROM checkouts c JOIN firsts f ON f.customer = c.customer GROUP BY 1, 2)
SELECT month_ist, CAST(count_if(repeat) AS double) / count(*) AS repeat_purchase_rate
FROM buyers GROUP BY 1 ORDER BY 1 DESC;

-- Weekly active Pro accounts: distinct vendor organisations with a vendor action in the week.
-- Events: quote_sent (projects.quote.sent.v1), quick_job_accepted, quick_job_completed,
-- milestone_completed, platform_rated on the vendor side; the organisation is the event's org.
SELECT date_trunc('week', date(from_iso8601_timestamp(at) AT TIME ZONE 'Asia/Kolkata')) AS week_ist,
  count(DISTINCT org) AS active_pro_accounts
FROM analytics.events
WHERE org IS NOT NULL AND (
  event IN ('quote_sent', 'quick_job_accepted', 'quick_job_completed', 'milestone_completed')
  OR (event = 'platform_rated' AND json_extract_scalar(props, '$.side') = 'vendor'))
GROUP BY 1 ORDER BY 1 DESC;

-- Promotion cost and uplift per month (promotions.md P2, P5): {Brand}'s contribution on the
-- checkouts paid less what refunds gave back; the promoted share of checkouts and the promoted
-- basket over the others', less 1. Events: marketplace_checkout_paid (.v2 carries discount_paise;
-- v1 checkouts are left out), hold_refunded (contribution_paise).
WITH events AS (SELECT DISTINCT id, event, props, at FROM analytics.events
  WHERE event IN ('marketplace_checkout_paid', 'hold_refunded')),
monthly AS (
  SELECT date_trunc('month', date(from_iso8601_timestamp(at) AT TIME ZONE 'Asia/Kolkata')) AS month_ist,
    event, CAST(json_extract_scalar(props, '$.discount_paise') AS bigint) AS discount,
    CAST(json_extract_scalar(props, '$.total_paise') AS bigint) AS total,
    coalesce(CAST(json_extract_scalar(props, '$.contribution_paise') AS bigint), 0) AS returned
  FROM events)
SELECT month_ist,
  coalesce(sum(discount), 0) - sum(returned) AS promotion_cost_paise,
  CAST(count_if(discount > 0) AS double) / nullif(count(discount), 0) AS promoted_checkout_share,
  avg(CASE WHEN discount > 0 THEN total END) / nullif(avg(CASE WHEN discount = 0 THEN total END), 0) - 1
    AS promotion_uplift
FROM monthly GROUP BY 1 ORDER BY 1 DESC;

-- AMC renewals per month of the plans' last day (amc-plans.md Q7): plans ending that month,
-- cancelled ones left out, and the share renewed by a plan activated at any time naming them.
-- Events: amc_activated (aftersales.amc.activated.v1), amc_cancelled (aftersales.amc.cancelled.v1).
WITH plans AS (
  SELECT DISTINCT json_extract_scalar(props, '$.subscription_id') AS plan,
    json_extract_scalar(props, '$.renewed_from') AS renewed_from,
    date(json_extract_scalar(props, '$.ends_on')) AS ends_on
  FROM analytics.events WHERE event = 'amc_activated'),
cancelled AS (
  SELECT DISTINCT json_extract_scalar(props, '$.subscription_id') AS plan
  FROM analytics.events WHERE event = 'amc_cancelled')
SELECT date_trunc('month', p.ends_on) AS month_ist, count(*) AS amc_plans_ended,
  CAST(count(r.plan) AS double) / count(*) AS amc_renewal_rate
FROM plans p
LEFT JOIN cancelled c ON c.plan = p.plan
LEFT JOIN (SELECT DISTINCT renewed_from AS plan FROM plans WHERE renewed_from IS NOT NULL) r
  ON r.plan = p.plan
WHERE c.plan IS NULL
GROUP BY 1 ORDER BY 1 DESC;

-- POS adoption per week (seller-pos.md §5): sellers with a counter bill (in the IST week it was
-- billed: the event's time is billed_at) over the sellers active, a marketplace order paid or a
-- bill. Events: pos_bill_recorded (pos.bill.recorded.v1), seller_order_paid.
WITH weekly AS (
  SELECT DISTINCT date_trunc('week', date(from_iso8601_timestamp(at) AT TIME ZONE 'Asia/Kolkata'))
      AS week_ist, event, org
  FROM analytics.events
  WHERE event IN ('pos_bill_recorded', 'seller_order_paid') AND org IS NOT NULL)
SELECT week_ist,
  count(DISTINCT CASE WHEN event = 'pos_bill_recorded' THEN org END) AS pos_sellers,
  CAST(count(DISTINCT CASE WHEN event = 'pos_bill_recorded' THEN org END) AS double)
    / count(DISTINCT org) AS pos_adoption
FROM weekly GROUP BY 1 ORDER BY 1 DESC;
