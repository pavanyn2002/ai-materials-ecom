CREATE TABLE "commerce_boq_imports" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"name" text NOT NULL,
	"source" text NOT NULL,
	"source_ref" text,
	"status" text NOT NULL,
	"rows" jsonb NOT NULL,
	"carted_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_boq_imports_ck" CHECK ("commerce_boq_imports"."status" in ('review', 'carted', 'discarded') and "commerce_boq_imports"."source" in ('upload', 'template', 'board') and ("commerce_boq_imports"."source" = 'upload') = ("commerce_boq_imports"."source_ref" is null) and char_length("commerce_boq_imports"."name") between 1 and 80 and jsonb_typeof("commerce_boq_imports"."rows") = 'array' and jsonb_array_length("commerce_boq_imports"."rows") between 1 and 200 and ("commerce_boq_imports"."status" <> 'carted' or "commerce_boq_imports"."carted_at" is not null))
);
--> statement-breakpoint
CREATE INDEX "commerce_boq_imports_customer_idx" ON "commerce_boq_imports" USING btree ("customer_id","created_at");