CREATE TABLE "aftersales_service_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"warranty_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"route" text NOT NULL,
	"party_org_id" text,
	"description" text NOT NULL,
	"photo_ids" text[] DEFAULT '{}' NOT NULL,
	"status" text NOT NULL,
	"booking_id" text,
	"visit_starts_at" timestamp with time zone,
	"proof_photo_ids" text[] DEFAULT '{}' NOT NULL,
	"visited_at" timestamp with time zone,
	"return_id" text,
	"quick_job_id" text,
	"decline_reason" text,
	"resolution" text,
	"respond_by" timestamp with time zone,
	"resolve_by" timestamp with time zone,
	"responded_at" timestamp with time zone,
	"respond_breached_at" timestamp with time zone,
	"resolve_breached_at" timestamp with time zone,
	"level" integer DEFAULT 0 NOT NULL,
	"assignee_id" text,
	"resolved_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "aftersales_service_requests_ck" CHECK ("aftersales_service_requests"."route" in ('vendor', 'seller', 'paid')
        and "aftersales_service_requests"."status" in ('open', 'in_progress', 'declined', 'done', 'resolved', 'closed', 'withdrawn')
        and ("aftersales_service_requests"."route" = 'paid') = ("aftersales_service_requests"."party_org_id" is null)
        and ("aftersales_service_requests"."route" = 'paid') = ("aftersales_service_requests"."respond_by" is null)
        and ("aftersales_service_requests"."respond_by" is null) = ("aftersales_service_requests"."resolve_by" is null)
        and char_length("aftersales_service_requests"."description") between 1 and 2000
        and cardinality("aftersales_service_requests"."photo_ids") <= 6
        and cardinality("aftersales_service_requests"."proof_photo_ids") <= 20
        and ("aftersales_service_requests"."status" <> 'done' or ("aftersales_service_requests"."visited_at" is not null and cardinality("aftersales_service_requests"."proof_photo_ids") > 0))
        and ("aftersales_service_requests"."status" <> 'declined' or "aftersales_service_requests"."decline_reason" is not null)
        and ("aftersales_service_requests"."booking_id" is null or "aftersales_service_requests"."route" = 'vendor')
        and ("aftersales_service_requests"."return_id" is null or "aftersales_service_requests"."route" = 'seller')
        and ("aftersales_service_requests"."quick_job_id" is null or "aftersales_service_requests"."route" = 'paid')
        and ("aftersales_service_requests"."status" <> 'resolved' or "aftersales_service_requests"."resolved_at" is not null)
        and ("aftersales_service_requests"."status" <> 'closed' or "aftersales_service_requests"."resolution" is not null))
);
--> statement-breakpoint
ALTER TABLE "commerce_returns" DROP CONSTRAINT "commerce_returns_order_id_unique";--> statement-breakpoint
ALTER TABLE "commerce_returns" DROP CONSTRAINT "commerce_returns_ck";--> statement-breakpoint
ALTER TABLE "commerce_returns" ADD COLUMN "kind" text DEFAULT 'return' NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_returns" ADD COLUMN "service_request_id" text;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "service_request_id" text;--> statement-breakpoint
ALTER TABLE "aftersales_service_requests" ADD CONSTRAINT "aftersales_service_requests_warranty_id_aftersales_warranties_id_fk" FOREIGN KEY ("warranty_id") REFERENCES "aftersales_warranties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "aftersales_service_requests_live_uq" ON "aftersales_service_requests" USING btree ("warranty_id") WHERE "aftersales_service_requests"."status" not in ('resolved', 'closed', 'withdrawn');--> statement-breakpoint
CREATE INDEX "aftersales_service_requests_status_idx" ON "aftersales_service_requests" USING btree ("status","resolve_by");--> statement-breakpoint
CREATE INDEX "aftersales_service_requests_party_idx" ON "aftersales_service_requests" USING btree ("party_org_id","status");--> statement-breakpoint
CREATE INDEX "aftersales_service_requests_customer_idx" ON "aftersales_service_requests" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_returns_order_uq" ON "commerce_returns" USING btree ("order_id") WHERE "commerce_returns"."kind" = 'return';--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_returns_warranty_uq" ON "commerce_returns" USING btree ("order_id") WHERE "commerce_returns"."kind" = 'warranty' and "commerce_returns"."status" not in ('settled', 'withdrawn');--> statement-breakpoint
CREATE INDEX "support_tickets_request_idx" ON "support_tickets" USING btree ("service_request_id");--> statement-breakpoint
ALTER TABLE "commerce_returns" ADD CONSTRAINT "commerce_returns_ck" CHECK ("commerce_returns"."kind" in ('return', 'warranty') and ("commerce_returns"."kind" = 'warranty') = ("commerce_returns"."service_request_id" is not null) and ("commerce_returns"."kind" = 'return' or "commerce_returns"."outcome" = 'replace') and "commerce_returns"."status" in ('requested', 'picked_up', 'received', 'refunding', 'refunded', 'replacing', 'replaced', 'settled', 'withdrawn') and "commerce_returns"."reason" in ('damaged', 'defective', 'wrong_item', 'not_as_described', 'not_needed') and "commerce_returns"."outcome" in ('refund', 'replace') and cardinality("commerce_returns"."photo_ids") > 0 and jsonb_typeof("commerce_returns"."lines") = 'array' and jsonb_array_length("commerce_returns"."lines") > 0 and "commerce_returns"."refund_paise" > 0 and ("commerce_returns"."status" not in ('received', 'refunding', 'refunded', 'replacing', 'replaced') or "commerce_returns"."received_at" is not null) and ("commerce_returns"."status" not in ('refunding', 'refunded') or ("commerce_returns"."outcome" = 'refund' and "commerce_returns"."refund_requested_at" is not null)) and ("commerce_returns"."status" <> 'refunded' or "commerce_returns"."refunded_at" is not null) and ("commerce_returns"."status" not in ('replacing', 'replaced') or "commerce_returns"."outcome" = 'replace') and ("commerce_returns"."status" <> 'replaced' or "commerce_returns"."replaced_at" is not null) and ("commerce_returns"."status" <> 'withdrawn' or "commerce_returns"."withdrawn_at" is not null) and ("commerce_returns"."status" <> 'settled' or ("commerce_returns"."settled_at" is not null and ("commerce_returns"."outcome" = 'replace' or "commerce_returns"."credit_note_id" is not null))));