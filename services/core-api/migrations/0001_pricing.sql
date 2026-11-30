CREATE TABLE "pricing_rules" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"scope" text NOT NULL,
	"rate_bps" integer,
	"amount_paise" bigint,
	"effective_from" timestamp with time zone NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tax_rates" (
	"code" text NOT NULL,
	"rate_bps" integer NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "tax_rates_code_effective_from_pk" PRIMARY KEY("code","effective_from")
);
--> statement-breakpoint
CREATE TABLE "trade_tiers" (
	"tier" text NOT NULL,
	"scope" text NOT NULL,
	"discount_bps" integer NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "trade_tiers_tier_scope_effective_from_pk" PRIMARY KEY("tier","scope","effective_from")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_rules_key_uq" ON "pricing_rules" USING btree ("kind","scope","effective_from");