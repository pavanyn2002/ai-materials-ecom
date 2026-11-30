CREATE TABLE "data_breach_notices" (
	"id" text PRIMARY KEY NOT NULL,
	"breach_id" text NOT NULL,
	"kind" text NOT NULL,
	"outcome" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"channel" text,
	"reference" text,
	"recipients" integer,
	"body" text NOT NULL,
	"recorded_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "data_breach_notices_ck" CHECK ("data_breach_notices"."kind" in ('board_intimation', 'board_report', 'principals')
        and "data_breach_notices"."outcome" in ('sent', 'not_owed')
        and ("data_breach_notices"."outcome" <> 'sent' or "data_breach_notices"."channel" is not null)
        and ("data_breach_notices"."recipients" is null or "data_breach_notices"."recipients" >= 0)
        and char_length("data_breach_notices"."body") <= 8000)
);
--> statement-breakpoint
CREATE TABLE "data_breach_steps" (
	"id" text PRIMARY KEY NOT NULL,
	"breach_id" text NOT NULL,
	"kind" text NOT NULL,
	"taken_at" timestamp with time zone NOT NULL,
	"note" text NOT NULL,
	"recorded_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "data_breach_steps_ck" CHECK ("data_breach_steps"."kind" in ('contain', 'evidence', 'assess', 'remediate', 'notify_other', 'other')
        and char_length("data_breach_steps"."note") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "data_breaches" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"aware_at" timestamp with time zone NOT NULL,
	"started_at" timestamp with time zone,
	"contained_at" timestamp with time zone,
	"categories" jsonb NOT NULL,
	"principal_kinds" jsonb NOT NULL,
	"affected_count" integer,
	"intimation_due_at" timestamp with time zone NOT NULL,
	"report_due_at" timestamp with time zone NOT NULL,
	"report_extended_to" timestamp with time zone,
	"extension_reference" text,
	"principals_due_at" timestamp with time zone NOT NULL,
	"intimation_late_at" timestamp with time zone,
	"report_late_at" timestamp with time zone,
	"principals_late_at" timestamp with time zone,
	"status" text NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"close_note" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "data_breaches_ck" CHECK ("data_breaches"."status" in ('open', 'closed')
        and ("data_breaches"."status" = 'closed') = ("data_breaches"."closed_at" is not null)
        and ("data_breaches"."status" <> 'closed' or "data_breaches"."contained_at" is not null)
        and ("data_breaches"."started_at" is null or "data_breaches"."started_at" <= "data_breaches"."aware_at")
        and ("data_breaches"."contained_at" is null or "data_breaches"."started_at" is null or "data_breaches"."contained_at" >= "data_breaches"."started_at")
        and ("data_breaches"."affected_count" is null or "data_breaches"."affected_count" >= 0)
        and ("data_breaches"."report_extended_to" is null or "data_breaches"."report_extended_to" > "data_breaches"."report_due_at")
        and jsonb_typeof("data_breaches"."categories") = 'array' and jsonb_array_length("data_breaches"."categories") >= 1
        and jsonb_typeof("data_breaches"."principal_kinds") = 'array' and jsonb_array_length("data_breaches"."principal_kinds") >= 1
        and char_length("data_breaches"."title") <= 200 and char_length("data_breaches"."summary") <= 4000)
);
--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD COLUMN "consent_id" text;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD COLUMN "notice_version" text;--> statement-breakpoint
ALTER TABLE "data_breach_notices" ADD CONSTRAINT "data_breach_notices_breach_id_data_breaches_id_fk" FOREIGN KEY ("breach_id") REFERENCES "data_breaches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_breach_steps" ADD CONSTRAINT "data_breach_steps_breach_id_data_breaches_id_fk" FOREIGN KEY ("breach_id") REFERENCES "data_breaches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "data_breach_notices_kind_uq" ON "data_breach_notices" USING btree ("breach_id","kind");--> statement-breakpoint
CREATE INDEX "data_breach_steps_breach_idx" ON "data_breach_steps" USING btree ("breach_id","taken_at");--> statement-breakpoint
CREATE INDEX "data_breaches_register_idx" ON "data_breaches" USING btree ("status","aware_at");--> statement-breakpoint
-- The DPDP Rules 2025 r.7 breach clocks (dpdp-loose-ends.md §7): statutory keys have no silent
-- default (configuration.md C6), so the shipped values are seeded here, in force from the Rules'
-- publication. "Without delay" has no number in the Rules: 24 and 72 hours are working readings.
-- An engineering reading, not legal advice: CA/lawyer to confirm every value.
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000FG07001', 'breaches.clocks.board_intimation_hours', 'default', '24',
    '2025-11-13T00:00:00+05:30', 'active', 'two',
    'DPDP Act 2023 s.8(6); DPDP Rules 2025 r.7(2)(a): an intimation of a personal-data breach to the Board without delay. 24 hours is a working reading of "without delay". Shipped default (FG-07); CA/lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG07002', 'breaches.clocks.board_report_hours', 'default', '72',
    '2025-11-13T00:00:00+05:30', 'active', 'two',
    'DPDP Rules 2025 r.7(2)(b): the detailed report to the Board within 72 hours of becoming aware, or longer if the Board allows on a request in writing. Shipped default (FG-07); CA/lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG07003', 'breaches.clocks.principal_notice_hours', 'default', '72',
    '2025-11-13T00:00:00+05:30', 'active', 'two',
    'DPDP Act 2023 s.8(6); DPDP Rules 2025 r.7(1): each affected data principal told without delay. 72 hours is a working reading, so the notice can carry what the Board''s report establishes. Shipped default (FG-07); CA/lawyer to confirm.',
    NULL, 'system', now(), 'system', now());
