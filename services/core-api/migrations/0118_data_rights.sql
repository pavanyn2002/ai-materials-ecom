-- Self-service data rights (docs/design/data-rights.md §2): a person's export or erasure request
-- and each part's progress. Ids, dates, counts and codes only; no personal data beyond the id.
CREATE TABLE "privacy_request_parts" (
	"request_id" text NOT NULL,
	"part" text NOT NULL,
	"position" integer NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"next_attempt_at" timestamp with time zone,
	"staged_key" text,
	"outcome" jsonb,
	"done_at" timestamp with time zone,
	CONSTRAINT "privacy_request_parts_pk" PRIMARY KEY("request_id","part")
);
--> statement-breakpoint
CREATE TABLE "privacy_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"attention" text,
	"blockers" jsonb,
	"verified_at" timestamp with time zone NOT NULL,
	"erase_after" timestamp with time zone,
	"bundle_media_id" text,
	"ready_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"summary" jsonb,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"closed_by" text,
	"close_reason" text,
	"next_run_at" timestamp with time zone,
	"leased_until" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "privacy_request_parts" ADD CONSTRAINT "privacy_request_parts_request_id_privacy_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "privacy_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "privacy_requests_open_uq" ON "privacy_requests" USING btree ("user_id","kind") WHERE "privacy_requests"."status" in ('cooling_off', 'in_progress', 'needs_person');--> statement-breakpoint
CREATE INDEX "privacy_requests_due_idx" ON "privacy_requests" USING btree ("next_run_at") WHERE "privacy_requests"."next_run_at" is not null;--> statement-breakpoint
CREATE INDEX "privacy_requests_queue_idx" ON "privacy_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "privacy_requests_user_idx" ON "privacy_requests" USING btree ("user_id","created_at");
