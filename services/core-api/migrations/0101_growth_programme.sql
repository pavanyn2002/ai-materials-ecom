-- The referral programme folded into the settings register (docs/design/configuration.md §2, §10
-- S3; growth.md G6; R2-74). Every version Ops saved in growth_settings becomes nine active rows
-- from the moment it was saved, made and activated by `system`, so the register holds the whole
-- history; a programme never saved leaves the keys at their shipped defaults (C6, C10). Each
-- referral then keeps the values it pinned (`setting_refs`, C3): its version's rows, or the
-- defaults for version 0.
--
-- Compatible both ways with the previous release (ADR-0019: migrations run before the update and
-- stay compatible with the running version, which an image rollback runs again). For this release
-- only, temporary triggers keep the folded tables (growth_settings, and 0099's
-- project_plan_settings, pricing_market_rate_settings, logistics_vehicle_bands) and the register in
-- step: a value the register activates is written through to its table at commit, and a value the
-- previous release changes in a table is copied onto the register. `setting_refs` stays nullable:
-- a claim the previous release inserts gets its terms from the register, and every claim gets the
-- growth_settings version holding its terms (`settings_version`), which the previous release's
-- reward reads. The next release makes `setting_refs` NOT NULL, drops these triggers and makes the
-- folded tables read-only (configuration.md S3, "Next release").
ALTER TABLE "growth_referrals" ADD COLUMN "setting_refs" jsonb;
--> statement-breakpoint
-- Row ids `cfv_0000000000000000GS<version, 6 digits><key, 2 digits>`; versions saved in the same
-- millisecond start a millisecond apart, so each stays a change of its own.
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, note, created_by, created_at, activated_by, activated_at)
SELECT 'cfv_0000000000000000GS' || lpad(s.version::text, 6, '0') || lpad(v.n::text, 2, '0'),
  v.key, 'default', v.value,
  s.created_at + (s.same_instant - 1) * interval '1 millisecond', 'active', 'one',
  'Was growth_settings version ' || s.version || ', set by ' || s.created_by || '.',
  'system', now(), 'system', now()
