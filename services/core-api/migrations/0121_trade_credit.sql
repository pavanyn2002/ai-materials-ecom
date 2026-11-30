-- Trade credit (R2-20, trade-credit.md §2). The checkouts' pay_with check is NOT VALID: every row
-- already there has the default ('checkout'), so it cannot fail one, and migrations run in one
-- transaction, where a VALIDATE would scan under the same lock. The next release may VALIDATE it
-- (a lock that lets writes go on).
ALTER TABLE "financing_disbursals" DROP CONSTRAINT "financing_disbursals_ck";--> statement-breakpoint
ALTER TABLE "financing_disbursals" ALTER COLUMN "milestone_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "financing_disbursals" ALTER COLUMN "hold_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "pay_with" text DEFAULT 'checkout' NOT NULL;--> statement-breakpoint
ALTER TABLE "financing_disbursals" ADD COLUMN "checkout_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "financing_disbursals_checkout_uq" ON "financing_disbursals" USING btree ("checkout_id") WHERE "financing_disbursals"."checkout_id" is not null;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD CONSTRAINT "commerce_checkouts_pay_with_ck" CHECK ("commerce_checkouts"."pay_with" in ('checkout', 'trade_credit') and ("commerce_checkouts"."pay_with" = 'checkout' or ("commerce_checkouts"."buyer_org_id" is not null and "commerce_checkouts"."emi_plan" is null))) NOT VALID;--> statement-breakpoint
ALTER TABLE "financing_disbursals" ADD CONSTRAINT "financing_disbursals_ck" CHECK ("financing_disbursals"."amount_paise" > 0 and ("financing_disbursals"."milestone_id" is null) <> ("financing_disbursals"."checkout_id" is null) and ("financing_disbursals"."milestone_id" is null) = ("financing_disbursals"."hold_id" is null));