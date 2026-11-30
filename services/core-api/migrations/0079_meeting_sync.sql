ALTER TABLE "scheduling_bookings" ADD COLUMN "meeting_ref" text;--> statement-breakpoint
ALTER TABLE "scheduling_bookings" ADD COLUMN "meeting_sync_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "scheduling_bookings" ADD COLUMN "meeting_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "scheduling_bookings_meeting_sync_idx" ON "scheduling_bookings" USING btree ("meeting_sync_at") WHERE "scheduling_bookings"."meeting_sync_at" is not null;--> statement-breakpoint
-- Meetings made before R2-68 (consultations) and staff site visits booked before it are keyed by
-- their own booking; upcoming ones are brought in line (invites sent, or the provider's real link
-- replacing the mock's) by the meeting sync.
UPDATE "scheduling_bookings" SET "meeting_ref" = "id", "meeting_sync_at" = CASE WHEN "status" = 'confirmed' AND "ends_at" > now() THEN now() END WHERE "join_url" IS NOT NULL OR ("type" = 'site_visit' AND EXISTS (SELECT 1 FROM "scheduling_resources" r WHERE r."id" = "scheduling_bookings"."resource_id" AND r."kind" = 'staff'));
