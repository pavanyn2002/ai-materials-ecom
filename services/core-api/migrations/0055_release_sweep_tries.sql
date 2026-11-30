ALTER TABLE "materials_orders" ADD COLUMN "release_tried_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "release_tried_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD COLUMN "release_tried_at" timestamp with time zone;