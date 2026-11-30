CREATE TABLE "project_change_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"contract_id" text NOT NULL,
	"vendor_org_id" text NOT NULL,
	"quote_id" text NOT NULL,
	"reason" text NOT NULL,
	"price_impact_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"new_contract_id" text,
	"proposed_by" text NOT NULL,
	"decided_by" text,
	"created_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "project_change_requests_ck" CHECK ("project_change_requests"."status" in ('proposed', 'accepted', 'rejected', 'withdrawn') and ("project_change_requests"."status" = 'accepted') = ("project_change_requests"."new_contract_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "project_change_requests" ADD CONSTRAINT "project_change_requests_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_change_requests" ADD CONSTRAINT "project_change_requests_contract_id_project_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "project_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_change_requests" ADD CONSTRAINT "project_change_requests_quote_id_project_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "project_quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_change_requests" ADD CONSTRAINT "project_change_requests_new_contract_id_project_contracts_id_fk" FOREIGN KEY ("new_contract_id") REFERENCES "project_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_change_requests_project_idx" ON "project_change_requests" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "project_change_requests_open_uq" ON "project_change_requests" USING btree ("project_id") WHERE "project_change_requests"."status" = 'proposed';--> statement-breakpoint
-- A contracted vendor's changed quote is `proposed` until its change request is decided (M7).
ALTER TABLE project_quotes DROP CONSTRAINT project_quotes_ck;--> statement-breakpoint
ALTER TABLE project_quotes ADD CONSTRAINT project_quotes_ck CHECK (
  status IN ('sent', 'proposed', 'withdrawn', 'accepted', 'declined', 'superseded') AND total_paise >= 0 AND version > 0
);
