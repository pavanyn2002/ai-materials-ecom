CREATE TABLE "catalogue_collections" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"status" text NOT NULL,
	"product_ids" text[] NOT NULL,
	"published_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "catalogue_collections_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "catalogue_services" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"trade" text NOT NULL,
	"sac_code" text NOT NULL,
	"description" text NOT NULL,
	"status" text NOT NULL,
	"position" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalogue_work_items" (
	"id" text PRIMARY KEY NOT NULL,
	"service_code" text NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"description" text NOT NULL,
	"includes_materials" boolean NOT NULL,
	"status" text NOT NULL,
	"position" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "catalogue_work_items" ADD CONSTRAINT "catalogue_work_items_service_code_catalogue_services_code_fk" FOREIGN KEY ("service_code") REFERENCES "catalogue_services"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "catalogue_work_items_name_uq" ON "catalogue_work_items" USING btree ("service_code","name");