CREATE TABLE "crm_activities" (
	"id" text PRIMARY KEY NOT NULL,
	"lead_id" text NOT NULL,
	"kind" text NOT NULL,
	"channel" text,
	"summary" text,
	"conversation_id" text,
	"ref" text,
	"actor" text NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crm_agents" (
	"user_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"active" boolean NOT NULL,
	"cities" text[] NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crm_leads" (
	"id" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"phone_hash" text NOT NULL,
	"phone_enc" text NOT NULL,
	"name" text,
	"email_enc" text,
	"source" text NOT NULL,
	"channels" text[] NOT NULL,
	"service_code" text,
	"city" text,
	"pincode" text,
	"attribution" jsonb,
	"assigned_to" text,
	"first_response_due_at" timestamp with time zone NOT NULL,
	"first_responded_at" timestamp with time zone,
	"sla_breached_at" timestamp with time zone,
	"next_follow_up_at" timestamp with time zone,
	"lost_reason" text,
	"qualification" jsonb,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_lead_id_crm_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crm_activities_lead_idx" ON "crm_activities" USING btree ("lead_id","at");--> statement-breakpoint
CREATE INDEX "crm_activities_conversation_idx" ON "crm_activities" USING btree ("conversation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_activities_ref_uq" ON "crm_activities" USING btree ("lead_id","ref");--> statement-breakpoint
CREATE UNIQUE INDEX "crm_leads_open_phone_uq" ON "crm_leads" USING btree ("phone_hash") WHERE "crm_leads"."status" in ('new', 'contacted', 'qualified', 'consult_booked', 'inspection_booked', 'quoted');--> statement-breakpoint
CREATE INDEX "crm_leads_inbox_idx" ON "crm_leads" USING btree ("status","first_response_due_at");--> statement-breakpoint
CREATE INDEX "crm_leads_agent_idx" ON "crm_leads" USING btree ("assigned_to","status");