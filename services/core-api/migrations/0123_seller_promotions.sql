ALTER TABLE "pricing_promotions" ADD COLUMN "funder" text DEFAULT 'brand' NOT NULL;--> statement-breakpoint
ALTER TABLE "pricing_promotions" ADD COLUMN "seller_org_id" text;--> statement-breakpoint
CREATE INDEX "pricing_promotions_seller_idx" ON "pricing_promotions" USING btree ("seller_org_id","status");--> statement-breakpoint
ALTER TABLE "pricing_promotions" ADD CONSTRAINT "pricing_promotions_funder_ck" CHECK ("pricing_promotions"."funder" in ('brand', 'seller')
        and ("pricing_promotions"."funder" = 'seller') = ("pricing_promotions"."seller_org_id" is not null)
        and ("pricing_promotions"."funder" = 'brand' or ("pricing_promotions"."kind" in ('coupon', 'automatic') and "pricing_promotions"."owner_ref" is null)));