-- Approval policies (docs/design/adaptability.md §6.2, D-ADAPT-10; R3-26).
--
-- 1. `approval_instances`: an approval a policy opened in front of a transition (a quote reaching
--    the customer, a promotion going live, …): the process, the subject by id, the request's digest
--    and values, the policy revision it was opened under (A3), and its status. One live approval
--    (open or approved) per process and subject.
-- 2. `approval_steps`: its steps, a snapshot of the policy's stages (who may decide, how many,
--    constraints, SLA and escalation), the approvals given ("X for Y" by delegation).
-- 3. `approval_delegations`: a staff member's steps decided by another for a while.
-- Nothing here touches money or a record's own state: the owning module makes its transition
-- itself once the last step approves.
CREATE TABLE "approval_instances" (
	"id" text PRIMARY KEY NOT NULL,
	"process" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"stamp" text NOT NULL,
	"payload" jsonb NOT NULL,
	"amount_paise" bigint,
	"city" text,
	"pincode" text,
	"policy_item_id" text,
	"policy_revision" integer,
	"rule_index" integer NOT NULL,
	"rule_label" text,
	"stages" integer NOT NULL,
	"current_stage" integer NOT NULL,
	"status" text NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"excluded" text[] DEFAULT '{}' NOT NULL,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"closed_reason" text,
	CONSTRAINT "approval_instances_ck" CHECK ("approval_instances"."status" in ('open', 'approved', 'done', 'rejected', 'withdrawn', 'stale', 'failed')
        and "approval_instances"."process" ~ '^[a-z]+(\.[a-z_]+){2,}$'
        and "approval_instances"."subject_type" ~ '^[a-z][a-z0-9_]{1,39}$'
        and "approval_instances"."stamp" ~ '^[0-9a-f]{64}$'
        and jsonb_typeof("approval_instances"."payload") = 'object' and octet_length("approval_instances"."payload"::text) <= 16384
        and ("approval_instances"."amount_paise" is null or "approval_instances"."amount_paise" >= 0)
        and (("approval_instances"."policy_item_id" is null) = ("approval_instances"."policy_revision" is null))
        and "approval_instances"."rule_index" between 0 and 19
        and "approval_instances"."stages" between 1 and 6
        and "approval_instances"."current_stage" between 1 and "approval_instances"."stages"
        and (("approval_instances"."status" in ('open', 'approved')) = ("approval_instances"."closed_at" is null))
        and (("approval_instances"."closed_by" is null) = ("approval_instances"."closed_at" is null))
        and ("approval_instances"."closed_reason" is null or char_length("approval_instances"."closed_reason") between 1 and 500)
        and ("approval_instances"."rule_label" is null or char_length("approval_instances"."rule_label") <= 80))
);
--> statement-breakpoint
CREATE TABLE "approval_steps" (
	"id" text PRIMARY KEY NOT NULL,
	"instance_id" text NOT NULL,
	"stage" integer NOT NULL,
	"status" text NOT NULL,
	"label" text,
	"need" integer NOT NULL,
	"approvers" jsonb NOT NULL,
	"constraints" text[] NOT NULL,
	"sla_hours" integer NOT NULL,
	"on_breach" text NOT NULL,
	"escalate_to" jsonb,
	"fallback" boolean NOT NULL,
	"approvals" jsonb NOT NULL,
	"opened_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"breached_at" timestamp with time zone,
	"escalated_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"decided_by" text,
	"note" text,
	CONSTRAINT "approval_steps_ck" CHECK ("approval_steps"."status" in ('waiting', 'open', 'approved', 'rejected', 'cancelled')
        and "approval_steps"."stage" between 1 and 6
        and "approval_steps"."need" between 1 and 5
        and "approval_steps"."sla_hours" between 1 and 720
        and "approval_steps"."on_breach" in ('notify', 'escalate_to')
        and (("approval_steps"."on_breach" = 'escalate_to') = ("approval_steps"."escalate_to" is not null))
        and jsonb_typeof("approval_steps"."approvers") = 'array' and jsonb_typeof("approval_steps"."approvals") = 'array'
        and (("approval_steps"."opened_at" is null) = ("approval_steps"."due_at" is null))
        and ("approval_steps"."status" <> 'waiting' or "approval_steps"."opened_at" is null)
        and ("approval_steps"."status" not in ('open', 'approved', 'rejected') or "approval_steps"."opened_at" is not null)
        and ("approval_steps"."breached_at" is null or "approval_steps"."opened_at" is not null)
        and ("approval_steps"."escalated_at" is null or "approval_steps"."breached_at" is not null)
        and (("approval_steps"."status" in ('approved', 'rejected')) = ("approval_steps"."decided_at" is not null))
        and (("approval_steps"."decided_by" is null) = ("approval_steps"."decided_at" is null))
        and ("approval_steps"."note" is null or char_length("approval_steps"."note") <= 500)
        and ("approval_steps"."label" is null or char_length("approval_steps"."label") <= 80))
);
--> statement-breakpoint
CREATE TABLE "approval_delegations" (
	"id" text PRIMARY KEY NOT NULL,
	"delegator_id" text NOT NULL,
	"delegate_id" text NOT NULL,
	"process" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"permissions" text[] NOT NULL,
	"cities" text[],
	"note" text,
	"created_at" timestamp with time zone NOT NULL,
	"revoked_by" text,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "approval_delegations_ck" CHECK ("approval_delegations"."delegator_id" <> "approval_delegations"."delegate_id"
        and "approval_delegations"."delegator_id" ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'
        and "approval_delegations"."delegate_id" ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'
        and ("approval_delegations"."process" is null or "approval_delegations"."process" ~ '^[a-z]+(\.[a-z_]+){2,}$')
        and "approval_delegations"."ends_at" > "approval_delegations"."starts_at"
        and "approval_delegations"."ends_at" <= "approval_delegations"."starts_at" + interval '90 days'
        and ("approval_delegations"."note" is null or char_length("approval_delegations"."note") <= 500)
        and (("approval_delegations"."revoked_by" is null) = ("approval_delegations"."revoked_at" is null)))
);
--> statement-breakpoint
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_instance_id_approval_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "approval_instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "approval_instances_live_uq" ON "approval_instances" USING btree ("process","subject_id") WHERE "approval_instances"."status" in ('open', 'approved');--> statement-breakpoint
CREATE INDEX "approval_instances_subject_idx" ON "approval_instances" USING btree ("subject_id","process");--> statement-breakpoint
CREATE INDEX "approval_instances_requested_idx" ON "approval_instances" USING btree ("requested_by","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "approval_steps_stage_uq" ON "approval_steps" USING btree ("instance_id","stage");--> statement-breakpoint
CREATE INDEX "approval_steps_open_idx" ON "approval_steps" USING btree ("due_at") WHERE "approval_steps"."status" = 'open';--> statement-breakpoint
CREATE INDEX "approval_delegations_delegate_idx" ON "approval_delegations" USING btree ("delegate_id","ends_at");--> statement-breakpoint
CREATE INDEX "approval_delegations_delegator_idx" ON "approval_delegations" USING btree ("delegator_id","ends_at");
