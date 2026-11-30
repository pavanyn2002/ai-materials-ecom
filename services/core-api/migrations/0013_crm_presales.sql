CREATE TABLE "crm_snippets" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"service_code" text,
	"active" boolean NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_leads" ADD COLUMN "user_id" text;--> statement-breakpoint
CREATE INDEX "crm_leads_follow_up_idx" ON "crm_leads" USING btree ("next_follow_up_at");