ALTER TABLE "otp_challenges" ADD COLUMN "user_id" text;--> statement-breakpoint
ALTER TABLE "otp_challenges" ADD COLUMN "replace_existing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "step_up_at" timestamp with time zone;