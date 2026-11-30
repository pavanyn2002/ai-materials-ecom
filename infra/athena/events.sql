-- Analytics events table (plan R0-10). Firehose writes newline-delimited JSON to
-- s3://<lake bucket>/events/dt=YYYY-MM-DD/; partition projection means no crawler and no
-- MSCK REPAIR: a new day is queryable as soon as its first file lands.
-- Terraform (infra/terraform/modules/analytics) creates this through the Glue catalog; the SQL
-- is kept here for review and for running by hand. Replace ${lake_bucket} when you do.
CREATE EXTERNAL TABLE IF NOT EXISTS analytics.events (
  id string,
  event string,
  actor struct<type: string, id: string>,
  org string,
  props string,
  at string,
  requestid string
)
PARTITIONED BY (dt string)
ROW FORMAT SERDE 'org.openx.data.jsonserde.JsonSerDe'
WITH SERDEPROPERTIES ('mapping.requestid' = 'requestId', 'ignore.malformed.json' = 'false')
LOCATION 's3://${lake_bucket}/events/'
TBLPROPERTIES (
  'projection.enabled' = 'true',
  'projection.dt.type' = 'date',
  'projection.dt.format' = 'yyyy-MM-dd',
  'projection.dt.range' = '2026-10-01,NOW',
  'projection.dt.interval' = '1',
  'projection.dt.interval.unit' = 'DAYS',
  'storage.location.template' = 's3://${lake_bucket}/events/dt=${dt}/'
);
