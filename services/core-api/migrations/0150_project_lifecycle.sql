-- Project lifecycle messages (TP-09; docs/design/projects.md §5, reviews.md Q3). `completed_at` is
-- when the handover's release completed the project (null for projects completed before this
-- release, which are never reminded); `review_reminded_at` is when the review reminder's sweep
-- took it, so each completed project's customer is reminded once at most.
ALTER TABLE "projects" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "review_reminded_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "projects_review_reminder_idx" ON "projects" USING btree ("completed_at") WHERE "projects"."status" = 'completed' and "projects"."review_reminded_at" is null;
