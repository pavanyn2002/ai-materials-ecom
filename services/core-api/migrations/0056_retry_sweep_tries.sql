ALTER TABLE "commerce_returns" ADD COLUMN "tried_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "materials_order_claims" ADD COLUMN "settle_tried_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "refund_tried_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "refund_tried_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD COLUMN "refund_tried_at" timestamp with time zone;