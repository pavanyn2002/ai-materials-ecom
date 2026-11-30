CREATE TABLE "pricing_promotions" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"code" text,
	"benefit_kind" text NOT NULL,
	"benefit_bps" integer,
	"benefit_paise" bigint,
	"cap_paise" bigint,
	"min_goods_paise" bigint NOT NULL,
	"scope" jsonb NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"budget_paise" bigint NOT NULL,
	"reserved_paise" bigint DEFAULT 0 NOT NULL,
	"spent_paise" bigint DEFAULT 0 NOT NULL,
	"per_customer" integer NOT NULL,
	"total_uses" integer,
	"owner_ref" text,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pricing_promotions_ck" CHECK (("pricing_promotions"."kind" = 'coupon') = ("pricing_promotions"."code" is not null)
        and ("pricing_promotions"."benefit_kind" = 'percent' and "pricing_promotions"."benefit_bps" between 1 and 9000 and "pricing_promotions"."benefit_paise" is null
          or "pricing_promotions"."benefit_kind" = 'amount' and "pricing_promotions"."benefit_paise" > 0 and "pricing_promotions"."benefit_bps" is null and "pricing_promotions"."cap_paise" is null)
        and ("pricing_promotions"."cap_paise" is null or "pricing_promotions"."cap_paise" > 0)
        and "pricing_promotions"."min_goods_paise" >= 0 and "pricing_promotions"."ends_at" > "pricing_promotions"."starts_at"
        and "pricing_promotions"."budget_paise" > 0 and "pricing_promotions"."reserved_paise" >= 0 and "pricing_promotions"."spent_paise" >= 0
        and "pricing_promotions"."reserved_paise" + "pricing_promotions"."spent_paise" <= "pricing_promotions"."budget_paise"
        and "pricing_promotions"."per_customer" >= 1 and ("pricing_promotions"."total_uses" is null or "pricing_promotions"."total_uses" >= 1))
);
--> statement-breakpoint
CREATE TABLE "pricing_redemptions" (
	"id" text PRIMARY KEY NOT NULL,
	"promotion_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"checkout_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"returned_paise" bigint DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pricing_redemptions_ck" CHECK ("pricing_redemptions"."amount_paise" > 0 and "pricing_redemptions"."returned_paise" between 0 and "pricing_redemptions"."amount_paise")
);
--> statement-breakpoint
ALTER TABLE "pricing_redemptions" ADD CONSTRAINT "pricing_redemptions_promotion_id_pricing_promotions_id_fk" FOREIGN KEY ("promotion_id") REFERENCES "pricing_promotions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_promotions_code_uq" ON "pricing_promotions" USING btree ("code") WHERE "pricing_promotions"."code" is not null and "pricing_promotions"."status" <> 'ended';--> statement-breakpoint
CREATE INDEX "pricing_promotions_live_idx" ON "pricing_promotions" USING btree ("status","ends_at");--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_redemptions_checkout_uq" ON "pricing_redemptions" USING btree ("promotion_id","checkout_id");--> statement-breakpoint
CREATE INDEX "pricing_redemptions_customer_idx" ON "pricing_redemptions" USING btree ("promotion_id","customer_id");--> statement-breakpoint
CREATE INDEX "pricing_redemptions_reserved_idx" ON "pricing_redemptions" USING btree ("status","created_at");