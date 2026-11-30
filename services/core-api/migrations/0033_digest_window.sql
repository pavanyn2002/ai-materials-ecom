-- A digest records the window it counted (docs/design/project-home.md H4); earlier rows covered
-- up to when they were made.
ALTER TABLE "project_digests" ADD COLUMN "covered_until" timestamp with time zone;--> statement-breakpoint
UPDATE "project_digests" SET "covered_until" = "created_at";--> statement-breakpoint
ALTER TABLE "project_digests" ALTER COLUMN "covered_until" SET NOT NULL;
