CREATE TABLE "marketing_consents" (
	"user_id" text PRIMARY KEY NOT NULL,
	"granted" boolean NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
-- Backfill (notification-preferences.md N3): Identity's consent event already switched marketing
-- on, on every channel, for everyone who consented and off for everyone who withdrew.
INSERT INTO "marketing_consents" ("user_id", "granted", "updated_at")
SELECT "user_id", bool_or("enabled"), max("updated_at") FROM "preferences"
WHERE "category" = 'marketing' GROUP BY "user_id";
