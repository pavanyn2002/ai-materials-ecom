CREATE TABLE "support_ticket_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"ticket_id" text NOT NULL,
	"kind" text NOT NULL,
	"visibility" text NOT NULL,
	"body" text,
	"actor_type" text NOT NULL,
	"actor_id" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "support_tickets" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"channel" text NOT NULL,
	"customer_id" text,
	"subject" text NOT NULL,
	"project_id" text,
	"milestone_id" text,
	"quick_job_id" text,
	"order_id" text,
	"hold_id" text,
	"conversation_id" text,
	"status" text NOT NULL,
	"team" text NOT NULL,
	"assignee_id" text,
	"level" integer NOT NULL,
	"respond_by" timestamp with time zone NOT NULL,
	"resolve_by" timestamp with time zone NOT NULL,
	"first_response_at" timestamp with time zone,
	"respond_breached_at" timestamp with time zone,
	"resolve_breached_at" timestamp with time zone,
	"resolution" text,
	"resolved_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"csat_score" smallint,
	"csat_comment" text,
	"csat_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "support_tickets_ck" CHECK ("support_tickets"."kind" in ('question', 'complaint', 'dispute', 'grievance')
        and "support_tickets"."status" in ('open', 'waiting', 'resolved', 'closed')
        and "support_tickets"."team" in ('support', 'ops', 'finance')
        and ("support_tickets"."status" <> 'resolved' or ("support_tickets"."resolution" is not null and "support_tickets"."resolved_at" is not null))
        and ("support_tickets"."status" <> 'closed' or "support_tickets"."closed_at" is not null)
        and ("support_tickets"."csat_score" is null or "support_tickets"."csat_score" between 1 and 5)
        and "support_tickets"."level" >= 0)
);
--> statement-breakpoint
ALTER TABLE "support_ticket_entries" ADD CONSTRAINT "support_ticket_entries_ticket_id_support_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_ticket_entries_ticket_idx" ON "support_ticket_entries" USING btree ("ticket_id","created_at");--> statement-breakpoint
CREATE INDEX "support_tickets_queue_idx" ON "support_tickets" USING btree ("status","resolve_by");--> statement-breakpoint
CREATE INDEX "support_tickets_customer_idx" ON "support_tickets" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "support_tickets_assignee_idx" ON "support_tickets" USING btree ("assignee_id","status");