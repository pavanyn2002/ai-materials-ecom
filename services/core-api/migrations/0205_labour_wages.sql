CREATE TABLE "labour_wage_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"from_date" text NOT NULL,
	"to_date" text NOT NULL,
	"status" text NOT NULL,
	"payout_mode" text,
	"terms" jsonb NOT NULL,
	"checks" jsonb NOT NULL,
	"unmatched" jsonb NOT NULL,
	"gross_paise" bigint NOT NULL,
	"employee_pf_paise" bigint NOT NULL,
	"employee_esi_paise" bigint NOT NULL,
	"net_paise" bigint NOT NULL,
	"employer_pf_paise" bigint NOT NULL,
	"employer_esi_paise" bigint NOT NULL,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"handed_off_ref" text,
	CONSTRAINT "labour_wage_runs_ck" CHECK ("labour_wage_runs"."status" in ('draft', 'approved', 'paid', 'void') and ("labour_wage_runs"."payout_mode" is null or "labour_wage_runs"."payout_mode" in ('record', 'platform')) and "labour_wage_runs"."from_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and "labour_wage_runs"."to_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and "labour_wage_runs"."from_date" <= "labour_wage_runs"."to_date" and "labour_wage_runs"."gross_paise" >= 0 and "labour_wage_runs"."net_paise" = "labour_wage_runs"."gross_paise" - "labour_wage_runs"."employee_pf_paise" - "labour_wage_runs"."employee_esi_paise" and ("labour_wage_runs"."approved_at" is null) = ("labour_wage_runs"."approved_by" is null) and ("labour_wage_runs"."status" in ('draft', 'void')) = ("labour_wage_runs"."approved_at" is null) and ("labour_wage_runs"."status" in ('draft', 'void')) = ("labour_wage_runs"."payout_mode" is null) and "labour_wage_runs"."version" >= 1)
);
--> statement-breakpoint
CREATE INDEX "labour_wage_runs_org_idx" ON "labour_wage_runs" USING btree ("org_id","status","created_at");
--> statement-breakpoint
CREATE TABLE "labour_wage_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"org_id" text NOT NULL,
	"profile_id" text NOT NULL,
	"crew_id" text NOT NULL,
	"days" integer NOT NULL,
	"gross_paise" bigint NOT NULL,
	"lowest_rate_paise" bigint NOT NULL,
	"employee_pf_paise" bigint NOT NULL,
	"employee_esi_paise" bigint NOT NULL,
	"net_paise" bigint NOT NULL,
	"employer_pf_paise" bigint NOT NULL,
	"employer_esi_paise" bigint NOT NULL,
	"flags" text[] NOT NULL,
	"day_detail" jsonb NOT NULL,
	"payout_status" text NOT NULL,
	"payout_ref" text,
	"paid_by" text,
	"paid_at" timestamp with time zone,
	CONSTRAINT "labour_wage_lines_ck" CHECK ("labour_wage_lines"."days" >= 1 and "labour_wage_lines"."gross_paise" >= 0 and "labour_wage_lines"."net_paise" = "labour_wage_lines"."gross_paise" - "labour_wage_lines"."employee_pf_paise" - "labour_wage_lines"."employee_esi_paise" and "labour_wage_lines"."payout_status" in ('pending', 'awaiting_payment', 'handed_off', 'paid', 'failed') and ("labour_wage_lines"."paid_at" is null) = ("labour_wage_lines"."paid_by" is null) and ("labour_wage_lines"."payout_status" = 'paid') = ("labour_wage_lines"."paid_at" is not null) and jsonb_typeof("labour_wage_lines"."day_detail") = 'array')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "labour_wage_lines_run_uq" ON "labour_wage_lines" USING btree ("run_id","profile_id");
