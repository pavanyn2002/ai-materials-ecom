ALTER TABLE "ai_calls" ADD COLUMN "subject_ref" text;--> statement-breakpoint
ALTER TABLE "support_ticket_entries" ADD COLUMN "ai_call_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "support_ticket_entries_ai_call_uq" ON "support_ticket_entries" USING btree ("ai_call_id") WHERE "support_ticket_entries"."ai_call_id" is not null;