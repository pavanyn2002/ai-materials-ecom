-- KPI: daily active staff (plan R0-10). A staff member is active on a day when they signed in
-- to Ops. Duplicate deliveries share an event id, so counting distinct people is safe.
-- Days are UTC partitions; the at timestamp is converted to IST for the reported day.
SELECT
  date(from_iso8601_timestamp(at) AT TIME ZONE 'Asia/Kolkata') AS day_ist,
  count(DISTINCT actor.id) AS active_staff
FROM analytics.events
WHERE event = 'staff_signed_in'
  AND dt >= date_format(current_date - interval '31' day, '%Y-%m-%d')
GROUP BY 1
ORDER BY 1 DESC;
