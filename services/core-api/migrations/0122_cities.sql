CREATE TABLE "city_registry" (
	"slug" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"state_code" text NOT NULL,
	"status" text NOT NULL,
	"pincode_prefixes" text[] DEFAULT '{}' NOT NULL,
	"aliases" text[] DEFAULT '{}' NOT NULL,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"launched_at" timestamp with time zone,
	CONSTRAINT "city_registry_ck" CHECK ("city_registry"."slug" ~ '^[a-z]+(-[a-z]+)*$' and char_length("city_registry"."slug") between 2 and 40
        and "city_registry"."state_code" ~ '^[0-9]{2}$'
        and "city_registry"."status" in ('planned', 'live', 'paused')
        and cardinality("city_registry"."pincode_prefixes") <= 50
        and cardinality("city_registry"."aliases") <= 10
        and ("city_registry"."status" = 'planned' or "city_registry"."launched_at" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "city_registry_name_uq" ON "city_registry" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "commerce_rfqs_pincode_idx" ON "commerce_rfqs" USING btree ("pincode" text_pattern_ops);--> statement-breakpoint
CREATE INDEX "logistics_shipments_pincode_idx" ON "logistics_shipments" USING btree ("delivery_pincode" text_pattern_ops);--> statement-breakpoint
CREATE INDEX "materials_orders_pincode_idx" ON "materials_orders" USING btree ("pincode" text_pattern_ops);--> statement-breakpoint
CREATE INDEX "projects_pincode_idx" ON "projects" USING btree ("pincode" text_pattern_ops);--> statement-breakpoint
CREATE INDEX "quick_jobs_pincode_idx" ON "quick_jobs" USING btree ("pincode" text_pattern_ops);--> statement-breakpoint
-- The home city as R1 and R2 served it (docs/design/cities.md §2, M2): live, its service area
-- Bengaluru Urban and Rural (the 560, 561 and 562 PIN codes), spelt Bangalore too. Other cities
-- are added in Ops (Hyderabad and Chennai only by the local seed, D30).
INSERT INTO "city_registry" ("slug", "name", "state_code", "status", "pincode_prefixes", "aliases", "version", "created_by", "created_at", "updated_at", "launched_at")
VALUES ('bengaluru', 'Bengaluru', '29', 'live', '{560,561,562}', '{Bangalore}', 1, 'system', now(), now(), now())
ON CONFLICT DO NOTHING;
