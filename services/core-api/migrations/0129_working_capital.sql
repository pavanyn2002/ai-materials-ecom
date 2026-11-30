-- Working-capital credit (R3-08, working-capital-credit.md §2): when the lender last received the
-- consented data and when the sweep last tried to send it, the consent's withdrawal and the
-- lender's notice of it, and the sweep's index.
ALTER TABLE "financing_applications" ADD COLUMN "shared_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "financing_applications" ADD COLUMN "share_attempted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "financing_applications" ADD COLUMN "consent_withdrawn_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "financing_applications" ADD COLUMN "consent_notice_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "financing_applications_share_idx" ON "financing_applications" USING btree ("product","status","shared_at");
