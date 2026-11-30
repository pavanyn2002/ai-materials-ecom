CREATE TABLE "project_workspaces" (
	"id" text PRIMARY KEY NOT NULL,
	"vendor_org_id" text NOT NULL,
	"status" text NOT NULL,
	"service_code" text NOT NULL,
	"request" jsonb NOT NULL,
	"client_name" text NOT NULL,
	"contact_kind" text NOT NULL,
	"contact_hash" text NOT NULL,
	"contact_hint" text NOT NULL,
	"escrow" boolean NOT NULL,
	"own_quote_id" text,
	"token_hash" text,
	"token_expires_at" timestamp with time zone,
	"project_id" text,
	"joined_by" text,
	"joined_at" timestamp with time zone,
	"activated_by" text,
	"activated_at" timestamp with time zone,
	"withdrawn_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "project_workspaces_status_ck" CHECK ("project_workspaces"."status" in ('invited', 'joined', 'active', 'withdrawn')),
	CONSTRAINT "project_workspaces_contact_ck" CHECK ("project_workspaces"."contact_kind" in ('phone', 'email')),
	CONSTRAINT "project_workspaces_joined_ck" CHECK (("project_workspaces"."status" in ('joined', 'active')) = ("project_workspaces"."project_id" is not null)),
	CONSTRAINT "project_workspaces_active_ck" CHECK (("project_workspaces"."status" = 'active') = ("project_workspaces"."activated_at" is not null)),
	CONSTRAINT "project_workspaces_name_ck" CHECK (char_length("project_workspaces"."client_name") between 1 and 120)
);
--> statement-breakpoint
DROP INDEX "project_milestones_one_in_money_uq";--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "source" text DEFAULT 'operator' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "escrow" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "project_workspaces" ADD CONSTRAINT "project_workspaces_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_workspaces_vendor_idx" ON "project_workspaces" USING btree ("vendor_org_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "project_workspaces_token_uq" ON "project_workspaces" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "project_workspaces_project_uq" ON "project_workspaces" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_milestones_one_in_money_uq" ON "project_milestones" USING btree ("project_id") WHERE "project_milestones"."status" in ('funding', 'funded', 'completed', 'issue', 'settling') or ("project_milestones"."status" = 'approved' and "project_milestones"."hold_id" is not null);--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_source_ck" CHECK ("projects"."source" in ('operator', 'vendor_brought'));