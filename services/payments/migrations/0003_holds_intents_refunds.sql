CREATE TABLE "holds" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_ref" text NOT NULL,
	"purpose" text NOT NULL,
	"purpose_ref" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"refunded_paise" bigint DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"payment_intent_id" text NOT NULL,
	"disputed" boolean DEFAULT false NOT NULL,
	"dispute_ref" text,
	"auto_release_at" timestamp with time zone,
	"held_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"refunded_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_intents" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_ref" text NOT NULL,
	"hold_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"captured_paise" bigint,
	"status" text NOT NULL,
	"provider" text NOT NULL,
	"provider_order_ref" text NOT NULL,
	"provider_payment_ref" text,
	"checkout" jsonb NOT NULL,
	"method" text,
	"last_failure_code" text,
	"captured_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "payment_intents_provider_order_ref_unique" UNIQUE("provider_order_ref"),
	CONSTRAINT "payment_intents_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "provider_events" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"provider_event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"event" jsonb NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"processed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"processing_error" text
);
--> statement-breakpoint
CREATE TABLE "reconciliation_breaks" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text,
	"kind" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"hold_id" text,
	"ledger_ref" text,
	"provider_ref" text,
	"status" text NOT NULL,
	"note" text,
	"resolved_by" text,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"customer_ref" text NOT NULL,
	"hold_id" text NOT NULL,
	"provider_payment_ref" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"reason" text NOT NULL,
	"provider_refund_ref" text,
	"entry_id" text,
	"requested_by" text NOT NULL,
	"approved_by" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"failure_code" text,
	"instructed_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "refunds_provider_refund_ref_unique" UNIQUE("provider_refund_ref"),
	CONSTRAINT "refunds_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE INDEX "holds_customer_idx" ON "holds" USING btree ("customer_ref","status");--> statement-breakpoint
CREATE INDEX "holds_purpose_idx" ON "holds" USING btree ("purpose_ref");--> statement-breakpoint
CREATE INDEX "payment_intents_expiry_idx" ON "payment_intents" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_events_uq" ON "provider_events" USING btree ("provider","provider_event_id");--> statement-breakpoint
CREATE INDEX "provider_events_pending_idx" ON "provider_events" USING btree ("processed_at","received_at");--> statement-breakpoint
CREATE INDEX "reconciliation_breaks_status_idx" ON "reconciliation_breaks" USING btree ("status","hold_id");--> statement-breakpoint
CREATE INDEX "refunds_hold_idx" ON "refunds" USING btree ("hold_id");--> statement-breakpoint
CREATE INDEX "refunds_status_idx" ON "refunds" USING btree ("status","created_at");