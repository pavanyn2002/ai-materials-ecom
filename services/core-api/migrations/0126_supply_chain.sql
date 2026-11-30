CREATE TABLE "network_brand_authorisations" (
	"id" text PRIMARY KEY NOT NULL,
	"brand_id" text NOT NULL,
	"partner_org_id" text NOT NULL,
	"role" text NOT NULL,
	"state_codes" text[] NOT NULL,
	"tier" text,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"revoked_by" text,
	"revoked_at" timestamp with time zone,
	"revoke_note" text,
	CONSTRAINT "network_brand_authorisations_ck" CHECK ("network_brand_authorisations"."role" in ('distributor', 'dealer') and "network_brand_authorisations"."status" in ('active', 'revoked') and cardinality("network_brand_authorisations"."state_codes") between 1 and 38 and ("network_brand_authorisations"."role" = 'dealer' or "network_brand_authorisations"."tier" is null) and (("network_brand_authorisations"."status" = 'revoked') = ("network_brand_authorisations"."revoked_at" is not null)))
);
--> statement-breakpoint
CREATE TABLE "network_brands" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"trademark_number" text NOT NULL,
	"status" text NOT NULL,
	"restricted_product_ids" text[] DEFAULT '{}' NOT NULL,
	"status_note" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "network_brands_ck" CHECK ("network_brands"."status" in ('pending', 'verified', 'rejected', 'revoked') and char_length("network_brands"."name") between 2 and 80 and "network_brands"."name_key" = lower("network_brands"."name") and cardinality("network_brands"."restricted_product_ids") <= 500)
);
--> statement-breakpoint
CREATE TABLE "pricing_b2b_price_list_items" (
	"list_id" text NOT NULL,
	"product_id" text NOT NULL,
	"discount_bps" integer NOT NULL,
	CONSTRAINT "pricing_b2b_price_list_items_pk" PRIMARY KEY("list_id","product_id"),
	CONSTRAINT "pricing_b2b_price_list_items_ck" CHECK ("pricing_b2b_price_list_items"."discount_bps" between 0 and 10000)
);
--> statement-breakpoint
CREATE TABLE "pricing_b2b_price_lists" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"brand_id" text NOT NULL,
	"tier" text NOT NULL,
	"brand_discount_bps" integer,
	"effective_from" timestamp with time zone NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pricing_b2b_price_lists_ck" CHECK ("pricing_b2b_price_lists"."brand_discount_bps" is null or "pricing_b2b_price_lists"."brand_discount_bps" between 0 and 10000)
);
--> statement-breakpoint
ALTER TABLE "network_brand_authorisations" ADD CONSTRAINT "network_brand_authorisations_brand_id_network_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "network_brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "network_brand_authorisations" ADD CONSTRAINT "network_brand_authorisations_partner_org_id_network_parties_org_id_fk" FOREIGN KEY ("partner_org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "network_brands" ADD CONSTRAINT "network_brands_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_b2b_price_list_items" ADD CONSTRAINT "pricing_b2b_price_list_items_list_id_pricing_b2b_price_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "pricing_b2b_price_lists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "network_brand_authorisations_active_uq" ON "network_brand_authorisations" USING btree ("brand_id","partner_org_id","role") WHERE "network_brand_authorisations"."status" = 'active';--> statement-breakpoint
CREATE INDEX "network_brand_authorisations_partner_idx" ON "network_brand_authorisations" USING btree ("partner_org_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "network_brands_name_uq" ON "network_brands" USING btree ("name_key") WHERE "network_brands"."status" in ('pending', 'verified');--> statement-breakpoint
CREATE INDEX "network_brands_org_idx" ON "network_brands" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "network_brands_queue_idx" ON "network_brands" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "pricing_b2b_price_lists_key_idx" ON "pricing_b2b_price_lists" USING btree ("seller_org_id","brand_id","tier","effective_from");