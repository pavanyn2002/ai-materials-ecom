-- Saved purchases, a site's address and a checkout for a site (docs/design/purchasing.md §7, P5 to
-- P9; plan TD-04, the TD-01 audit §3 row TD-04 and §4.2). Written by hand, as drizzle-kit
-- would write it; its snapshot follows 0173's (0174 is another branch's).
--
-- commerce_saved_purchases: what a member who prepares a business's purchases saved from their
-- cart, or from a paid order of the business for another site, and hands to one who places them.
-- commerce_saved_purchase_revisions: each save's lines (variant, units, the seller chosen, the
-- price at the site when saved, the BOQ rows carried), written once and never changed.
--
-- commerce_procurement_contexts gains site_address_id: the site, one of the business's own
-- addresses in Identity (no foreign key: Identity is another service; checked when set and used).
-- commerce_checkouts gains procurement_context_id: the business's site a checkout was bought for
-- and delivered to; one of its frozen terms. Every existing row keeps null in both.
--
-- Settings commerce.purchases.max_live and .max_lines are code defaults (settings.ts); the
-- permission org:purchases:place is Identity's code (roles.ts). No config row.
CREATE TABLE "commerce_saved_purchase_revisions" (
	"purchase_id" text NOT NULL,
	"revision" integer NOT NULL,
	"lines" jsonb NOT NULL,
	"note" text,
	"saved_by" text NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_saved_purchase_revisions_purchase_id_revision_pk" PRIMARY KEY("purchase_id","revision"),
	CONSTRAINT "commerce_saved_purchase_revisions_ck" CHECK ("commerce_saved_purchase_revisions"."revision" >= 1 and jsonb_typeof("commerce_saved_purchase_revisions"."lines") = 'array' and jsonb_array_length("commerce_saved_purchase_revisions"."lines") between 1 and 200 and ("commerce_saved_purchase_revisions"."note" is null or char_length("commerce_saved_purchase_revisions"."note") between 1 and 300))
);
--> statement-breakpoint
CREATE TABLE "commerce_saved_purchases" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"procurement_context_id" text,
	"name" text NOT NULL,
	"origin" text NOT NULL,
	"origin_checkout_id" text,
	"city" text NOT NULL,
	"pincode" text,
	"status" text NOT NULL,
	"revision" integer NOT NULL,
	"prepared_by" text NOT NULL,
	"handed_at" timestamp with time zone,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"return_note" text,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_saved_purchases_ck" CHECK ("commerce_saved_purchases"."status" in ('saved', 'handed', 'returned', 'taken', 'withdrawn') and "commerce_saved_purchases"."origin" in ('cart', 'reorder') and ("commerce_saved_purchases"."origin" = 'reorder') = ("commerce_saved_purchases"."origin_checkout_id" is not null) and char_length("commerce_saved_purchases"."name") between 1 and 80 and "commerce_saved_purchases"."revision" >= 1 and "commerce_saved_purchases"."version" >= 1 and ("commerce_saved_purchases"."pincode" is null or "commerce_saved_purchases"."pincode" ~ '^[1-9][0-9]{5}$') and ("commerce_saved_purchases"."status" <> 'handed' or "commerce_saved_purchases"."handed_at" is not null) and ("commerce_saved_purchases"."status" not in ('taken', 'returned') or ("commerce_saved_purchases"."decided_by" is not null and "commerce_saved_purchases"."decided_at" is not null)) and ("commerce_saved_purchases"."return_note" is null or char_length("commerce_saved_purchases"."return_note") between 1 and 300))
);
--> statement-breakpoint
ALTER TABLE "commerce_procurement_contexts" ADD COLUMN "site_address_id" text;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "procurement_context_id" text;--> statement-breakpoint
ALTER TABLE "commerce_saved_purchase_revisions" ADD CONSTRAINT "commerce_saved_purchase_revisions_purchase_id_commerce_saved_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "commerce_saved_purchases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_saved_purchases" ADD CONSTRAINT "commerce_saved_purchases_context_fk" FOREIGN KEY ("procurement_context_id") REFERENCES "commerce_procurement_contexts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_saved_purchases_org_idx" ON "commerce_saved_purchases" USING btree ("buyer_org_id","status","updated_at");--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD CONSTRAINT "commerce_checkouts_context_fk" FOREIGN KEY ("procurement_context_id") REFERENCES "commerce_procurement_contexts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_checkouts_context_idx" ON "commerce_checkouts" USING btree ("procurement_context_id") WHERE "commerce_checkouts"."procurement_context_id" is not null;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD CONSTRAINT "commerce_checkouts_context_ck" CHECK ("commerce_checkouts"."procurement_context_id" is null or "commerce_checkouts"."buyer_org_id" is not null);--> statement-breakpoint
-- The site a checkout was bought for is one of its frozen terms too (0138's list and it).
CREATE OR REPLACE FUNCTION commerce_checkout_terms_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.id = OLD.id
    AND NEW.customer_id = OLD.customer_id
    AND NEW.address_id = OLD.address_id
    AND NEW.city = OLD.city
    AND NEW.pincode = OLD.pincode
    AND NEW.site_state_code = OLD.site_state_code
    AND NEW.buyer_org_id IS NOT DISTINCT FROM OLD.buyer_org_id
    AND NEW.buyer IS NOT DISTINCT FROM OLD.buyer
    AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id
    AND NEW.procurement_context_id IS NOT DISTINCT FROM OLD.procurement_context_id
    AND NEW.taxable_paise = OLD.taxable_paise
    AND NEW.gst_paise = OLD.gst_paise
    AND NEW.levy_paise = OLD.levy_paise
    AND NEW.goods_paise = OLD.goods_paise
    AND NEW.freight_paise = OLD.freight_paise
    AND NEW.freight_gst_paise = OLD.freight_gst_paise
    AND NEW.total_paise = OLD.total_paise
    AND NEW.intent_id = OLD.intent_id
    AND NEW.pricing_version = OLD.pricing_version
    AND NEW.priced_at = OLD.priced_at
    AND NEW.installation_paise = OLD.installation_paise
    AND NEW.rfq_id IS NOT DISTINCT FROM OLD.rfq_id
    AND NEW.pickup_location_ids = OLD.pickup_location_ids
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'checkout terms are frozen (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
