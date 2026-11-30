ALTER TABLE "project_quotes" ADD COLUMN "reviewed_by" text;--> statement-breakpoint
ALTER TABLE "project_quotes" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_quotes" ADD COLUMN "review_note" text;--> statement-breakpoint
ALTER TABLE "project_quotes" ADD COLUMN "auto_released" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "project_quotes_review_idx" ON "project_quotes" USING btree ("status","sent_at");--> statement-breakpoint
-- Ops' presales review (operations-gaps.md §3): a version waits in review or comes back returned
-- with its note; the hand-written guard of 0025 takes the two statuses.
ALTER TABLE "project_quotes" DROP CONSTRAINT "project_quotes_ck";--> statement-breakpoint
ALTER TABLE "project_quotes" ADD CONSTRAINT "project_quotes_ck" CHECK ("status" IN ('in_review', 'returned', 'sent', 'proposed', 'withdrawn', 'accepted', 'declined', 'superseded') AND "total_paise" >= 0 AND "version" > 0 AND ("status" <> 'returned' OR "review_note" IS NOT NULL));
