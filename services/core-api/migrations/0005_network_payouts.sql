ALTER TABLE "network_parties" ADD COLUMN "payout_status" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "network_parties" ADD COLUMN "bank_last4" text;--> statement-breakpoint
ALTER TABLE "network_parties" ADD COLUMN "payout_checked_at" timestamp with time zone;