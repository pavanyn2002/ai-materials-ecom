-- notification-preferences.md N3: consent comes only from Identity's events. 0007 backfilled
-- consent from marketing preference rows, which are not consent; with no production users every
-- copy is reset to withdrawn (and marketing off on every channel) until Identity's next event, and
-- `consent_at` (the event's occurredAt) lets only a newer event change it.
ALTER TABLE "marketing_consents" ADD COLUMN "consent_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "marketing_consents" SET "granted" = false, "consent_at" = '-infinity';
--> statement-breakpoint
ALTER TABLE "marketing_consents" ALTER COLUMN "consent_at" SET NOT NULL;
--> statement-breakpoint
UPDATE "preferences" SET "enabled" = false WHERE "category" = 'marketing' AND "enabled";
