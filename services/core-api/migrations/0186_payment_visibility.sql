-- Buyer payment and supplier payout visibility, and reconciliation exceptions
-- (docs/design/payment-visibility.md; plan TD-12). Written by hand, as drizzle-kit would
-- write it.
--
-- commerce_order_exceptions: the kind `payment_mismatch` (Y5), with every kind of 0185.
-- commerce_order_exception_actions: the action `retried` (Y6, Y7: a recheck, or a stuck refund
-- handed back, in the exception's history).
-- commerce_payment_checks: each seller order's latest check against Payments, what it found and
-- since when (Y4 to Y6). No personal data.
-- commerce_payout_recoveries: what a supplier owes back for a return refunded after its order was
-- paid out, once per return, and Ops' decision (Y8). No buyer data.
-- commerce_returns: `refund_id`, Payments' refund of the current attempt, so a late failure or
-- success of an earlier attempt moves nothing (TD-12 review). Null for returns asked before it.
ALTER TABLE "commerce_returns" ADD COLUMN "refund_id" text;--> statement-breakpoint
ALTER TABLE "commerce_order_exceptions" DROP CONSTRAINT "commerce_order_exceptions_ck";--> statement-breakpoint
ALTER TABLE "commerce_order_exceptions" ADD CONSTRAINT "commerce_order_exceptions_ck" CHECK ("commerce_order_exceptions"."kind" in ('acceptance_due', 'late', 'delivery_failed', 'proof_pending', 'pickup_unconfirmed', 'returned_to_seller', 'damage', 'return_stuck', 'supplier_delay', 'supplier_cancelled', 'recipient_unavailable', 'shortage', 'quality_hold', 'return_response', 'refund_failed', 'handover_disputed', 'payment_mismatch') and "commerce_order_exceptions"."source" in ('derived', 'reported') and "commerce_order_exceptions"."status" in ('open', 'resolved') and "commerce_order_exceptions"."occurrence" >= 1 and "commerce_order_exceptions"."escalation_level" between 0 and 2 and ("commerce_order_exceptions"."escalation_level" = 0) = ("commerce_order_exceptions"."escalated_at" is null) and ("commerce_order_exceptions"."escalation_level" = 0) = ("commerce_order_exceptions"."escalation_reason" is null) and ("commerce_order_exceptions"."owner_id" is null) = ("commerce_order_exceptions"."assigned_at" is null) and ("commerce_order_exceptions"."status" = 'resolved') = ("commerce_order_exceptions"."resolved_at" is not null) and ("commerce_order_exceptions"."status" = 'resolved') = ("commerce_order_exceptions"."resolution" is not null) and ("commerce_order_exceptions"."evidence" is null or char_length("commerce_order_exceptions"."evidence") between 1 and 1000) and ("commerce_order_exceptions"."note" is null or char_length("commerce_order_exceptions"."note") <= 500) and ("commerce_order_exceptions"."next_step_note" is null or char_length("commerce_order_exceptions"."next_step_note") between 1 and 500) and "commerce_order_exceptions"."resolve_by" >= "commerce_order_exceptions"."respond_by" and "commerce_order_exceptions"."version" >= 1);--> statement-breakpoint
ALTER TABLE "commerce_order_exception_actions" DROP CONSTRAINT "commerce_order_exception_actions_ck";--> statement-breakpoint
ALTER TABLE "commerce_order_exception_actions" ADD CONSTRAINT "commerce_order_exception_actions_ck" CHECK ("commerce_order_exception_actions"."action" in ('opened', 'assigned', 'reassigned', 'responded', 'escalated', 'buyer_notified', 'notice_failed', 'retried', 'resolved') and "commerce_order_exception_actions"."actor_type" in ('user', 'staff', 'service', 'system') and ("commerce_order_exception_actions"."actor_type" = 'system') = ("commerce_order_exception_actions"."actor_id" is null) and "commerce_order_exception_actions"."seq" >= 1 and jsonb_typeof("commerce_order_exception_actions"."detail") = 'object');--> statement-breakpoint
CREATE TABLE "commerce_payment_checks" (
	"order_id" text PRIMARY KEY NOT NULL,
	"findings" jsonb NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"clean_at" timestamp with time zone,
	"recovered" integer NOT NULL,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_payment_checks_ck" CHECK (jsonb_typeof("commerce_payment_checks"."findings") = 'array' and "commerce_payment_checks"."recovered" >= 0 and "commerce_payment_checks"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_payout_recoveries" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"return_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"reference" text,
	"note" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"opened_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_payout_recoveries_ck" CHECK ("commerce_payout_recoveries"."status" in ('open', 'recovered', 'waived') and "commerce_payout_recoveries"."amount_paise" > 0 and ("commerce_payout_recoveries"."status" = 'open') = ("commerce_payout_recoveries"."decided_at" is null) and ("commerce_payout_recoveries"."decided_at" is null) = ("commerce_payout_recoveries"."decided_by" is null) and ("commerce_payout_recoveries"."status" <> 'recovered' or "commerce_payout_recoveries"."reference" is not null) and ("commerce_payout_recoveries"."reference" is null or char_length("commerce_payout_recoveries"."reference") between 3 and 100) and ("commerce_payout_recoveries"."note" is null or char_length("commerce_payout_recoveries"."note") between 3 and 500) and "commerce_payout_recoveries"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "commerce_payment_checks" ADD CONSTRAINT "commerce_payment_checks_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_payout_recoveries" ADD CONSTRAINT "commerce_payout_recoveries_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_payment_checks_checked_idx" ON "commerce_payment_checks" USING btree ("checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_payout_recoveries_return_uq" ON "commerce_payout_recoveries" USING btree ("return_id");--> statement-breakpoint
CREATE INDEX "commerce_payout_recoveries_order_idx" ON "commerce_payout_recoveries" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "commerce_payout_recoveries_seller_idx" ON "commerce_payout_recoveries" USING btree ("seller_org_id","status");
