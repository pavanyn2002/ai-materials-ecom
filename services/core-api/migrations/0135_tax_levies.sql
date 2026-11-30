-- Levies in pricing (docs/design/adaptability.md §4.2, D-ADAPT-4; R3-15).
--
-- 1. `tax_levy_rates`: a levy's rate per HSN or SAC code from a date, for the levies `tax.levies.list`
--    lists besides GST (GST's rates stay in `tax_rates`). `rate_bps` runs to 1,000,000 (cess rates
--    above 100% existed, so not `tax_rates`' 0–10,000); a specific part is paise per unit of one
--    UQC, given with its UQC or not at all. Each rate carries its citation (the notification or the
--    CA's advice). Append-only like the rest of Pricing's configuration (pricing.md I4): updates
--    and deletes are refused by the trigger of 0002.
-- 2. `tax.levies.list`, a statutory key, has no silent default (configuration.md C6): it is seeded here
--    as an active row, made and activated by `system`, cited, in force from the GST appointed day,
--    holding GST alone. So every price stays what it was (C10) until Finance and a second person
--    put a levy in force with the CA's citation (R3-15's owner input), or a rule pack carries one
--    (R3-19). No levy besides GST is in force as shipped, and until R3-16 none can be: a list
--    holding another levy is refused (pricing/levies.ts, `leviesBeforeR316Problems`).
CREATE TABLE "tax_levy_rates" (
	"id" text PRIMARY KEY NOT NULL,
	"levy_code" text NOT NULL,
	"code" text NOT NULL,
	"rate_bps" integer NOT NULL,
	"specific_paise" bigint,
	"uqc" text,
	"effective_from" timestamp with time zone NOT NULL,
	"citation" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "tax_levy_rates_key_uq" UNIQUE NULLS NOT DISTINCT("levy_code","code","uqc","effective_from"),
	CONSTRAINT "tax_levy_rates_ck" CHECK ("tax_levy_rates"."levy_code" ~ '^[A-Z][A-Z0-9_]{1,39}$' and "tax_levy_rates"."levy_code" <> 'GST' and "tax_levy_rates"."code" ~ '^[0-9]{4,8}$' and "tax_levy_rates"."rate_bps" between 0 and 1000000 and ("tax_levy_rates"."specific_paise" is null or "tax_levy_rates"."specific_paise" between 0 and 100000000000) and ("tax_levy_rates"."specific_paise" is null) = ("tax_levy_rates"."uqc" is null) and ("tax_levy_rates"."uqc" is null or "tax_levy_rates"."uqc" ~ '^[A-Z]{3}$') and char_length("tax_levy_rates"."citation") between 1 and 500)
);
--> statement-breakpoint
CREATE TRIGGER tax_levy_rates_immutable BEFORE UPDATE OR DELETE ON tax_levy_rates
  FOR EACH ROW EXECUTE FUNCTION pricing_config_immutable();
--> statement-breakpoint
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000R315001', 'tax.levies.list', 'default', '[
     {"code": "GST", "name": "Goods and Services Tax", "invoiceLabel": "GST", "computation": "ad_valorem", "base": "taxable_value", "appliesTo": "both", "ledgerKey": "gst_output", "returnColumn": "gst"}
   ]',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (R3-15), pending CA review: GST as the one levy on supplies (CGST Act 2017 s.9, IGST Act 2017 s.5, from 1 July 2017). Compensation cess (GST (Compensation to States) Act 2017 s.8) is not listed: it ended on 1 February 2026 (adaptability.md §4.2); R3-19''s pack carries it as history once the CA confirms.',
    'Was code: GST as the only tax component on a line (pricing/compute.ts, adaptability.md §2).',
    'system', now(), 'system', now());
--> statement-breakpoint
-- Running instances reload the register (C9).
INSERT INTO config_revision (id, revision) VALUES (1, 1)
  ON CONFLICT (id) DO UPDATE SET revision = config_revision.revision + 1;
