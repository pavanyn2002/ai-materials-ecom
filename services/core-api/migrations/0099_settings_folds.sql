-- The single-row settings tables folded into the register (docs/design/configuration.md §2, §10 S3,
-- Q14; R2-74). A value Ops had set becomes an active row from the moment they set it, made and
-- activated by `system`; a table never changed leaves the key at its shipped default (C6, C10).
-- The old tables stay, read by nothing, for one release, then are dropped.
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, note, created_by, created_at, activated_by, activated_at)
SELECT 'cfv_0000000000000000000R274001', 'logistics.vehicles.two_wheeler_max_grams', 'default',
  to_jsonb(two_wheeler_max_grams), updated_at, 'active', 'one',
  'Was logistics_vehicle_bands, set by ' || updated_by || '.', 'system', now(), 'system', now()
FROM logistics_vehicle_bands WHERE id = 'default';
--> statement-breakpoint
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, note, created_by, created_at, activated_by, activated_at)
SELECT 'cfv_0000000000000000000R274002', 'logistics.vehicles.three_wheeler_max_grams', 'default',
  to_jsonb(three_wheeler_max_grams), updated_at, 'active', 'one',
  'Was logistics_vehicle_bands, set by ' || updated_by || '.', 'system', now(), 'system', now()
FROM logistics_vehicle_bands WHERE id = 'default';
--> statement-breakpoint
-- Milestone plans' rules (milestone-plans.md L2, L5) and the market-rate floor (market-rates.md K2–K4).
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, note, created_by, created_at, activated_by, activated_at)
SELECT v.id, v.key, 'default', v.value, s.updated_at, 'active', 'one',
  'Was project_plan_settings, set by ' || s.updated_by || '.', 'system', now(), 'system', now()
FROM project_plan_settings s
CROSS JOIN LATERAL (VALUES
  ('cfv_0000000000000000000R274003', 'projects.plans.min_milestone_bps', to_jsonb(s.min_milestone_bps)),
  ('cfv_0000000000000000000R274004', 'projects.plans.handover_min_bps', to_jsonb(s.handover_min_bps)),
  ('cfv_0000000000000000000R274005', 'projects.plans.min_milestones', to_jsonb(s.min_milestones)),
  ('cfv_0000000000000000000R274006', 'projects.plans.max_milestones', to_jsonb(s.max_milestones))
) AS v(id, key, value)
WHERE s.id = 'default';
--> statement-breakpoint
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, note, created_by, created_at, activated_by, activated_at)
SELECT v.id, v.key, 'default', v.value, s.updated_at, 'active', 'one',
  'Was pricing_market_rate_settings, set by ' || s.updated_by || '.', 'system', now(), 'system', now()
FROM pricing_market_rate_settings s
CROSS JOIN LATERAL (VALUES
  ('cfv_0000000000000000000R274007', 'pricing.market_rates.min_contracts', to_jsonb(s.min_contracts)),
  ('cfv_0000000000000000000R274008', 'pricing.market_rates.min_vendors', to_jsonb(s.min_vendors)),
  ('cfv_0000000000000000000R274009', 'pricing.market_rates.max_vendor_share_bps', to_jsonb(s.max_vendor_share_bps)),
  ('cfv_0000000000000000000R27400A', 'pricing.market_rates.lookback_days', to_jsonb(s.lookback_days))
) AS v(id, key, value)
WHERE s.id = 'default';
--> statement-breakpoint
-- Running instances reload the register (C9).
INSERT INTO config_revision (id, revision) VALUES (1, 1)
  ON CONFLICT (id) DO UPDATE SET revision = config_revision.revision + 1;
