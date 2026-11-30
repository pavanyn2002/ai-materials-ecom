-- Money edges (docs/design/money-edges.md, FG-12): an order's accepted goods paid out in parts
-- while a shortage keeps the rest held (M1), a return refunded after payout set off against the
-- supplier at Payments (M2), and Ops clearing a price increase stuck paid (M5). Chained on FG-05's
-- 0230; the lane rechains it at the batch. Additive; no personal data (ids, amounts, Ops' words).
CREATE TABLE "commerce_order_part_releases" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"seq" integer NOT NULL,
	"lines" jsonb NOT NULL,
	"released_paise" bigint NOT NULL,
	"fee_paise" bigint NOT NULL,
	"breakdown" jsonb NOT NULL,
	"request_key" text NOT NULL,
	"status" text NOT NULL,
	"payments_part" integer,
	"failure_code" text,
	"created_at" timestamp with time zone NOT NULL,
	"released_at" timestamp with time zone,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_order_part_releases_request_key_unique" UNIQUE("request_key"),
	CONSTRAINT "commerce_order_part_releases_ck" CHECK ("commerce_order_part_releases"."status" in ('asked', 'released', 'refused') and "commerce_order_part_releases"."seq" >= 1
        and "commerce_order_part_releases"."released_paise" > 0 and "commerce_order_part_releases"."fee_paise" >= 0 and "commerce_order_part_releases"."fee_paise" < "commerce_order_part_releases"."released_paise"
        and jsonb_typeof("commerce_order_part_releases"."lines") = 'array' and "commerce_order_part_releases"."version" >= 1
        and ("commerce_order_part_releases"."status" = 'released') = ("commerce_order_part_releases"."payments_part" is not null)
        and ("commerce_order_part_releases"."status" = 'released') = ("commerce_order_part_releases"."released_at" is not null)
        and ("commerce_order_part_releases"."status" <> 'refused' or "commerce_order_part_releases"."failure_code" is not null))
);
--> statement-breakpoint
ALTER TABLE "commerce_order_debit_notes" DROP CONSTRAINT "commerce_order_debit_notes_ck";--> statement-breakpoint
ALTER TABLE "commerce_order_debit_notes" ADD COLUMN "cleared_by" text;--> statement-breakpoint
ALTER TABLE "commerce_order_debit_notes" ADD COLUMN "cleared_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commerce_order_debit_notes" ADD COLUMN "clear_reason" text;--> statement-breakpoint
ALTER TABLE "commerce_order_debit_notes" ADD COLUMN "void_refund_id" text;--> statement-breakpoint
ALTER TABLE "commerce_payout_recoveries" ADD COLUMN "set_off_id" text;--> statement-breakpoint
ALTER TABLE "commerce_payout_recoveries" ADD COLUMN "set_off_refund_id" text;--> statement-breakpoint
ALTER TABLE "commerce_payout_recoveries" ADD COLUMN "set_off_attempt" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_payout_recoveries" ADD COLUMN "set_off_error" text;--> statement-breakpoint
ALTER TABLE "commerce_payout_recoveries" ADD COLUMN "set_off_tried_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commerce_order_part_releases" ADD CONSTRAINT "commerce_order_part_releases_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_order_part_releases_seq_uq" ON "commerce_order_part_releases" USING btree ("order_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_order_part_releases_asked_uq" ON "commerce_order_part_releases" USING btree ("order_id") WHERE "commerce_order_part_releases"."status" = 'asked';--> statement-breakpoint
CREATE INDEX "commerce_order_part_releases_seller_idx" ON "commerce_order_part_releases" USING btree ("seller_org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_payout_recoveries_set_off_uq" ON "commerce_payout_recoveries" USING btree ("set_off_id");--> statement-breakpoint
ALTER TABLE "commerce_order_debit_notes" ADD CONSTRAINT "commerce_order_debit_notes_ck" CHECK ("commerce_order_debit_notes"."status" in ('proposed', 'accepted', 'paid', 'issued', 'declined', 'withdrawn', 'lapsed', 'voided')
        and ("commerce_order_debit_notes"."status" <> 'voided' or ("commerce_order_debit_notes"."cleared_at" is not null and "commerce_order_debit_notes"."void_refund_id" is not null))
        and ("commerce_order_debit_notes"."cleared_at" is null) = ("commerce_order_debit_notes"."clear_reason" is null)
        and ("commerce_order_debit_notes"."clear_reason" is null or char_length("commerce_order_debit_notes"."clear_reason") between 3 and 500)
        and "commerce_order_debit_notes"."amount_paise" > 0 and jsonb_typeof("commerce_order_debit_notes"."lines") = 'array'
        and char_length("commerce_order_debit_notes"."reason") between 3 and 200 and "commerce_order_debit_notes"."attempt" >= 0 and "commerce_order_debit_notes"."version" >= 1
        and ("commerce_order_debit_notes"."status" = 'issued') = ("commerce_order_debit_notes"."invoice_id" is not null)
        and ("commerce_order_debit_notes"."invoice_id" is null) = ("commerce_order_debit_notes"."number" is null)
        and ("commerce_order_debit_notes"."status" not in ('paid', 'issued') or "commerce_order_debit_notes"."paid_at" is not null)
        and ("commerce_order_debit_notes"."status" <> 'accepted' or "commerce_order_debit_notes"."intent_id" is not null));