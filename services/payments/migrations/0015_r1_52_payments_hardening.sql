-- R1-52 (SVC-13, SVC-17, SVC-23, SVC-8). The PAN is sealed with PAYMENTS_DATA_KEY and the
-- onboarding request hashed with PAYMENTS_HMAC_KEY, which SQL cannot do, so this migration
-- converts no rows. R1 has no production data and local databases are rebuilt by
-- `pnpm db:reset`; refuse a database that still holds sub-merchants with plain PANs, releases
-- that name no sub-merchant, or two reconciliation runs of one day.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "sub_merchants") OR EXISTS (SELECT 1 FROM "release_breakdowns") THEN
    RAISE EXCEPTION 'sub_merchants holds plain PANs: reset the local database (pnpm db:reset)';
  END IF;
  IF EXISTS (SELECT 1 FROM "reconciliation_runs" GROUP BY "run_date" HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'reconciliation_runs has a day run twice: reset the local database (pnpm db:reset)';
  END IF;
END $$;
--> statement-breakpoint
-- A party may have several sub-merchants over time (one open): `id` becomes the key.
ALTER TABLE "sub_merchants" DROP CONSTRAINT "sub_merchants_pkey";--> statement-breakpoint
ALTER TABLE "sub_merchants" DROP CONSTRAINT "sub_merchants_id_unique";--> statement-breakpoint
ALTER TABLE "sub_merchants" ADD PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "sub_merchants" ADD COLUMN "pan_enc" text NOT NULL;--> statement-breakpoint
ALTER TABLE "sub_merchants" ADD COLUMN "pan_last4" text NOT NULL;--> statement-breakpoint
ALTER TABLE "sub_merchants" ADD COLUMN "outdated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sub_merchants" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sub_merchants" ADD COLUMN "replaced_by" text;--> statement-breakpoint
ALTER TABLE "sub_merchants" DROP COLUMN "pan";--> statement-breakpoint
CREATE UNIQUE INDEX "sub_merchants_open_uq" ON "sub_merchants" USING btree ("party_ref") WHERE "sub_merchants"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "sub_merchants_party_idx" ON "sub_merchants" USING btree ("party_ref","created_at");--> statement-breakpoint
ALTER TABLE "release_breakdowns" ADD COLUMN "sub_merchant_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "retry_requested_by" text;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "retry_requested_at" timestamp with time zone;--> statement-breakpoint
-- Raw webhook bodies are erased after the retention period; the parsed event stays.
ALTER TABLE "provider_events" ALTER COLUMN "payload" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "provider_events_payload_idx" ON "provider_events" USING btree ("received_at") WHERE "provider_events"."payload" is not null;--> statement-breakpoint
-- One reconciliation run per day; running a day again rewrites its row.
DROP INDEX "reconciliation_runs_date_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "reconciliation_runs_date_uq" ON "reconciliation_runs" USING btree ("run_date");
