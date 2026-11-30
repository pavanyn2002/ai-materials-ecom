-- Owned plant (docs/design/owned-plant.md §3; FG-26).
--
-- plant_machines: a business's own machines with their internal hire rate.
-- plant_deployments: a machine on one of its projects, at the rate it started with (P2); one open
-- per machine (partial unique index); no two share a day (checked under a lock on the machine, P1).
-- plant_hours: an hourly deployment's hours, one row a day.
-- plant_costs: fuel and maintenance, charged to the project the machine was on when asked (P5).
-- Status, utilisation and charges are computed on each read (P3).
CREATE TABLE "plant_costs" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"machine_id" text NOT NULL,
	"kind" text NOT NULL,
	"on" date NOT NULL,
	"amount_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"notes" text,
	"project_id" text,
	"deployment_id" text,
	"status" text NOT NULL,
	"void_reason" text,
	"voided_by" text,
	"voided_at" timestamp with time zone,
	"request_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "plant_costs_ck" CHECK ("plant_costs"."kind" in ('fuel', 'maintenance') and "plant_costs"."status" in ('recorded', 'voided') and "plant_costs"."amount_paise" > 0 and "plant_costs"."gst_paise" >= 0 and "plant_costs"."gst_paise" <= "plant_costs"."amount_paise" and ("plant_costs"."notes" is null or char_length("plant_costs"."notes") <= 300) and ("plant_costs"."project_id" is null) = ("plant_costs"."deployment_id" is null) and ("plant_costs"."status" = 'voided') = ("plant_costs"."voided_at" is not null) and ("plant_costs"."voided_at" is null) = ("plant_costs"."voided_by" is null) and ("plant_costs"."voided_at" is null) = ("plant_costs"."void_reason" is null) and ("plant_costs"."void_reason" is null or char_length("plant_costs"."void_reason") between 3 and 300))
);
--> statement-breakpoint
CREATE TABLE "plant_deployments" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"machine_id" text NOT NULL,
	"project_id" text NOT NULL,
	"from_on" date NOT NULL,
	"to_on" date,
	"basis" text NOT NULL,
	"rate_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"void_reason" text,
	"voided_by" text,
	"voided_at" timestamp with time zone,
	"request_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"version" integer NOT NULL,
	CONSTRAINT "plant_deployments_ck" CHECK ("plant_deployments"."status" in ('open', 'closed', 'voided') and "plant_deployments"."basis" in ('day', 'hour') and "plant_deployments"."rate_paise" > 0 and ("plant_deployments"."to_on" is null or "plant_deployments"."to_on" >= "plant_deployments"."from_on") and ("plant_deployments"."status" <> 'open' or "plant_deployments"."to_on" is null) and ("plant_deployments"."status" <> 'closed' or "plant_deployments"."to_on" is not null) and ("plant_deployments"."status" = 'voided') = ("plant_deployments"."voided_at" is not null) and ("plant_deployments"."voided_at" is null) = ("plant_deployments"."voided_by" is null) and ("plant_deployments"."voided_at" is null) = ("plant_deployments"."void_reason" is null) and ("plant_deployments"."void_reason" is null or char_length("plant_deployments"."void_reason") between 3 and 300) and "plant_deployments"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "plant_hours" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"deployment_id" text NOT NULL,
	"on" date NOT NULL,
	"hours_tenths" integer NOT NULL,
	"set_by" text NOT NULL,
	"set_at" timestamp with time zone NOT NULL,
	CONSTRAINT "plant_hours_ck" CHECK ("plant_hours"."hours_tenths" between 1 and 240)
);
--> statement-breakpoint
CREATE TABLE "plant_machines" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"purchased_on" date,
	"purchase_value_paise" bigint NOT NULL,
	"rate_basis" text NOT NULL,
	"rate_paise" bigint NOT NULL,
	"condition" text NOT NULL,
	"condition_since" timestamp with time zone NOT NULL,
	"note" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "plant_machines_ck" CHECK (char_length("plant_machines"."code") between 1 and 20 and char_length("plant_machines"."name") between 2 and 120 and char_length("plant_machines"."kind") between 1 and 30 and "plant_machines"."purchase_value_paise" >= 0 and "plant_machines"."rate_basis" in ('day', 'hour') and "plant_machines"."rate_paise" > 0 and "plant_machines"."condition" in ('working', 'under_repair', 'retired') and ("plant_machines"."note" is null or char_length("plant_machines"."note") <= 300) and "plant_machines"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "plant_costs" ADD CONSTRAINT "plant_costs_machine_id_plant_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "plant_machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_costs" ADD CONSTRAINT "plant_costs_deployment_id_plant_deployments_id_fk" FOREIGN KEY ("deployment_id") REFERENCES "plant_deployments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_deployments" ADD CONSTRAINT "plant_deployments_machine_id_plant_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "plant_machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plant_hours" ADD CONSTRAINT "plant_hours_deployment_id_plant_deployments_id_fk" FOREIGN KEY ("deployment_id") REFERENCES "plant_deployments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "plant_costs_key_uq" ON "plant_costs" USING btree ("org_id","request_key");--> statement-breakpoint
CREATE INDEX "plant_costs_machine_idx" ON "plant_costs" USING btree ("machine_id","on");--> statement-breakpoint
CREATE INDEX "plant_costs_project_idx" ON "plant_costs" USING btree ("org_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plant_deployments_key_uq" ON "plant_deployments" USING btree ("org_id","request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "plant_deployments_open_uq" ON "plant_deployments" USING btree ("machine_id") WHERE "plant_deployments"."status" = 'open';--> statement-breakpoint
CREATE INDEX "plant_deployments_machine_idx" ON "plant_deployments" USING btree ("machine_id","from_on");--> statement-breakpoint
CREATE INDEX "plant_deployments_project_idx" ON "plant_deployments" USING btree ("org_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plant_hours_day_uq" ON "plant_hours" USING btree ("deployment_id","on");--> statement-breakpoint
CREATE UNIQUE INDEX "plant_machines_code_uq" ON "plant_machines" USING btree ("org_id","code");