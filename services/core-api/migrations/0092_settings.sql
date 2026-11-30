CREATE TABLE "config_revision" (
	"id" smallint PRIMARY KEY NOT NULL,
	"revision" bigint NOT NULL,
	CONSTRAINT "config_revision_ck" CHECK ("config_revision"."id" = 1 and "config_revision"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "config_values" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"scope" text NOT NULL,
	"value" jsonb NOT NULL,
	"valid_from" timestamp with time zone,
	"status" text NOT NULL,
	"approval" text NOT NULL,
	"citation" text,
	"note" text,
	"pack_id" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"activated_by" text,
	"activated_at" timestamp with time zone,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	CONSTRAINT "config_values_ck" CHECK ("config_values"."status" in ('draft', 'active', 'rejected', 'withdrawn')
        and "config_values"."approval" in ('one', 'two')
        and char_length("config_values"."key") <= 100 and char_length("config_values"."scope") <= 200
        and ("config_values"."status" <> 'active' or ("config_values"."valid_from" is not null and "config_values"."activated_by" is not null))
        and ("config_values"."approval" = 'one' or "config_values"."created_by" = 'system' or "config_values"."activated_by" is null or "config_values"."activated_by" <> "config_values"."created_by")
        and ("config_values"."citation" is null or char_length("config_values"."citation") <= 500)
        and ("config_values"."note" is null or char_length("config_values"."note") <= 500))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "config_values_active_uq" ON "config_values" USING btree ("key","scope","valid_from") WHERE "config_values"."status" = 'active';--> statement-breakpoint
CREATE INDEX "config_values_drafts_idx" ON "config_values" USING btree ("created_at") WHERE "config_values"."status" = 'draft';--> statement-breakpoint
CREATE INDEX "config_values_key_idx" ON "config_values" USING btree ("key","scope","created_at");