CREATE TABLE "labour_contractor_licences" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"number" text NOT NULL,
	"state_code" text NOT NULL,
	"valid_from" text NOT NULL,
	"valid_until" text NOT NULL,
	"headcount_limit" integer NOT NULL,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"withdrawn_by" text,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "labour_contractor_licences_ck" CHECK ("labour_contractor_licences"."status" in ('active', 'withdrawn') and char_length("labour_contractor_licences"."number") between 1 and 60 and "labour_contractor_licences"."state_code" ~ '^[0-9]{2}$' and "labour_contractor_licences"."valid_from" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and "labour_contractor_licences"."valid_until" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and "labour_contractor_licences"."valid_from" <= "labour_contractor_licences"."valid_until" and "labour_contractor_licences"."headcount_limit" between 1 and 100000 and ("labour_contractor_licences"."status" = 'withdrawn') = ("labour_contractor_licences"."withdrawn_at" is not null) and ("labour_contractor_licences"."withdrawn_at" is null) = ("labour_contractor_licences"."withdrawn_by" is null))
);
--> statement-breakpoint
CREATE INDEX "labour_contractor_licences_org_idx" ON "labour_contractor_licences" USING btree ("org_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "labour_contractor_licences_number_uq" ON "labour_contractor_licences" USING btree ("org_id","state_code","number") WHERE "labour_contractor_licences"."status" = 'active';