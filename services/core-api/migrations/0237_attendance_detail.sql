CREATE TABLE "project_attendance_adjustments" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"org_id" text NOT NULL,
	"work_date" text NOT NULL,
	"crew_id" text NOT NULL,
	"half_day" boolean NOT NULL,
	"overtime_minutes" integer,
	"adjusted_by" text NOT NULL,
	"adjusted_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_attendance_adjustments_ck" CHECK (("project_attendance_adjustments"."overtime_minutes" is null or "project_attendance_adjustments"."overtime_minutes" between 0 and 720) and "project_attendance_adjustments"."work_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
);
--> statement-breakpoint
CREATE TABLE "project_attendance_marks" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"org_id" text NOT NULL,
	"work_date" text NOT NULL,
	"crew_id" text NOT NULL,
	"checkin_id" text NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_attendance_marks_ck" CHECK ("project_attendance_marks"."kind" in ('in', 'out') and "project_attendance_marks"."work_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
);
--> statement-breakpoint
ALTER TABLE "labour_wage_lines" DROP CONSTRAINT "labour_wage_lines_ck";--> statement-breakpoint
ALTER TABLE "labour_wage_lines" ADD COLUMN "half_days" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "labour_wage_lines" ADD COLUMN "overtime_minutes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "labour_wage_lines" ADD COLUMN "overtime_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_checkins" ADD COLUMN "kind" text DEFAULT 'in' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_attendance_adjustments" ADD CONSTRAINT "project_attendance_adjustments_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_attendance_marks" ADD CONSTRAINT "project_attendance_marks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_attendance_marks" ADD CONSTRAINT "project_attendance_marks_checkin_id_project_checkins_id_fk" FOREIGN KEY ("checkin_id") REFERENCES "project_checkins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_attendance_adjustments_uq" ON "project_attendance_adjustments" USING btree ("project_id","work_date","crew_id");--> statement-breakpoint
CREATE INDEX "project_attendance_adjustments_crew_idx" ON "project_attendance_adjustments" USING btree ("org_id","crew_id","work_date");--> statement-breakpoint
CREATE UNIQUE INDEX "project_attendance_marks_uq" ON "project_attendance_marks" USING btree ("checkin_id","crew_id");--> statement-breakpoint
CREATE INDEX "project_attendance_marks_crew_idx" ON "project_attendance_marks" USING btree ("org_id","crew_id","work_date");--> statement-breakpoint
ALTER TABLE "labour_wage_lines" ADD CONSTRAINT "labour_wage_lines_ck" CHECK ("labour_wage_lines"."days" >= 1 and "labour_wage_lines"."half_days" between 0 and "labour_wage_lines"."days" and "labour_wage_lines"."overtime_minutes" >= 0 and "labour_wage_lines"."overtime_paise" between 0 and "labour_wage_lines"."gross_paise" and "labour_wage_lines"."gross_paise" >= 0 and "labour_wage_lines"."advance_paise" >= 0 and "labour_wage_lines"."net_paise" >= 0 and "labour_wage_lines"."net_paise" = "labour_wage_lines"."gross_paise" - "labour_wage_lines"."employee_pf_paise" - "labour_wage_lines"."employee_esi_paise" - "labour_wage_lines"."advance_paise" and "labour_wage_lines"."payout_status" in ('pending', 'awaiting_payment', 'handed_off', 'paid', 'failed') and ("labour_wage_lines"."paid_at" is null) = ("labour_wage_lines"."paid_by" is null) and ("labour_wage_lines"."payout_status" = 'paid') = ("labour_wage_lines"."paid_at" is not null) and jsonb_typeof("labour_wage_lines"."day_detail") = 'array');--> statement-breakpoint
ALTER TABLE "project_checkins" ADD CONSTRAINT "project_checkins_kind_ck" CHECK ("project_checkins"."kind" in ('in', 'out'));
--> statement-breakpoint
-- FG-27's statutory settings (docs/design/attendance-detail.md §7): a statutory key never falls
-- back to its registry default (configuration.md C6), so each is seeded with the value its default
-- holds, from the GST appointed day as the other labour keys are. Data only; every value is for a
-- CA or lawyer to confirm.
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000FG27001', 'labour.attendance.normal_day_minutes', 'default', '480',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-27): a normal working day of eight hours (Code on Wages 2019 s.13; OSH Code 2020 s.25, as understood); hours beyond it are overtime. CA or lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG27002', 'labour.overtime.rate_bps', 'default', '20000',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-27): overtime at twice the ordinary rate of wages (Code on Wages 2019 s.14, as understood). CA or lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG27003', 'labour.overtime.in_contribution_wages', 'default', 'false',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-27): overtime allowance is left out of the wages PF and ESI are worked on (Code on Social Security 2020 s.2(88), as understood). CA or lawyer to confirm.',
    NULL, 'system', now(), 'system', now());
