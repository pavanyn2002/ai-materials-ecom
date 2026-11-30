CREATE TABLE "project_quote_drafts" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"vendor_org_id" text NOT NULL,
	"status" text NOT NULL,
	"content" jsonb NOT NULL,
	"dropped" jsonb NOT NULL,
	"inputs" jsonb NOT NULL,
	"transcript" text,
	"ai_notes" text,
	"ai_call_id" text,
	"ai_model" text,
	"ai_prompt_version" text,
	"sent_quote_id" text,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_quote_drafts_ck" CHECK ("project_quote_drafts"."status" in ('open', 'sent', 'discarded') and "project_quote_drafts"."version" >= 1
        and jsonb_typeof("project_quote_drafts"."content") = 'object'
        and jsonb_typeof("project_quote_drafts"."dropped") = 'array'
        and jsonb_typeof("project_quote_drafts"."inputs") = 'object'
        and ("project_quote_drafts"."status" = 'sent') = ("project_quote_drafts"."sent_quote_id" is not null)
        and ("project_quote_drafts"."status" = 'open' or "project_quote_drafts"."transcript" is null)
        and ("project_quote_drafts"."transcript" is null or char_length("project_quote_drafts"."transcript") <= 4000)
        and ("project_quote_drafts"."ai_notes" is null or char_length("project_quote_drafts"."ai_notes") <= 1000)
        and ("project_quote_drafts"."ai_call_id" is null) = ("project_quote_drafts"."ai_model" is null)
        and ("project_quote_drafts"."ai_call_id" is null) = ("project_quote_drafts"."ai_prompt_version" is null))
);
--> statement-breakpoint
ALTER TABLE "project_quote_drafts" ADD CONSTRAINT "project_quote_drafts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_quote_drafts_open_uq" ON "project_quote_drafts" USING btree ("project_id","vendor_org_id") WHERE "project_quote_drafts"."status" = 'open';--> statement-breakpoint
CREATE INDEX "project_quote_drafts_project_idx" ON "project_quote_drafts" USING btree ("project_id","vendor_org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "project_quote_drafts_ai_call_uq" ON "project_quote_drafts" USING btree ("ai_call_id") WHERE "project_quote_drafts"."ai_call_id" is not null;