--> statement-breakpoint
CREATE INDEX "labour_wage_lines_crew_idx" ON "labour_wage_lines" USING btree ("org_id","crew_id");
--> statement-breakpoint
CREATE TABLE "labour_wage_days" (
	"org_id" text NOT NULL,
	"crew_id" text NOT NULL,
	"work_date" text NOT NULL,
	"run_id" text NOT NULL,
	"line_id" text NOT NULL,
	CONSTRAINT "labour_wage_days_org_id_crew_id_work_date_pk" PRIMARY KEY("org_id","crew_id","work_date"),
	CONSTRAINT "labour_wage_days_ck" CHECK ("labour_wage_days"."work_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
);
--> statement-breakpoint
CREATE INDEX "labour_wage_days_run_idx" ON "labour_wage_days" USING btree ("run_id");

--> statement-breakpoint
-- Labour hiring's statutory values, shipped as dated, two-person rows at scope default (TX-04;
-- docs/design/labour-hiring.md §7, L4). A statutory key never falls back to its registry default
-- (configuration.md C6), so each is seeded with the value its default holds, from the GST
-- appointed day as the other statutory keys are. Data only. The minimum wages ship at 0 (none
-- entered: the check reads unknown); the PF and ESI figures are the law as understood, and every
-- value is for a CA or lawyer to confirm. PF and ESI apply to no business until its own switch
-- (labour.pf.enabled, labour.esi.enabled: commercial, off) is on.
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000TX04001', 'labour.minimum_wage.unskilled_daily_paise', 'default', '0',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TX-04): no minimum entered, so the check reads unknown. Ops enters each state''s notified minimum wage for unskilled work as a dated, two-person row at scope state:<GST state code>; CA or lawyer to confirm every value.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TX04002', 'labour.minimum_wage.semi_skilled_daily_paise', 'default', '0',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TX-04): no minimum entered, so the check reads unknown. Ops enters each state''s notified minimum wage for semi-skilled work as a dated, two-person row at scope state:<GST state code>; CA or lawyer to confirm every value.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TX04003', 'labour.minimum_wage.skilled_daily_paise', 'default', '0',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TX-04): no minimum entered, so the check reads unknown. Ops enters each state''s notified minimum wage for skilled work as a dated, two-person row at scope state:<GST state code>; CA or lawyer to confirm every value.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TX04004', 'labour.minimum_wage.highly_skilled_daily_paise', 'default', '0',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TX-04): no minimum entered, so the check reads unknown. Ops enters each state''s notified minimum wage for highly skilled work as a dated, two-person row at scope state:<GST state code>; CA or lawyer to confirm every value.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TX04005', 'labour.wages.working_days_per_month', 'default', '26',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TX-04): the month PF''s and ESI''s monthly limits are shared over for day-paid work; CA or lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TX04006', 'labour.pf.employee_bps', 'default', '1200',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TX-04): the employee''s provident fund share, 12% of wages (Employees'' Provident Funds Scheme, 1952, para 29, as understood); CA or lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TX04007', 'labour.pf.employer_bps', 'default', '1200',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TX-04): the employer''s provident fund share as the scheme provides it, 12% of wages, of which the pension and administration parts are inside the figure; CA or lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TX04008', 'labour.pf.wage_ceiling_paise', 'default', '1500000',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TX-04): the monthly wage ceiling of 15,000 rupees up to which contributions are compulsory, as understood; CA or lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TX04009', 'labour.pf.rounding', 'default', '"nearest"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TX-04): contributions rounded to the nearest rupee, as understood; CA or lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TX04010', 'labour.esi.employee_bps', 'default', '75',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TX-04): the employee''s State Insurance share, 0.75% of wages (Employees'' State Insurance Act, 1948, as understood); CA or lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TX04011', 'labour.esi.employer_bps', 'default', '325',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TX-04): the employer''s State Insurance share, 3.25% of wages, as understood; CA or lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TX04012', 'labour.esi.wage_threshold_paise', 'default', '2100000',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TX-04): the monthly wage threshold of 21,000 rupees within which a worker is covered, as understood; CA or lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000TX04013', 'labour.esi.rounding', 'default', '"up"',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TX-04): contributions rounded up to the next rupee, as understood; CA or lawyer to confirm.',
    NULL, 'system', now(), 'system', now());
