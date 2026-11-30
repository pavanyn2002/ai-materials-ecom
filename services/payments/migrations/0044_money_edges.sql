-- Money edges (docs/design/money-edges.md, FG-12): part releases of a hold (M1), refunds after
-- payout set off against the payee (M2), and the bank's UTR on transfer credits and payouts (M3).
-- Chained on FG-05's 0041; the lane rechains it at the batch. Additive: existing rows keep their
-- meaning (a release without a part number is the hold's whole or final release). No personal
-- data is added (a UTR is a bank reference, not a person's).
CREATE TABLE "set_off_recoveries" (
	"id" text PRIMARY KEY NOT NULL,
	"set_off_id" text NOT NULL,
	"release_id" text NOT NULL,
	"hold_id" text NOT NULL,
	"payee_ref" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"entry_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "set_off_recoveries_amount_ck" CHECK ("set_off_recoveries"."amount_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "set_offs" (
	"id" text PRIMARY KEY NOT NULL,
	"payee_ref" text NOT NULL,
	"payee_kind" text NOT NULL,
	"hold_id" text NOT NULL,
	"refund_id" text NOT NULL,
	"source_ref" text NOT NULL,
	"reason" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"recovered_paise" bigint DEFAULT 0 NOT NULL,
	"written_off_paise" bigint DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"entry_id" text NOT NULL,
	"write_off_requested_by" text,
	"write_off_requested_at" timestamp with time zone,
	"write_off_note" text,
	"written_off_by" text,
	"written_off_at" timestamp with time zone,
	"write_off_entry_id" text,
	"cancelled_at" timestamp with time zone,
	"opened_by" text NOT NULL,
	"request_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "set_offs_refund_id_unique" UNIQUE("refund_id"),
	CONSTRAINT "set_offs_request_key_unique" UNIQUE("request_key"),
	CONSTRAINT "set_offs_ck" CHECK ("set_offs"."amount_paise" > 0 and "set_offs"."recovered_paise" >= 0 and "set_offs"."written_off_paise" >= 0
        and "set_offs"."recovered_paise" + "set_offs"."written_off_paise" <= "set_offs"."amount_paise"
        and "set_offs"."status" in ('open', 'recovered', 'written_off', 'cancelled')
        and ("set_offs"."status" = 'recovered') = ("set_offs"."recovered_paise" = "set_offs"."amount_paise")
        and ("set_offs"."status" = 'written_off') = ("set_offs"."written_off_paise" > 0)
        and ("set_offs"."status" <> 'cancelled' or "set_offs"."recovered_paise" = 0))
);
--> statement-breakpoint
ALTER TABLE "release_breakdowns" DROP CONSTRAINT "release_breakdowns_hold_id_unique";--> statement-breakpoint
DROP INDEX "invoices_hold_kind_uq";--> statement-breakpoint
ALTER TABLE "bank_transfer_credits" ADD COLUMN "utr" text;--> statement-breakpoint
ALTER TABLE "holds" ADD COLUMN "released_in_parts_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "utr" text;--> statement-breakpoint
ALTER TABLE "release_breakdowns" ADD COLUMN "part" integer;--> statement-breakpoint
ALTER TABLE "release_breakdowns" ADD COLUMN "request_key" text;--> statement-breakpoint
ALTER TABLE "release_breakdowns" ADD COLUMN "request_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "set_off_recoveries_uq" ON "set_off_recoveries" USING btree ("set_off_id","release_id");--> statement-breakpoint
CREATE INDEX "set_off_recoveries_payee_idx" ON "set_off_recoveries" USING btree ("payee_ref","created_at");--> statement-breakpoint
CREATE INDEX "set_offs_payee_idx" ON "set_offs" USING btree ("payee_ref","status","created_at");--> statement-breakpoint
CREATE INDEX "set_offs_status_idx" ON "set_offs" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "set_offs_source_uq" ON "set_offs" USING btree ("opened_by","source_ref") WHERE "set_offs"."status" <> 'cancelled';--> statement-breakpoint
CREATE UNIQUE INDEX "release_breakdowns_final_uq" ON "release_breakdowns" USING btree ("hold_id") WHERE "release_breakdowns"."part" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "release_breakdowns_part_uq" ON "release_breakdowns" USING btree ("hold_id","part") WHERE "release_breakdowns"."part" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_hold_kind_uq" ON "invoices" USING btree ("hold_id","kind",coalesce("entry_id", '')) WHERE "invoices"."kind" not in ('credit_note', 'debit_note');--> statement-breakpoint
ALTER TABLE "release_breakdowns" ADD CONSTRAINT "release_breakdowns_request_key_unique" UNIQUE("request_key");--> statement-breakpoint
ALTER TABLE "holds" ADD CONSTRAINT "holds_parts_ck" CHECK (released_in_parts_paise >= 0 and refunded_paise + released_in_parts_paise <= amount_paise);--> statement-breakpoint
ALTER TABLE "release_breakdowns" ADD CONSTRAINT "release_breakdowns_part_ck" CHECK (("release_breakdowns"."part" is null and "release_breakdowns"."request_key" is null) or ("release_breakdowns"."part" >= 1 and "release_breakdowns"."request_key" is not null and "release_breakdowns"."request_hash" is not null));