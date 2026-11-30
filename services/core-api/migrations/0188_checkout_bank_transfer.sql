-- A material checkout paid by the buyer's bank transfer (docs/design/material-bank-transfer.md;
-- plan TD-13). Written by hand, as drizzle-kit would write it.
--
-- commerce_checkouts: `pay_with` may be `bank_transfer` (T1), never with a no-cost EMI plan (T2);
-- trade credit still needs the business and no EMI plan. The account itself lives at Payments; no
-- personal data is added.
ALTER TABLE "commerce_checkouts" DROP CONSTRAINT "commerce_checkouts_pay_with_ck";--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD CONSTRAINT "commerce_checkouts_pay_with_ck" CHECK ("commerce_checkouts"."pay_with" in ('checkout', 'trade_credit', 'bank_transfer') and ("commerce_checkouts"."pay_with" = 'checkout' or ("commerce_checkouts"."pay_with" = 'trade_credit' and "commerce_checkouts"."buyer_org_id" is not null and "commerce_checkouts"."emi_plan" is null) or ("commerce_checkouts"."pay_with" = 'bank_transfer' and "commerce_checkouts"."emi_plan" is null)));
