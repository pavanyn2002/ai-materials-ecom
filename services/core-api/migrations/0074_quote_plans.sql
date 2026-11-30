ALTER TABLE "project_quotes" ADD COLUMN "plan" jsonb;--> statement-breakpoint
-- A plan is an object with its milestones (milestone-plans.md §2); the server checks the rest.
ALTER TABLE "project_quotes" ADD CONSTRAINT "project_quotes_plan_ck" CHECK ("plan" is null or coalesce(jsonb_typeof("plan") = 'object' and jsonb_typeof("plan"->'milestones') = 'array' and jsonb_array_length("plan"->'milestones') between 1 and 12, false));
