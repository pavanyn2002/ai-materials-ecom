-- Pricing configuration is append-only (docs/design/pricing.md I4): a change is a new
-- effective-dated row, so the database refuses updates and deletes.
CREATE FUNCTION pricing_config_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'pricing configuration is append-only (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER pricing_rules_immutable BEFORE UPDATE OR DELETE ON pricing_rules
  FOR EACH ROW EXECUTE FUNCTION pricing_config_immutable();
--> statement-breakpoint
CREATE TRIGGER tax_rates_immutable BEFORE UPDATE OR DELETE ON tax_rates
  FOR EACH ROW EXECUTE FUNCTION pricing_config_immutable();
--> statement-breakpoint
CREATE TRIGGER trade_tiers_immutable BEFORE UPDATE OR DELETE ON trade_tiers
  FOR EACH ROW EXECUTE FUNCTION pricing_config_immutable();
--> statement-breakpoint
-- Exactly one of rate and fixed amount; commission is always a rate; values in range.
ALTER TABLE pricing_rules ADD CONSTRAINT pricing_rules_value_ck CHECK (
  (rate_bps IS NULL) <> (amount_paise IS NULL)
  AND (rate_bps IS NULL OR rate_bps BETWEEN 0 AND 10000)
  AND (amount_paise IS NULL OR amount_paise >= 0)
  AND (kind <> 'commission' OR rate_bps IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE tax_rates ADD CONSTRAINT tax_rates_slab_ck CHECK (rate_bps IN (0, 500, 1200, 1800, 2800));
--> statement-breakpoint
ALTER TABLE trade_tiers ADD CONSTRAINT trade_tiers_discount_ck CHECK (discount_bps BETWEEN 0 AND 10000);
