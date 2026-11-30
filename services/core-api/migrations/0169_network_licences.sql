-- Service-line licences (docs/design/service-licences.md SL1-SL8; plan TC-06). Written by
-- hand, as drizzle-kit would write it; its snapshot follows 0168's.
--
-- network_licences: a business's licences and registrations a service line requires (a RERA agent
-- registration, a PSARA licence, a contractor's or an electrical contractor's licence, insurance):
-- its kind, number, state (for a kind held per state), last day in force, copy (the business's own
-- kyc_document media) and Ops' review. One per kind, and per state; a change sends it back to
-- `submitted`. Reviewed rows carry who and when; a submitted one carries neither.
--
-- The settings (network.licences.kinds, .required per service, .enforced; brand.rera.
-- agent_registrations) take their registry defaults: the kinds as shipped, no service requiring
-- any, enforcement on, no registration shown. So nothing changes as shipped until a service's
-- requirement is activated by two people (the shipped defaults come in config-packages/default-choices.json).
-- Lawyer to confirm (docs/compliance-checklist.md §14.12).
CREATE TABLE "network_licences" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"kind" text NOT NULL,
	"number" text NOT NULL,
	"state_code" text,
	"valid_until" date,
	"media_id" text,
	"status" text NOT NULL,
	"review_note" text,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "network_licences_ck" CHECK ("network_licences"."status" in ('submitted', 'verified', 'rejected') and "network_licences"."kind" ~ '^[a-z][a-z0-9_]{1,39}$' and char_length("network_licences"."number") between 1 and 60 and ("network_licences"."state_code" is null or "network_licences"."state_code" ~ '^[0-9]{2}$') and ("network_licences"."review_note" is null or char_length("network_licences"."review_note") <= 500) and ("network_licences"."status" = 'submitted') = ("network_licences"."reviewed_at" is null))
);
--> statement-breakpoint
ALTER TABLE "network_licences" ADD CONSTRAINT "network_licences_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "network_licences_kind_uq" ON "network_licences" USING btree ("org_id","kind",coalesce("state_code", ''));--> statement-breakpoint
CREATE INDEX "network_licences_queue_idx" ON "network_licences" USING btree ("status","updated_at");
