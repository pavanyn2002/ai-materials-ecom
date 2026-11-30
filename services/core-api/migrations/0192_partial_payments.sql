-- A deposit at checkout and the balance later (docs/design/partial-payments.md; plan
-- TD-16). Written by hand, as drizzle-kit would write it. Chained on 0191 (batch/13's last); the
-- lane rechains it at the batch.
--
-- commerce_order_balances: a supplier order placed with a deposit: its frozen terms (percentage,
-- deposit, balance, when it falls due and the days to pay), whether the balance is owed, paid or
-- cancelled with its order, and the open or last balance payment at Payments (D2 to D8). No
-- personal data: ids, amounts and times.
-- commerce_order_exceptions: the kind `balance_overdue` (D7), with every kind of 0191.
CREATE TABLE "commerce_order_balances" (
	"order_id" text PRIMARY KEY NOT NULL,
	"checkout_id" text NOT NULL,
	"percent_bps" integer NOT NULL,
	"deposit_paise" bigint NOT NULL,
	"balance_paise" bigint NOT NULL,
	"due_rule" text NOT NULL,
	"pay_days" integer NOT NULL,
	"status" text NOT NULL,
	"intent_id" text,
	"intent_expires_at" timestamp with time zone,
	"attempt" integer NOT NULL,
	"paid_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"overdue_at" timestamp with time zone,
	"swept_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_order_balances_ck" CHECK ("commerce_order_balances"."status" in ('due', 'paid', 'cancelled') and "commerce_order_balances"."due_rule" in ('before_dispatch', 'on_delivery') and "commerce_order_balances"."percent_bps" between 1 and 9999 and "commerce_order_balances"."deposit_paise" > 0 and "commerce_order_balances"."balance_paise" > 0 and "commerce_order_balances"."pay_days" between 1 and 90 and "commerce_order_balances"."attempt" >= 0 and ("commerce_order_balances"."status" = 'paid') = ("commerce_order_balances"."paid_at" is not null) and ("commerce_order_balances"."status" = 'cancelled') = ("commerce_order_balances"."cancelled_at" is not null) and ("commerce_order_balances"."intent_id" is null) = ("commerce_order_balances"."intent_expires_at" is null) and "commerce_order_balances"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "commerce_order_exceptions" DROP CONSTRAINT "commerce_order_exceptions_ck";--> statement-breakpoint
ALTER TABLE "commerce_order_exceptions" ADD CONSTRAINT "commerce_order_exceptions_ck" CHECK ("commerce_order_exceptions"."kind" in ('acceptance_due', 'late', 'delivery_failed', 'proof_pending', 'pickup_unconfirmed', 'returned_to_seller', 'damage', 'return_stuck', 'supplier_delay', 'supplier_cancelled', 'recipient_unavailable', 'shortage', 'quality_hold', 'return_response', 'refund_failed', 'handover_disputed', 'payment_mismatch', 'invoice_mismatch', 'balance_overdue') and "commerce_order_exceptions"."source" in ('derived', 'reported') and "commerce_order_exceptions"."status" in ('open', 'resolved') and "commerce_order_exceptions"."occurrence" >= 1 and "commerce_order_exceptions"."escalation_level" between 0 and 2 and ("commerce_order_exceptions"."escalation_level" = 0) = ("commerce_order_exceptions"."escalated_at" is null) and ("commerce_order_exceptions"."escalation_level" = 0) = ("commerce_order_exceptions"."escalation_reason" is null) and ("commerce_order_exceptions"."owner_id" is null) = ("commerce_order_exceptions"."assigned_at" is null) and ("commerce_order_exceptions"."status" = 'resolved') = ("commerce_order_exceptions"."resolved_at" is not null) and ("commerce_order_exceptions"."status" = 'resolved') = ("commerce_order_exceptions"."resolution" is not null) and ("commerce_order_exceptions"."evidence" is null or char_length("commerce_order_exceptions"."evidence") between 1 and 1000) and ("commerce_order_exceptions"."note" is null or char_length("commerce_order_exceptions"."note") <= 500) and ("commerce_order_exceptions"."next_step_note" is null or char_length("commerce_order_exceptions"."next_step_note") between 1 and 500) and "commerce_order_exceptions"."resolve_by" >= "commerce_order_exceptions"."respond_by" and "commerce_order_exceptions"."version" >= 1);--> statement-breakpoint
ALTER TABLE "commerce_order_balances" ADD CONSTRAINT "commerce_order_balances_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_order_balances_sweep_idx" ON "commerce_order_balances" USING btree ("status","swept_at");--> statement-breakpoint
CREATE INDEX "commerce_order_balances_checkout_idx" ON "commerce_order_balances" USING btree ("checkout_id");
