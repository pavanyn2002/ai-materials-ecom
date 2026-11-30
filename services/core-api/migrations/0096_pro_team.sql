CREATE TABLE "network_site_supervisors" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"project_id" text NOT NULL,
	"user_id" text NOT NULL,
	"assigned_by" text NOT NULL,
	"assigned_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" text
);
--> statement-breakpoint
DROP INDEX "background_checks_one_open_uq";--> statement-breakpoint
ALTER TABLE "background_checks" ADD COLUMN "scope" text DEFAULT 'party' NOT NULL;--> statement-breakpoint
ALTER TABLE "network_site_supervisors" ADD CONSTRAINT "network_site_supervisors_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "network_site_supervisors_current_uq" ON "network_site_supervisors" USING btree ("project_id") WHERE "network_site_supervisors"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "network_site_supervisors_org_idx" ON "network_site_supervisors" USING btree ("org_id","ended_at");--> statement-breakpoint
CREATE UNIQUE INDEX "background_checks_member_open_uq" ON "background_checks" USING btree ("org_id","subject_user_id") WHERE "background_checks"."status" in ('requested', 'pending') and "background_checks"."scope" = 'member';--> statement-breakpoint
CREATE UNIQUE INDEX "background_checks_one_open_uq" ON "background_checks" USING btree ("org_id") WHERE "background_checks"."status" in ('requested', 'pending') and "background_checks"."scope" = 'party';