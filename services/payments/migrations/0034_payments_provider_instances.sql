-- Providers from the console (docs/design/adaptability.md §8, R3-33): the payments aggregator and
-- the escrow bank switch between instances for new work, while money already taken stays on the
-- instance it was taken on. An intent (and so its holds, refunds and payouts) and a payment link
-- keep the aggregator instance their order was made at; a project's escrow sub-account keeps its
-- bank instance. A party has one open linked account per aggregator instance, and each instance's
-- settlement reports and statements are its own. Null everywhere is the environment's provider,
-- which every row made before is. The readiness check (D41) keeps a second aggregator from taking
-- intents until every active payee has an activated linked account there.
ALTER TABLE "payment_intents" ADD COLUMN "provider_instance" text;--> statement-breakpoint
ALTER TABLE "payment_links" ADD COLUMN "provider_instance" text;--> statement-breakpoint
ALTER TABLE "sub_merchants" ADD COLUMN "provider_instance" text;--> statement-breakpoint
ALTER TABLE "escrow_accounts" ADD COLUMN "provider_instance" text;--> statement-breakpoint
ALTER TABLE "settlement_reports" ADD COLUMN "provider_instance" text;--> statement-breakpoint
ALTER TABLE "escrow_statements" ADD COLUMN "provider_instance" text;--> statement-breakpoint
DROP INDEX "sub_merchants_open_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "sub_merchants_open_uq" ON "sub_merchants" USING btree ("party_ref",coalesce("provider_instance", '')) WHERE "sub_merchants"."closed_at" is null;--> statement-breakpoint
DROP INDEX "settlement_reports_day_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "settlement_reports_day_uq" ON "settlement_reports" USING btree ("provider",coalesce("provider_instance", ''),"report_date");--> statement-breakpoint
DROP INDEX "escrow_statements_day_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "escrow_statements_day_uq" ON "escrow_statements" USING btree ("provider",coalesce("provider_instance", ''),"statement_date");--> statement-breakpoint
CREATE TABLE "provider_readiness" (
	"provider_instance" text PRIMARY KEY NOT NULL,
	"item_id" text NOT NULL,
	"payees" integer NOT NULL,
	"missing" integer NOT NULL,
	"ready_at" timestamp with time zone,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "provider_readiness_ck" CHECK (payees >= 0 and missing >= 0 and missing <= payees)
);
