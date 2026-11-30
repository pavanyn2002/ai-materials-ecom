CREATE TABLE "pricing_market_rate_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"lease_until" timestamp with time zone,
	"refreshed_on" text,
	"refreshed_at" timestamp with time zone,
	"trigger" text,
	"refreshed_by" text,
	"contracts" integer DEFAULT 0 NOT NULL,
	"bands_shown" integer DEFAULT 0 NOT NULL,
	"bands_withheld" integer DEFAULT 0 NOT NULL,
	"settings" jsonb,
	CONSTRAINT "pricing_market_rate_runs_id_ck" CHECK ("pricing_market_rate_runs"."id" = 'default'),
	CONSTRAINT "pricing_market_rate_runs_trigger_ck" CHECK ("pricing_market_rate_runs"."trigger" is null or "pricing_market_rate_runs"."trigger" in ('nightly', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "pricing_market_rate_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"min_contracts" integer NOT NULL,
	"min_vendors" integer NOT NULL,
	"max_vendor_share_bps" integer NOT NULL,
	"lookback_days" integer NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pricing_market_rate_settings_id_ck" CHECK ("pricing_market_rate_settings"."id" = 'default'),
	CONSTRAINT "pricing_market_rate_settings_bounds_ck" CHECK ("pricing_market_rate_settings"."min_contracts" between 10 and 1000 and "pricing_market_rate_settings"."min_vendors" between 3 and 100 and "pricing_market_rate_settings"."min_vendors" <= "pricing_market_rate_settings"."min_contracts" and "pricing_market_rate_settings"."max_vendor_share_bps" between 1000 and 5000 and "pricing_market_rate_settings"."lookback_days" between 30 and 1825)
);
--> statement-breakpoint
CREATE TABLE "pricing_market_rates" (
	"city_key" text NOT NULL,
	"city_name" text NOT NULL,
	"work_item_id" text NOT NULL,
	"unit" text NOT NULL,
	"contracts" integer NOT NULL,
	"vendors" integer NOT NULL,
	"status" text NOT NULL,
	"withheld_reason" text,
	"p25_paise" bigint,
	"p50_paise" bigint,
	"p75_paise" bigint,
	"refreshed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pricing_market_rates_city_key_work_item_id_unit_pk" PRIMARY KEY("city_key","work_item_id","unit"),
	CONSTRAINT "pricing_market_rates_band_ck" CHECK (("pricing_market_rates"."status" = 'shown' and "pricing_market_rates"."withheld_reason" is null and "pricing_market_rates"."p25_paise" is not null and "pricing_market_rates"."p50_paise" is not null and "pricing_market_rates"."p75_paise" is not null and 0 <= "pricing_market_rates"."p25_paise" and "pricing_market_rates"."p25_paise" <= "pricing_market_rates"."p50_paise" and "pricing_market_rates"."p50_paise" <= "pricing_market_rates"."p75_paise") or ("pricing_market_rates"."status" = 'withheld' and "pricing_market_rates"."withheld_reason" in ('too_few_contracts', 'too_few_vendors', 'vendor_dominates') and "pricing_market_rates"."p25_paise" is null and "pricing_market_rates"."p50_paise" is null and "pricing_market_rates"."p75_paise" is null)),
	CONSTRAINT "pricing_market_rates_counts_ck" CHECK ("pricing_market_rates"."contracts" >= 1 and "pricing_market_rates"."vendors" between 1 and "pricing_market_rates"."contracts")
);
