CREATE TABLE "aftersales_warranties" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"kind" text NOT NULL,
	"source_kind" text NOT NULL,
	"source_id" text NOT NULL,
	"line_no" integer,
	"variant_id" text,
	"product_id" text,
	"service_code" text,
	"title" text NOT NULL,
	"party_org_id" text NOT NULL,
	"address_id" text NOT NULL,
	"months" integer NOT NULL,
	"terms" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"document_ids" text[] DEFAULT '{}' NOT NULL,
	"status" text NOT NULL,
	"void_reason" text,
	"void_note" text,
	"reminded_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "aftersales_warranties_ck" CHECK ("aftersales_warranties"."kind" in ('product', 'service')
        and "aftersales_warranties"."source_kind" in ('order_line', 'project', 'quick_job')
        and "aftersales_warranties"."status" in ('active', 'expired', 'void')
        and ("aftersales_warranties"."kind" = 'product') = ("aftersales_warranties"."source_kind" = 'order_line')
        and (("aftersales_warranties"."source_kind" = 'order_line') = ("aftersales_warranties"."line_no" is not null and "aftersales_warranties"."variant_id" is not null and "aftersales_warranties"."product_id" is not null))
        and (("aftersales_warranties"."kind" = 'service') = ("aftersales_warranties"."service_code" is not null))
        and "aftersales_warranties"."months" between 1 and 120
        and char_length("aftersales_warranties"."terms") between 1 and 2000
        and char_length("aftersales_warranties"."title") between 1 and 200
        and "aftersales_warranties"."ends_on" >= "aftersales_warranties"."starts_on"
        and cardinality("aftersales_warranties"."document_ids") <= 10
        and (("aftersales_warranties"."status" = 'void') = ("aftersales_warranties"."void_reason" is not null)))
);
--> statement-breakpoint
ALTER TABLE "catalogue_products" ADD COLUMN "warranty_months" integer;--> statement-breakpoint
ALTER TABLE "catalogue_products" ADD COLUMN "warranty_terms" text;--> statement-breakpoint
ALTER TABLE "catalogue_services" ADD COLUMN "warranty_months" integer;--> statement-breakpoint
ALTER TABLE "catalogue_services" ADD COLUMN "warranty_terms" text;--> statement-breakpoint
CREATE UNIQUE INDEX "aftersales_warranties_source_uq" ON "aftersales_warranties" USING btree ("source_kind","source_id",coalesce("line_no", 0));--> statement-breakpoint
CREATE INDEX "aftersales_warranties_customer_idx" ON "aftersales_warranties" USING btree ("customer_id","ends_on");--> statement-breakpoint
CREATE INDEX "aftersales_warranties_status_idx" ON "aftersales_warranties" USING btree ("status","ends_on");--> statement-breakpoint
ALTER TABLE "catalogue_products" ADD CONSTRAINT "catalogue_products_warranty_ck" CHECK (("catalogue_products"."warranty_months" is null) = ("catalogue_products"."warranty_terms" is null) and ("catalogue_products"."warranty_months" is null or "catalogue_products"."warranty_months" between 1 and 120) and ("catalogue_products"."warranty_terms" is null or char_length("catalogue_products"."warranty_terms") between 1 and 2000));--> statement-breakpoint
ALTER TABLE "catalogue_services" ADD CONSTRAINT "catalogue_services_warranty_ck" CHECK (("catalogue_services"."warranty_months" is null) = ("catalogue_services"."warranty_terms" is null) and ("catalogue_services"."warranty_months" is null or "catalogue_services"."warranty_months" between 1 and 120) and ("catalogue_services"."warranty_terms" is null or char_length("catalogue_services"."warranty_terms") between 1 and 2000));