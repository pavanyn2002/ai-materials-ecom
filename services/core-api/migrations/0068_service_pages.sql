CREATE TABLE "catalogue_service_groups" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"summary" text,
	"image_id" text,
	"position" integer NOT NULL,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "catalogue_service_groups_ck" CHECK ("catalogue_service_groups"."code" ~ '^[a-z][a-z0-9_]{1,39}$' and "catalogue_service_groups"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length("catalogue_service_groups"."slug") <= 120 and char_length("catalogue_service_groups"."name") between 2 and 60 and ("catalogue_service_groups"."summary" is null or char_length("catalogue_service_groups"."summary") <= 300) and "catalogue_service_groups"."status" in ('active', 'archived'))
);
--> statement-breakpoint
CREATE TABLE "catalogue_service_pages" (
	"service_code" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"group_code" text,
	"headline" text NOT NULL,
	"summary" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"image_ids" text[] DEFAULT '{}' NOT NULL,
	"highlights" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"faqs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"seo_title" text,
	"seo_description" text,
	"status" text NOT NULL,
	"published_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "catalogue_service_pages_ck" CHECK ("catalogue_service_pages"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length("catalogue_service_pages"."slug") <= 120 and char_length("catalogue_service_pages"."headline") between 2 and 120 and char_length("catalogue_service_pages"."summary") between 2 and 300 and char_length("catalogue_service_pages"."body") <= 5000 and cardinality("catalogue_service_pages"."image_ids") <= 6 and jsonb_array_length("catalogue_service_pages"."highlights") <= 8 and jsonb_array_length("catalogue_service_pages"."steps") <= 8 and jsonb_array_length("catalogue_service_pages"."faqs") <= 20 and ("catalogue_service_pages"."seo_title" is null or char_length("catalogue_service_pages"."seo_title") <= 70) and ("catalogue_service_pages"."seo_description" is null or char_length("catalogue_service_pages"."seo_description") <= 160) and "catalogue_service_pages"."status" in ('draft', 'published') and ("catalogue_service_pages"."status" = 'draft' or "catalogue_service_pages"."published_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "catalogue_service_pages" ADD CONSTRAINT "catalogue_service_pages_service_code_catalogue_services_code_fk" FOREIGN KEY ("service_code") REFERENCES "catalogue_services"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalogue_service_pages" ADD CONSTRAINT "catalogue_service_pages_group_code_catalogue_service_groups_code_fk" FOREIGN KEY ("group_code") REFERENCES "catalogue_service_groups"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "catalogue_service_groups_slug_uq" ON "catalogue_service_groups" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "catalogue_service_pages_slug_uq" ON "catalogue_service_pages" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "catalogue_service_pages_group_idx" ON "catalogue_service_pages" USING btree ("group_code");