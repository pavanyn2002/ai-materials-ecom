-- Rates are append-only (docs/design/templates.md T5): a change is a new effective-dated row,
-- so a quote that recorded a rate can always say where it came from.
CREATE TRIGGER pricing_rates_immutable BEFORE UPDATE OR DELETE ON pricing_rates
  FOR EACH ROW EXECUTE FUNCTION pricing_config_immutable();
--> statement-breakpoint
ALTER TABLE pricing_rates ADD CONSTRAINT pricing_rates_value_ck CHECK (rate_paise >= 0);
--> statement-breakpoint
ALTER TABLE pricing_rate_cards ADD CONSTRAINT pricing_rate_cards_owner_ck CHECK (
  owner_kind IN ('platform', 'org', 'user')
  AND (owner_kind = 'platform') = (owner_id = '')
  AND status IN ('active', 'archived')
);