FROM (
  SELECT g.*, row_number() OVER (PARTITION BY g.created_at ORDER BY g.version) AS same_instant
  FROM growth_settings g
) s
CROSS JOIN LATERAL (VALUES
  (1, 'growth.referrals.customer_reward_paise', to_jsonb(s.customer_reward_paise)),
  (2, 'growth.referrals.customer_min_order_paise', to_jsonb(s.customer_min_order_paise)),
  (3, 'growth.referrals.vendor_reward_paise', to_jsonb(s.vendor_reward_paise)),
  (4, 'growth.referrals.vendor_min_order_paise', to_jsonb(s.vendor_min_order_paise)),
  (5, 'growth.referrals.trade_points', to_jsonb(s.trade_referral_points)),
  (6, 'growth.points.earned_per_hundred', to_jsonb(s.earn_points_per_100)),
  (7, 'growth.points.value_paise', to_jsonb(s.point_value_paise)),
  (8, 'growth.points.expiry_months', to_jsonb(s.points_expiry_months)),
  (9, 'growth.points.min_redeem', to_jsonb(s.min_redeem_points))
) AS v(n, key, value);
--> statement-breakpoint
-- A referral's terms: the rows of the version it pinned; version 0 (or one never saved) the
-- shipped defaults, which have no row.
UPDATE growth_referrals r SET setting_refs = COALESCE(
  (SELECT jsonb_agg(jsonb_build_object('key', c.key, 'rowId', c.id, 'value', c.value) ORDER BY c.id)
   FROM config_values c
   WHERE r.settings_version > 0
     AND c.id LIKE 'cfv_0000000000000000GS' || lpad(r.settings_version::text, 6, '0') || '__'),
  '[{"key":"growth.referrals.customer_reward_paise","rowId":null,"value":25000},{"key":"growth.referrals.customer_min_order_paise","rowId":null,"value":200000},{"key":"growth.referrals.vendor_reward_paise","rowId":null,"value":100000},{"key":"growth.referrals.vendor_min_order_paise","rowId":null,"value":500000},{"key":"growth.referrals.trade_points","rowId":null,"value":250},{"key":"growth.points.earned_per_hundred","rowId":null,"value":1},{"key":"growth.points.value_paise","rowId":null,"value":100},{"key":"growth.points.expiry_months","rowId":null,"value":12},{"key":"growth.points.min_redeem","rowId":null,"value":100}]'::jsonb
);
--> statement-breakpoint
-- Temporary (this release), from here to the end. Each folded key with its shipped default and the
-- column holding it, in its table's order.
CREATE FUNCTION settings_fold_keys() RETURNS TABLE (tbl text, n int, key text, col text, dflt jsonb)
LANGUAGE sql IMMUTABLE AS $$
  VALUES
    ('growth_settings', 1, 'growth.referrals.customer_reward_paise', 'customer_reward_paise', '25000'::jsonb),
    ('growth_settings', 2, 'growth.referrals.customer_min_order_paise', 'customer_min_order_paise', '200000'),
    ('growth_settings', 3, 'growth.referrals.vendor_reward_paise', 'vendor_reward_paise', '100000'),
    ('growth_settings', 4, 'growth.referrals.vendor_min_order_paise', 'vendor_min_order_paise', '500000'),
    ('growth_settings', 5, 'growth.referrals.trade_points', 'trade_referral_points', '250'),
    ('growth_settings', 6, 'growth.points.earned_per_hundred', 'earn_points_per_100', '1'),
    ('growth_settings', 7, 'growth.points.value_paise', 'point_value_paise', '100'),
    ('growth_settings', 8, 'growth.points.expiry_months', 'points_expiry_months', '12'),
    ('growth_settings', 9, 'growth.points.min_redeem', 'min_redeem_points', '100'),
    ('project_plan_settings', 1, 'projects.plans.min_milestone_bps', 'min_milestone_bps', '500'),
    ('project_plan_settings', 2, 'projects.plans.handover_min_bps', 'handover_min_bps', '1000'),
    ('project_plan_settings', 3, 'projects.plans.min_milestones', 'min_milestones', '2'),
    ('project_plan_settings', 4, 'projects.plans.max_milestones', 'max_milestones', '12'),
    ('pricing_market_rate_settings', 1, 'pricing.market_rates.min_contracts', 'min_contracts', '10'),
    ('pricing_market_rate_settings', 2, 'pricing.market_rates.min_vendors', 'min_vendors', '3'),
    ('pricing_market_rate_settings', 3, 'pricing.market_rates.max_vendor_share_bps', 'max_vendor_share_bps', '5000'),
    ('pricing_market_rate_settings', 4, 'pricing.market_rates.lookback_days', 'lookback_days', '730'),
    ('logistics_vehicle_bands', 1, 'logistics.vehicles.two_wheeler_max_grams', 'two_wheeler_max_grams', '20000'),
    ('logistics_vehicle_bands', 2, 'logistics.vehicles.three_wheeler_max_grams', 'three_wheeler_max_grams', '500000')
$$;
--> statement-breakpoint
-- The value in force on the register: an immediate key's latest active row (L2), else its default.
CREATE FUNCTION settings_fold_value(p_key text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT c.value FROM config_values c
     WHERE c.key = p_key AND c.scope = 'default' AND c.status = 'active'
     ORDER BY c.valid_from DESC LIMIT 1),
    (SELECT k.dflt FROM settings_fold_keys() k WHERE k.key = p_key))
