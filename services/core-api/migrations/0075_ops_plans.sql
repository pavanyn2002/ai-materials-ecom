CREATE TABLE "project_plan_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"min_milestone_bps" integer NOT NULL,
	"handover_min_bps" integer NOT NULL,
	"min_milestones" integer NOT NULL,
	"max_milestones" integer NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_plan_settings_id_ck" CHECK ("project_plan_settings"."id" = 'default'),
	CONSTRAINT "project_plan_settings_bounds_ck" CHECK ("project_plan_settings"."min_milestone_bps" between 0 and 5000 and "project_plan_settings"."handover_min_bps" between 0 and 10000 and "project_plan_settings"."min_milestones" between 1 and "project_plan_settings"."max_milestones" and "project_plan_settings"."max_milestones" <= 20),
	CONSTRAINT "project_plan_settings_fit_ck" CHECK (("project_plan_settings"."min_milestones" - 1) * "project_plan_settings"."min_milestone_bps" + "project_plan_settings"."handover_min_bps" <= 10000)
);
--> statement-breakpoint
CREATE TABLE "project_service_plans" (
	"service_code" text PRIMARY KEY NOT NULL,
	"template_id" text NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "plan" jsonb;--> statement-breakpoint
ALTER TABLE "project_quotes" DROP COLUMN "plan";--> statement-breakpoint
-- Ops' plan for a project is an object with its milestones (milestone-plans.md §2); the server checks the rest.
ALTER TABLE "projects" ADD CONSTRAINT "projects_plan_ck" CHECK ("plan" is null or coalesce(jsonb_typeof("plan") = 'object' and jsonb_typeof("plan"->'milestones') = 'array' and jsonb_array_length("plan"->'milestones') between 1 and 20, false));
