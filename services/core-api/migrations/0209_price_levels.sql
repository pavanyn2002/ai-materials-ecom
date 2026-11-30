CREATE TABLE "commerce_price_ladders" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"scope" text NOT NULL,
	"target" text NOT NULL,
	"brand_name" text,
	"slabs" jsonb NOT NULL,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_price_ladders_ck" CHECK ("commerce_price_ladders"."version" >= 1 and jsonb_typeof("commerce_price_ladders"."slabs") = 'array' and (
        ("commerce_price_ladders"."scope" = 'product' and "commerce_price_ladders"."brand_name" is null and "commerce_price_ladders"."target" like 'prd\_%')
        or ("commerce_price_ladders"."scope" = 'brand' and "commerce_price_ladders"."brand_name" is not null and length("commerce_price_ladders"."target") between 1 and 80)
      ))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_price_ladders_target_uq" ON "commerce_price_ladders" USING btree ("seller_org_id","scope","target");