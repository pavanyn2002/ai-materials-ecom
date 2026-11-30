CREATE TABLE "commerce_price_alerts" (
	"id" text PRIMARY KEY NOT NULL,
	"watch_id" text NOT NULL,
	"user_id" text NOT NULL,
	"week" text NOT NULL,
	"from_paise" bigint NOT NULL,
	"to_paise" bigint NOT NULL,
	"change_bps" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"read_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "commerce_price_terms" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"vendor_org_id" text NOT NULL,
	"lines" jsonb NOT NULL,
	"band_bps" integer NOT NULL,
	"status" text NOT NULL,
	"proposed_by" text NOT NULL,
	"proposed_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	CONSTRAINT "commerce_price_terms_ck" CHECK ("commerce_price_terms"."status" in ('proposed', 'agreed', 'declined', 'withdrawn', 'replaced')
        and "commerce_price_terms"."band_bps" between 0 and 2000 and jsonb_typeof("commerce_price_terms"."lines") = 'array'
        and (("commerce_price_terms"."status" = 'proposed') = ("commerce_price_terms"."decided_at" is null)))
);
--> statement-breakpoint
CREATE TABLE "commerce_price_watches" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"city" text NOT NULL,
	"threshold_bps" integer NOT NULL,
	"baseline_paise" bigint,
	"baseline_week" text,
	"label" text,
	"status" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"stopped_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	CONSTRAINT "commerce_price_watches_ck" CHECK ("commerce_price_watches"."status" in ('active', 'stopped') and "commerce_price_watches"."threshold_bps" between 100 and 5000
        and ("commerce_price_watches"."baseline_paise" is null) = ("commerce_price_watches"."baseline_week" is null)
        and ("commerce_price_watches"."label" is null or char_length("commerce_price_watches"."label") between 1 and 120)
        and (("commerce_price_watches"."status" = 'stopped') = ("commerce_price_watches"."stopped_at" is not null)))
);
--> statement-breakpoint
ALTER TABLE "commerce_price_alerts" ADD CONSTRAINT "commerce_price_alerts_watch_id_commerce_price_watches_id_fk" FOREIGN KEY ("watch_id") REFERENCES "commerce_price_watches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_price_alerts_week_uq" ON "commerce_price_alerts" USING btree ("watch_id","week");--> statement-breakpoint
CREATE INDEX "commerce_price_alerts_user_idx" ON "commerce_price_alerts" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_price_terms_proposed_uq" ON "commerce_price_terms" USING btree ("project_id") WHERE "commerce_price_terms"."status" = 'proposed';--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_price_terms_agreed_uq" ON "commerce_price_terms" USING btree ("project_id") WHERE "commerce_price_terms"."status" = 'agreed';--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_price_watches_live_uq" ON "commerce_price_watches" USING btree ("user_id","variant_id","city") WHERE "commerce_price_watches"."status" = 'active';--> statement-breakpoint
CREATE INDEX "commerce_price_watches_sweep_idx" ON "commerce_price_watches" USING btree ("status","checked_at");