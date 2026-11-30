-- Providers from the console (docs/design/adaptability.md §8, D-ADAPT-14; R3-32). A
-- `provider_instance` item (config_items) names an adapter, its non-secret settings and the Secrets
-- Manager names of its credentials; it activates only after a passed test of that revision within
-- 24 hours, kept here: the result only (ok, or a reason from a fixed list), never a secret, a
-- setting or a provider's answer. Records that call a provider after they are made keep the
-- instance that started them, so a switch sends new work to the new instance while booked
-- shipments, sent envelopes, lending applications and background checks finish on theirs; null is
-- the environment's default provider, which every row before this release used.
CREATE TABLE "provider_tests" (
	"id" text PRIMARY KEY NOT NULL,
	"item_id" text NOT NULL,
	"key" text NOT NULL,
	"revision" integer NOT NULL,
	"adapter" text NOT NULL,
	"ok" boolean NOT NULL,
	"reason" text,
	"tested_by" text NOT NULL,
	"tested_at" timestamp with time zone NOT NULL,
	CONSTRAINT "provider_tests_ck" CHECK ("provider_tests"."ok" = ("provider_tests"."reason" is null)
        and ("provider_tests"."reason" is null or "provider_tests"."reason" ~ '^[a-z_]{1,40}$')
        and "provider_tests"."revision" >= 1)
);
--> statement-breakpoint
ALTER TABLE "provider_tests" ADD CONSTRAINT "provider_tests_item_id_config_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "config_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "provider_tests_item_idx" ON "provider_tests" USING btree ("item_id","tested_at");--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD COLUMN "provider_instance" text;--> statement-breakpoint
ALTER TABLE "project_signatures" ADD COLUMN "provider_instance" text;--> statement-breakpoint
ALTER TABLE "financing_applications" ADD COLUMN "provider_instance" text;--> statement-breakpoint
ALTER TABLE "background_checks" ADD COLUMN "provider_instance" text;
