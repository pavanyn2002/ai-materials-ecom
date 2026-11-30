-- R1-52: the PAN, background-check findings and review notes are sealed with CORE_API_DATA_KEY,
-- which SQL cannot do, so this migration converts no rows. R1 has no production data and local
-- databases are rebuilt by `pnpm db:reset`; refuse a database that still holds plain PANs.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "network_parties") THEN
    RAISE EXCEPTION 'network_parties holds plain PANs: reset the local database (pnpm db:reset)';
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "background_checks" ADD COLUMN "findings_enc" text;--> statement-breakpoint
ALTER TABLE "background_checks" ADD COLUMN "review_note_enc" text;--> statement-breakpoint
ALTER TABLE "network_parties" ADD COLUMN "pan_enc" text NOT NULL;--> statement-breakpoint
ALTER TABLE "network_parties" ADD COLUMN "pan_hash" text NOT NULL;--> statement-breakpoint
ALTER TABLE "network_parties" ADD COLUMN "submitted_by" text;--> statement-breakpoint
CREATE INDEX "network_parties_pan_hash_idx" ON "network_parties" USING btree ("pan_hash");--> statement-breakpoint
ALTER TABLE "background_checks" DROP COLUMN "findings";--> statement-breakpoint
ALTER TABLE "background_checks" DROP COLUMN "review_note";--> statement-breakpoint
ALTER TABLE "network_parties" DROP COLUMN "pan";