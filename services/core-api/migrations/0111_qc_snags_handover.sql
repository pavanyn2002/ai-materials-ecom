CREATE TABLE "project_qc_checks" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"milestone_id" text NOT NULL,
	"contract_id" text NOT NULL,
	"kind" text NOT NULL,
	"checklist_key" text NOT NULL,
	"checklist_version" integer NOT NULL,
	"results" jsonb NOT NULL,
	"passed" integer NOT NULL,
	"failed" integer NOT NULL,
	"not_applicable" integer NOT NULL,
	"client_id" text NOT NULL,
	"request_hash" text NOT NULL,
	"captured_at" timestamp with time zone,
	"submitted_by" text NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_qc_checks_kind_ck" CHECK ("project_qc_checks"."kind" in ('qc', 'handover')),
	CONSTRAINT "project_qc_checks_counts_ck" CHECK ("project_qc_checks"."passed" >= 0 and "project_qc_checks"."failed" >= 0 and "project_qc_checks"."not_applicable" >= 0)
);
--> statement-breakpoint
CREATE TABLE "project_snag_holds" (
	"milestone_id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"hold_id" text NOT NULL,
	"disputed_at" timestamp with time zone,
	"cleared_at" timestamp with time zone,
	"tried_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "project_snags" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"milestone_id" text NOT NULL,
	"qc_check_id" text,
	"item_key" text,
	"client_id" text,
	"request_hash" text,
	"title" text NOT NULL,
	"description" text,
	"photo_ids" text[] NOT NULL,
	"raised_by_kind" text NOT NULL,
	"raised_by" text NOT NULL,
	"raised_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"fix_note" text,
	"fix_photo_ids" text[] DEFAULT '{}' NOT NULL,
	"fixed_by" text,
	"fixed_at" timestamp with time zone,
	"verified_by" text,
	"verified_at" timestamp with time zone,
	"reopened_count" integer DEFAULT 0 NOT NULL,
	"last_rejection" text,
	"accepted_statement" text,
	"accepted_by" text,
	"accepted_at" timestamp with time zone,
	"withdrawn_by" text,
	"withdrawn_at" timestamp with time zone,
	"withdraw_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_snags_status_ck" CHECK ("project_snags"."status" in ('open', 'fixed', 'closed', 'accepted', 'withdrawn')),
	CONSTRAINT "project_snags_raised_by_ck" CHECK ("project_snags"."raised_by_kind" in ('customer', 'staff')),
	CONSTRAINT "project_snags_item_ck" CHECK (("project_snags"."qc_check_id" is null) = ("project_snags"."item_key" is null)),
	CONSTRAINT "project_snags_photos_ck" CHECK (cardinality("project_snags"."photo_ids") between 1 and 20 and cardinality("project_snags"."fix_photo_ids") <= 20),
	CONSTRAINT "project_snags_fixed_ck" CHECK ("project_snags"."status" <> 'fixed' or ("project_snags"."fixed_at" is not null and cardinality("project_snags"."fix_photo_ids") > 0)),
	CONSTRAINT "project_snags_closed_ck" CHECK ("project_snags"."status" <> 'closed' or "project_snags"."verified_at" is not null),
	CONSTRAINT "project_snags_accepted_ck" CHECK ("project_snags"."status" <> 'accepted' or ("project_snags"."accepted_statement" is not null and "project_snags"."accepted_at" is not null)),
	CONSTRAINT "project_snags_withdrawn_ck" CHECK ("project_snags"."status" <> 'withdrawn' or ("project_snags"."withdraw_reason" is not null and "project_snags"."withdrawn_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "project_qc_checks" ADD CONSTRAINT "project_qc_checks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_qc_checks" ADD CONSTRAINT "project_qc_checks_milestone_id_project_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_qc_checks" ADD CONSTRAINT "project_qc_checks_contract_id_project_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "project_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_snag_holds" ADD CONSTRAINT "project_snag_holds_milestone_id_project_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_snag_holds" ADD CONSTRAINT "project_snag_holds_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_snags" ADD CONSTRAINT "project_snags_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_snags" ADD CONSTRAINT "project_snags_milestone_id_project_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_snags" ADD CONSTRAINT "project_snags_qc_check_id_project_qc_checks_id_fk" FOREIGN KEY ("qc_check_id") REFERENCES "project_qc_checks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_qc_checks_client_uq" ON "project_qc_checks" USING btree ("project_id","client_id");--> statement-breakpoint
CREATE INDEX "project_qc_checks_milestone_idx" ON "project_qc_checks" USING btree ("milestone_id","submitted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "project_snags_item_uq" ON "project_snags" USING btree ("qc_check_id","item_key") WHERE "project_snags"."qc_check_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "project_snags_client_uq" ON "project_snags" USING btree ("project_id","client_id") WHERE "project_snags"."client_id" is not null;--> statement-breakpoint
CREATE INDEX "project_snags_project_idx" ON "project_snags" USING btree ("project_id","status");--> statement-breakpoint
CREATE INDEX "project_snags_milestone_idx" ON "project_snags" USING btree ("milestone_id","status");