$$;
--> statement-breakpoint
-- A table's values in force on the register, by column, as a row of that table would hold them.
CREATE FUNCTION settings_fold_row(p_table text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_object_agg(k.col, settings_fold_value(k.key)) FROM settings_fold_keys() k WHERE k.tbl = p_table
$$;
--> statement-breakpoint
-- The previous release saved `p_new` in place of `p_was` (columns to values): the values it changed
-- become active register rows from one start, after the latest row of any of the table's keys (L2),
-- made and activated by `system`. The revision row's lock comes first, as createAll and activateIn
-- take it, then the start is read under it (C9, §7).
CREATE FUNCTION settings_fold_copy(p_table text, p_new jsonb, p_was jsonb, p_note text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  start timestamptz;
  item record;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM settings_fold_keys() k
    WHERE k.tbl = p_table AND (p_new -> k.col) IS DISTINCT FROM (p_was -> k.col)
  ) THEN
    RETURN;
  END IF;
  INSERT INTO config_revision (id, revision) VALUES (1, 1)
    ON CONFLICT (id) DO UPDATE SET revision = config_revision.revision + 1;
  SELECT greatest(now(), coalesce(max(c.valid_from) + interval '1 millisecond', now())) INTO start
  FROM config_values c
  WHERE c.key IN (SELECT k2.key FROM settings_fold_keys() k2 WHERE k2.tbl = p_table)
    AND c.scope = 'default' AND c.status = 'active';
  FOR item IN SELECT * FROM settings_fold_keys() s WHERE s.tbl = p_table ORDER BY s.n LOOP
    IF (p_new -> item.col) IS DISTINCT FROM (p_was -> item.col) THEN
      INSERT INTO config_values
        (id, key, scope, value, valid_from, status, approval, note, created_by, created_at, activated_by, activated_at)
      VALUES (
        'cfv_' || upper(substr(md5(random()::text || clock_timestamp()::text || item.key), 1, 26)),
        item.key, 'default', p_new -> item.col, start, 'active', 'one', p_note, 'system', now(), 'system', now());
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
-- A save of the previous release in a folded table: what it changed reaches the register. The
-- table was kept in step (below), so OLD (an update) or the previous growth_settings version holds
-- the values the save started from, and a stale page re-sending a value it did not change copies
-- nothing; a first row compares with the register. Nothing is copied back from a write-through
-- (depth > 1), so the two never chase each other.
CREATE FUNCTION settings_fold_copy_trigger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  was jsonb;
  note text;
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'growth_settings' THEN
    -- The ceilings this release keeps (configuration.md S3): an absurd amount is refused, not copied.
    IF NEW.customer_reward_paise > 10000000 OR NEW.vendor_reward_paise > 10000000
      OR NEW.customer_min_order_paise > 100000000 OR NEW.vendor_min_order_paise > 100000000 THEN
      RAISE EXCEPTION 'A referral reward above Rs 1,00,000 or an order above Rs 10,00,000 is refused since R2-74';
    END IF;
    SELECT to_jsonb(g) INTO was FROM growth_settings g
    WHERE g.version < NEW.version ORDER BY g.version DESC LIMIT 1;
    note := 'Saved by the previous release as growth_settings version ' || NEW.version
      || ', by ' || NEW.created_by || '.';
  ELSE
    IF TG_OP = 'UPDATE' THEN
      was := to_jsonb(OLD);
    END IF;
    note := 'Saved by the previous release in ' || TG_TABLE_NAME || ', by ' || NEW.updated_by || '.';
  END IF;
  PERFORM settings_fold_copy(TG_TABLE_NAME, to_jsonb(NEW), coalesce(was, settings_fold_row(TG_TABLE_NAME)), note);
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER growth_settings_fold_copy AFTER INSERT ON growth_settings
  FOR EACH ROW EXECUTE FUNCTION settings_fold_copy_trigger();
--> statement-breakpoint
CREATE TRIGGER project_plan_settings_fold_copy AFTER INSERT OR UPDATE ON project_plan_settings
  FOR EACH ROW EXECUTE FUNCTION settings_fold_copy_trigger();
--> statement-breakpoint
CREATE TRIGGER pricing_market_rate_settings_fold_copy AFTER INSERT OR UPDATE ON pricing_market_rate_settings
  FOR EACH ROW EXECUTE FUNCTION settings_fold_copy_trigger();
--> statement-breakpoint
CREATE TRIGGER logistics_vehicle_bands_fold_copy AFTER INSERT OR UPDATE ON logistics_vehicle_bands
  FOR EACH ROW EXECUTE FUNCTION settings_fold_copy_trigger();
--> statement-breakpoint
-- A folded key the register activates (this release's pages or the console) is written through to
-- its table when the transaction commits (deferred, so a batch is written whole, after its group
-- checks): growth_settings gains a version holding the nine values in force when they differ from
-- its latest, and a single-row table is upserted. A table that would refuse the values (its CHECK)
-- is left as it was and the save goes on (a warning): the register is what this release reads.
CREATE FUNCTION settings_fold_write_through() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  tbl text;
  vals jsonb;
  latest jsonb;
  who text := coalesce(NEW.activated_by, 'system');
BEGIN
  SELECT k.tbl INTO tbl FROM settings_fold_keys() k WHERE k.key = NEW.key;
  vals := settings_fold_row(tbl);
  BEGIN
    IF tbl = 'growth_settings' THEN
      SELECT to_jsonb(g) - 'version' - 'created_by' - 'created_at' INTO latest
      FROM growth_settings g ORDER BY g.version DESC LIMIT 1;
      IF latest IS DISTINCT FROM vals THEN
        INSERT INTO growth_settings
          (version, customer_reward_paise, customer_min_order_paise, vendor_reward_paise,
           vendor_min_order_paise, trade_referral_points, earn_points_per_100, point_value_paise,
           points_expiry_months, min_redeem_points, created_by, created_at)
        VALUES (
          coalesce((SELECT max(version) FROM growth_settings), 0) + 1,
          (vals->>'customer_reward_paise')::bigint, (vals->>'customer_min_order_paise')::bigint,
          (vals->>'vendor_reward_paise')::bigint, (vals->>'vendor_min_order_paise')::bigint,
          (vals->>'trade_referral_points')::int, (vals->>'earn_points_per_100')::int,
          (vals->>'point_value_paise')::bigint, (vals->>'points_expiry_months')::int,
          (vals->>'min_redeem_points')::int, who, now());
      END IF;
    ELSIF tbl = 'project_plan_settings' THEN
      INSERT INTO project_plan_settings
        (id, min_milestone_bps, handover_min_bps, min_milestones, max_milestones, updated_by, updated_at)
      VALUES ('default', (vals->>'min_milestone_bps')::int, (vals->>'handover_min_bps')::int,
        (vals->>'min_milestones')::int, (vals->>'max_milestones')::int, who, now())
      ON CONFLICT (id) DO UPDATE SET min_milestone_bps = EXCLUDED.min_milestone_bps,
        handover_min_bps = EXCLUDED.handover_min_bps, min_milestones = EXCLUDED.min_milestones,
        max_milestones = EXCLUDED.max_milestones, updated_by = EXCLUDED.updated_by,
        updated_at = EXCLUDED.updated_at
      WHERE (project_plan_settings.min_milestone_bps, project_plan_settings.handover_min_bps,
        project_plan_settings.min_milestones, project_plan_settings.max_milestones)
        IS DISTINCT FROM (EXCLUDED.min_milestone_bps, EXCLUDED.handover_min_bps,
        EXCLUDED.min_milestones, EXCLUDED.max_milestones);
    ELSIF tbl = 'pricing_market_rate_settings' THEN
      INSERT INTO pricing_market_rate_settings
        (id, min_contracts, min_vendors, max_vendor_share_bps, lookback_days, updated_by, updated_at)
      VALUES ('default', (vals->>'min_contracts')::int, (vals->>'min_vendors')::int,
        (vals->>'max_vendor_share_bps')::int, (vals->>'lookback_days')::int, who, now())
      ON CONFLICT (id) DO UPDATE SET min_contracts = EXCLUDED.min_contracts,
        min_vendors = EXCLUDED.min_vendors, max_vendor_share_bps = EXCLUDED.max_vendor_share_bps,
        lookback_days = EXCLUDED.lookback_days, updated_by = EXCLUDED.updated_by,
        updated_at = EXCLUDED.updated_at
      WHERE (pricing_market_rate_settings.min_contracts, pricing_market_rate_settings.min_vendors,
        pricing_market_rate_settings.max_vendor_share_bps, pricing_market_rate_settings.lookback_days)
        IS DISTINCT FROM (EXCLUDED.min_contracts, EXCLUDED.min_vendors,
        EXCLUDED.max_vendor_share_bps, EXCLUDED.lookback_days);
    ELSIF tbl = 'logistics_vehicle_bands' THEN
      INSERT INTO logistics_vehicle_bands
        (id, two_wheeler_max_grams, three_wheeler_max_grams, updated_by, updated_at)
      VALUES ('default', (vals->>'two_wheeler_max_grams')::int,
        (vals->>'three_wheeler_max_grams')::int, who, now())
      ON CONFLICT (id) DO UPDATE SET two_wheeler_max_grams = EXCLUDED.two_wheeler_max_grams,
        three_wheeler_max_grams = EXCLUDED.three_wheeler_max_grams,
        updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
      WHERE (logistics_vehicle_bands.two_wheeler_max_grams, logistics_vehicle_bands.three_wheeler_max_grams)
        IS DISTINCT FROM (EXCLUDED.two_wheeler_max_grams, EXCLUDED.three_wheeler_max_grams);
    END IF;
  EXCEPTION WHEN check_violation OR unique_violation THEN
    -- A CHECK the table keeps, or a version the previous release took at the same moment.
    RAISE WARNING '% not written through to %: %', NEW.key, tbl, SQLERRM;
  END;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER settings_fold_write_through AFTER INSERT OR UPDATE ON config_values
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.status = 'active' AND NEW.scope = 'default' AND NEW.key IN (
    'growth.referrals.customer_reward_paise', 'growth.referrals.customer_min_order_paise',
    'growth.referrals.vendor_reward_paise', 'growth.referrals.vendor_min_order_paise',
    'growth.referrals.trade_points', 'growth.points.earned_per_hundred', 'growth.points.value_paise',
    'growth.points.expiry_months', 'growth.points.min_redeem',
    'projects.plans.min_milestone_bps', 'projects.plans.handover_min_bps',
    'projects.plans.min_milestones', 'projects.plans.max_milestones',
    'pricing.market_rates.min_contracts', 'pricing.market_rates.min_vendors',
    'pricing.market_rates.max_vendor_share_bps', 'pricing.market_rates.lookback_days',
    'logistics.vehicles.two_wheeler_max_grams', 'logistics.vehicles.three_wheeler_max_grams'))
  EXECUTE FUNCTION settings_fold_write_through();
--> statement-breakpoint
-- A claim: one the previous release inserts (no `setting_refs`) gets the programme in force on the
-- register, as this release's claims do; every claim gets the growth_settings version holding its
-- terms (the latest such, else 0 for the shipped defaults), which the previous release's reward
-- reads by `settings_version`. Kept in step by the write-through above.
CREATE FUNCTION growth_referrals_compat() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  terms jsonb;
BEGIN
  IF NEW.setting_refs IS NULL THEN
    NEW.setting_refs := (
      SELECT jsonb_agg(
        jsonb_build_object('key', k.key, 'rowId', r.id, 'value', coalesce(r.value, k.dflt))
        ORDER BY k.n)
      FROM settings_fold_keys() k
      LEFT JOIN LATERAL (
        SELECT c.id, c.value FROM config_values c
        WHERE c.key = k.key AND c.scope = 'default' AND c.status = 'active'
        ORDER BY c.valid_from DESC LIMIT 1
      ) r ON true
      WHERE k.tbl = 'growth_settings'
    );
  END IF;
  terms := (
    SELECT jsonb_object_agg(k.col, e -> 'value')
    FROM jsonb_array_elements(NEW.setting_refs) e
    JOIN settings_fold_keys() k ON k.tbl = 'growth_settings' AND k.key = e ->> 'key'
  );
  NEW.settings_version := coalesce(
    (SELECT max(g.version) FROM growth_settings g
     WHERE (to_jsonb(g) - 'version' - 'created_by' - 'created_at') = terms),
    0);
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER growth_referrals_compat BEFORE INSERT ON growth_referrals
  FOR EACH ROW EXECUTE FUNCTION growth_referrals_compat();
--> statement-breakpoint
-- Running instances reload the register (C9).
INSERT INTO config_revision (id, revision) VALUES (1, 1)
  ON CONFLICT (id) DO UPDATE SET revision = config_revision.revision + 1;
