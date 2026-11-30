CREATE TABLE "catalogue_package_quotes" (
	"id" text PRIMARY KEY NOT NULL,
	"package_id" text NOT NULL,
	"package_version" integer NOT NULL,
	"city" text NOT NULL,
	"quantity" text NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_ref" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"total_paise" bigint NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalogue_packages" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"service_code" text NOT NULL,
	"name" text NOT NULL,
	"summary" text NOT NULL,
	"tier" text,
	"kind" text NOT NULL,
	"unit" text NOT NULL,
	"min_quantity" text NOT NULL,
	"max_quantity" text NOT NULL,
	"lines" jsonb NOT NULL,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "catalogue_packages_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "catalogue_package_quotes" ADD CONSTRAINT "catalogue_package_quotes_package_id_catalogue_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "catalogue_packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalogue_packages" ADD CONSTRAINT "catalogue_packages_service_code_catalogue_services_code_fk" FOREIGN KEY ("service_code") REFERENCES "catalogue_services"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalogue_package_quotes_subject_idx" ON "catalogue_package_quotes" USING btree ("subject_kind","subject_ref");