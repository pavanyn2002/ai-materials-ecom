-- Job costing (docs/design/job-costing.md §3; FG-21).
--
-- costing_budgets: a project's budget by head, versioned; one draft and one in force at a time
-- (J5); a version in force or replaced is kept as written (trigger).
-- costing_budget_lines: a version's lines; changed only while it is a draft (trigger).
-- costing_manual_costs: plant and overheads entered by hand; only a void moves (trigger).
-- costing_estimates: the contractor's estimate to complete a head.
-- Every other figure is read from its owner on each request: nothing here copies it (J1).
CREATE TABLE "costing_budget_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"budget_id" text NOT NULL,
	"position" integer NOT NULL,
	"head" text NOT NULL,
	"item_code" text,
	"description" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	CONSTRAINT "costing_budget_lines_ck" CHECK ("costing_budget_lines"."head" in ('materials', 'labour', 'plant', 'subcontracts', 'overheads') and "costing_budget_lines"."position" >= 1 and "costing_budget_lines"."amount_paise" >= 0 and char_length("costing_budget_lines"."description") between 1 and 300 and ("costing_budget_lines"."item_code" is null or char_length("costing_budget_lines"."item_code") between 1 and 20))
);
--> statement-breakpoint
CREATE TABLE "costing_budgets" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"project_id" text NOT NULL,
	"revision" integer NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"revenue_paise" bigint NOT NULL,
	"note" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"activated_by" text,
	"activated_at" timestamp with time zone,
	"superseded_at" timestamp with time zone,
	"version" integer NOT NULL,
	CONSTRAINT "costing_budgets_ck" CHECK ("costing_budgets"."status" in ('draft', 'active', 'superseded') and "costing_budgets"."source" in ('schedule', 'quote', 'manual') and "costing_budgets"."revision" >= 1 and "costing_budgets"."revenue_paise" >= 0 and ("costing_budgets"."note" is null or char_length("costing_budgets"."note") <= 500) and ("costing_budgets"."status" = 'draft') = ("costing_budgets"."activated_at" is null) and ("costing_budgets"."activated_at" is null) = ("costing_budgets"."activated_by" is null) and ("costing_budgets"."status" = 'superseded') = ("costing_budgets"."superseded_at" is not null) and "costing_budgets"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "costing_estimates" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"project_id" text NOT NULL,
	"head" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"note" text,
	"set_by" text NOT NULL,
	"set_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "costing_estimates_ck" CHECK ("costing_estimates"."head" in ('materials', 'labour', 'plant', 'subcontracts', 'overheads') and "costing_estimates"."amount_paise" >= 0 and ("costing_estimates"."note" is null or char_length("costing_estimates"."note") <= 300) and "costing_estimates"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "costing_manual_costs" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"project_id" text NOT NULL,
	"head" text NOT NULL,
	"incurred_on" date NOT NULL,
	"description" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"paid" boolean NOT NULL,
	"due_on" date,
	"status" text NOT NULL,
	"void_reason" text,
	"voided_by" text,
	"voided_at" timestamp with time zone,
	"request_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "costing_manual_costs_ck" CHECK ("costing_manual_costs"."head" in ('plant', 'overheads') and "costing_manual_costs"."status" in ('recorded', 'voided') and "costing_manual_costs"."amount_paise" > 0 and "costing_manual_costs"."gst_paise" >= 0 and char_length("costing_manual_costs"."description") between 3 and 300 and ("costing_manual_costs"."paid" or "costing_manual_costs"."due_on" is not null) and (not "costing_manual_costs"."paid" or "costing_manual_costs"."due_on" is null) and ("costing_manual_costs"."status" = 'voided') = ("costing_manual_costs"."voided_at" is not null) and ("costing_manual_costs"."voided_at" is null) = ("costing_manual_costs"."voided_by" is null) and ("costing_manual_costs"."voided_at" is null) = ("costing_manual_costs"."void_reason" is null) and ("costing_manual_costs"."void_reason" is null or char_length("costing_manual_costs"."void_reason") between 3 and 300))
);
--> statement-breakpoint
ALTER TABLE "costing_budget_lines" ADD CONSTRAINT "costing_budget_lines_budget_id_costing_budgets_id_fk" FOREIGN KEY ("budget_id") REFERENCES "costing_budgets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "costing_budget_lines_position_uq" ON "costing_budget_lines" USING btree ("budget_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "costing_budgets_revision_uq" ON "costing_budgets" USING btree ("project_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "costing_budgets_draft_uq" ON "costing_budgets" USING btree ("project_id") WHERE "costing_budgets"."status" = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX "costing_budgets_active_uq" ON "costing_budgets" USING btree ("project_id") WHERE "costing_budgets"."status" = 'active';--> statement-breakpoint
CREATE INDEX "costing_budgets_org_idx" ON "costing_budgets" USING btree ("org_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "costing_estimates_head_uq" ON "costing_estimates" USING btree ("project_id","head");--> statement-breakpoint
CREATE UNIQUE INDEX "costing_manual_costs_key_uq" ON "costing_manual_costs" USING btree ("org_id","request_key");--> statement-breakpoint
CREATE INDEX "costing_manual_costs_project_idx" ON "costing_manual_costs" USING btree ("project_id","status");
--> statement-breakpoint
-- J5: a draft changes or goes; a budget in force is only replaced; a replaced one never moves.
CREATE FUNCTION costing_budgets_kept() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moving text[] := ARRAY['status', 'superseded_at', 'updated_at'];
BEGIN
  IF OLD.status = 'draft' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'active' AND NEW.status = 'superseded'
     AND (to_jsonb(NEW) - moving) IS NOT DISTINCT FROM (to_jsonb(OLD) - moving) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a budget in force or replaced is kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER costing_budgets_kept BEFORE UPDATE OR DELETE ON costing_budgets
  FOR EACH ROW EXECUTE FUNCTION costing_budgets_kept();
--> statement-breakpoint
-- J5: a version's lines are written and replaced only while it is a draft, never edited.
CREATE FUNCTION costing_budget_lines_kept() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  budget text := CASE WHEN TG_OP = 'INSERT' THEN NEW.budget_id ELSE OLD.budget_id END;
BEGIN
  IF TG_OP = 'UPDATE' OR NOT EXISTS (
    SELECT 1 FROM costing_budgets b WHERE b.id = budget AND b.status = 'draft'
  ) THEN
    RAISE EXCEPTION 'a budget''s lines change only while it is a draft (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER costing_budget_lines_kept BEFORE INSERT OR UPDATE OR DELETE ON costing_budget_lines
  FOR EACH ROW EXECUTE FUNCTION costing_budget_lines_kept();
--> statement-breakpoint
-- D8: a manual cost is never edited or deleted; only a recorded one is voided, once.
CREATE FUNCTION costing_manual_costs_kept() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moving text[] := ARRAY['status', 'voided_by', 'voided_at', 'void_reason'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a manual cost is kept as written (DELETE on %)', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - moving) IS DISTINCT FROM (to_jsonb(OLD) - moving)
     OR OLD.status <> 'recorded' OR NEW.status <> 'voided' THEN
    RAISE EXCEPTION 'a manual cost is kept as written (UPDATE on %)', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER costing_manual_costs_kept BEFORE UPDATE OR DELETE ON costing_manual_costs
  FOR EACH ROW EXECUTE FUNCTION costing_manual_costs_kept();
--> statement-breakpoint
-- §7 (an engineering reading, not legal advice; CA/lawyer to confirm): the days after a wage
-- period by which wages are due, shipped as a dated row (configuration.md C6).
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000FG21001', 'costing.forecast.wage_pay_days', 'default', '7',
    '2019-08-08T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-21), CA/lawyer to confirm: wages for a monthly wage period are paid before the seventh day after it ends (Payment of Wages Act 1936 s.5(1)(a); Code on Wages 2019 s.17(1)(iv)); weekly and daily periods are shorter.',
    NULL, 'system', now(), 'system', now());
