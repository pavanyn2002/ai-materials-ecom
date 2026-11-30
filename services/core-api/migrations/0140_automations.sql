-- Automations (docs/design/adaptability.md §6.3, D-ADAPT-11; R3-28).
--
-- 1. `automation_runs`: the run log. One row per rule and trigger (an event's id, or
--    `schedule:<slot>`), unique, so a rule acts once on each whatever the inbox replays; over
--    budget is a run that did nothing. Kept 30 days.
-- 2. `ops_tasks`: Ops' queue of tasks rules create, for a person or a permission's holders.
-- 3. `automation_deliveries`: each action's call outside the run's transaction (a webhook or a
--    notification), retried with backoff, then dead; one per run and action. Kept 30 days.
-- 4. `automation_webhook_secrets`: webhook endpoints' signing secrets, sealed (never in a
--    definition's body), with the previous one in its 24-hour overlap.
-- Rules and endpoints themselves are definition items (`config_items`, kinds `automation` and
-- `webhook_endpoint`). Nothing here touches money.
CREATE TABLE "automation_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"rule_key" text NOT NULL,
	"rule_item_id" text NOT NULL,
	"rule_revision" integer NOT NULL,
	"trigger" text NOT NULL,
	"trigger_id" text NOT NULL,
	"event_type" text,
	"record_type" text,
	"record_id" text,
	"status" text NOT NULL,
	"actions" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "automation_runs_ck" CHECK ("automation_runs"."status" in ('running', 'done', 'partial', 'failed', 'budget_exceeded') and "automation_runs"."trigger" in ('event', 'schedule') and ("automation_runs"."status" = 'running') = ("automation_runs"."finished_at" is null))
);
--> statement-breakpoint
CREATE TABLE "ops_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"record_type" text,
	"record_id" text,
	"assignee_user_id" text,
	"assignee_permission" text,
	"city" text,
	"due_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"rule_key" text NOT NULL,
	"run_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	CONSTRAINT "ops_tasks_ck" CHECK ("ops_tasks"."status" in ('open', 'done', 'cancelled') and ("ops_tasks"."assignee_user_id" is null) <> ("ops_tasks"."assignee_permission" is null) and char_length("ops_tasks"."title") between 1 and 120 and ("ops_tasks"."status" = 'open') = ("ops_tasks"."closed_at" is null) and ("ops_tasks"."closed_by" is null) = ("ops_tasks"."closed_at" is null))
);
--> statement-breakpoint
CREATE TABLE "automation_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"rule_key" text NOT NULL,
	"action_index" integer NOT NULL,
	"kind" text NOT NULL,
	"target" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_status_code" integer,
	"last_error" text,
	"delivered_at" timestamp with time zone,
	"dead_at" timestamp with time zone,
	"replays" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "automation_deliveries_ck" CHECK ("automation_deliveries"."status" in ('pending', 'delivered', 'dead') and "automation_deliveries"."kind" in ('webhook', 'notify') and "automation_deliveries"."attempts" >= 0 and ("automation_deliveries"."status" = 'delivered') = ("automation_deliveries"."delivered_at" is not null) and ("automation_deliveries"."status" = 'dead') = ("automation_deliveries"."dead_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "automation_webhook_secrets" (
	"endpoint_key" text PRIMARY KEY NOT NULL,
	"secret_sealed" text NOT NULL,
	"previous_secret_sealed" text,
	"previous_secret_until" timestamp with time zone,
	"rotated_by" text NOT NULL,
	"rotated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "automation_deliveries" ADD CONSTRAINT "automation_deliveries_run_id_automation_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "automation_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "automation_runs_once_uq" ON "automation_runs" USING btree ("rule_key","trigger_id");--> statement-breakpoint
CREATE INDEX "automation_runs_rule_idx" ON "automation_runs" USING btree ("rule_key","created_at");--> statement-breakpoint
CREATE INDEX "automation_runs_created_idx" ON "automation_runs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ops_tasks_queue_idx" ON "ops_tasks" USING btree ("status","due_at");--> statement-breakpoint
CREATE INDEX "ops_tasks_assignee_idx" ON "ops_tasks" USING btree ("assignee_user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "automation_deliveries_action_uq" ON "automation_deliveries" USING btree ("run_id","action_index");--> statement-breakpoint
CREATE INDEX "automation_deliveries_due_idx" ON "automation_deliveries" USING btree ("status","next_attempt_at");
