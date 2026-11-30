-- Customer-requested revisions (docs/design/projects.md §14; TP-08).
--
-- `project_revision_requests`: the customer asks an invited vendor for a revised quote of a
-- released version (before the contract) or the contracted vendor for a change (after it). At most
-- one live request (`open`, `forwarded`) per project and vendor; a retried request lands once
-- (`client_id`). The message is the customer's personal data. `project_change_requests` gains the
-- request a change answers and the customer's note on rejecting it.
CREATE TABLE "project_revision_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"vendor_org_id" text NOT NULL,
	"phase" text NOT NULL,
	"source_quote_id" text NOT NULL,
	"contract_id" text,
	"reason_code" text NOT NULL,
	"message" text NOT NULL,
	"status" text NOT NULL,
	"forwarded_at" timestamp with time zone,
	"result_quote_id" text,
	"result_change_id" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"lapse_cause" text,
	"client_id" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_revision_requests_ck" CHECK ("project_revision_requests"."phase" in ('pre_contract', 'post_contract')
        and "project_revision_requests"."reason_code" in ('price', 'scope', 'materials', 'timeline', 'terms', 'other')
        and "project_revision_requests"."status" in ('open', 'forwarded', 'declined_by_ops', 'answered', 'withdrawn', 'lapsed')
        and ("project_revision_requests"."phase" = 'post_contract') = ("project_revision_requests"."contract_id" is not null)
        and ("project_revision_requests"."status" = 'answered') = ("project_revision_requests"."result_quote_id" is not null or "project_revision_requests"."result_change_id" is not null)
        and ("project_revision_requests"."status" = 'lapsed') = ("project_revision_requests"."lapse_cause" is not null)
        and ("project_revision_requests"."lapse_cause" is null or "project_revision_requests"."lapse_cause" in ('vendor_left', 'contracted', 'closed'))
        and ("project_revision_requests"."status" <> 'forwarded' or "project_revision_requests"."forwarded_at" is not null)
        and ("project_revision_requests"."status" <> 'declined_by_ops' or "project_revision_requests"."decision_note" is not null)
        and ("project_revision_requests"."decision_note" is null or char_length("project_revision_requests"."decision_note") between 3 and 2000)
        and char_length("project_revision_requests"."message") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "project_change_requests" ADD COLUMN "revision_request_id" text;--> statement-breakpoint
ALTER TABLE "project_change_requests" ADD COLUMN "decision_note" text;--> statement-breakpoint
ALTER TABLE "project_revision_requests" ADD CONSTRAINT "project_revision_requests_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_revision_requests" ADD CONSTRAINT "project_revision_requests_source_quote_id_project_quotes_id_fk" FOREIGN KEY ("source_quote_id") REFERENCES "project_quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_revision_requests" ADD CONSTRAINT "project_revision_requests_contract_id_project_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "project_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_revision_requests" ADD CONSTRAINT "project_revision_requests_result_quote_id_project_quotes_id_fk" FOREIGN KEY ("result_quote_id") REFERENCES "project_quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_revision_requests" ADD CONSTRAINT "project_revision_requests_result_change_id_project_change_requests_id_fk" FOREIGN KEY ("result_change_id") REFERENCES "project_change_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_revision_requests_project_idx" ON "project_revision_requests" USING btree ("project_id","created_at");--> statement-breakpoint
CREATE INDEX "project_revision_requests_status_idx" ON "project_revision_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "project_revision_requests_live_uq" ON "project_revision_requests" USING btree ("project_id","vendor_org_id") WHERE "project_revision_requests"."status" in ('open', 'forwarded');--> statement-breakpoint
CREATE UNIQUE INDEX "project_revision_requests_client_uq" ON "project_revision_requests" USING btree ("project_id","client_id");--> statement-breakpoint
ALTER TABLE "project_change_requests" ADD CONSTRAINT "project_change_requests_revision_request_id_project_revision_requests_id_fk" FOREIGN KEY ("revision_request_id") REFERENCES "project_revision_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_change_requests" ADD CONSTRAINT "project_change_requests_note_ck" CHECK ("project_change_requests"."decision_note" is null or char_length("project_change_requests"."decision_note") between 3 and 2000);--> statement-breakpoint
-- A request is kept as asked: who asked whom, about which version, why and when never change, and
-- nothing deletes one; only its decision moves (status, forwarding, the answer, the note, the
-- lapse). The one exception is erasing personal data (data rights): with the session setting
-- app.erasure = 'on', the message may become the marker '[erased]'.
CREATE FUNCTION project_revision_request_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.message = OLD.message
          OR (current_setting('app.erasure', true) = 'on' AND NEW.message = '[erased]'))
     AND (NEW.id, NEW.project_id, NEW.vendor_org_id, NEW.phase, NEW.source_quote_id,
          NEW.contract_id, NEW.reason_code, NEW.client_id, NEW.created_by, NEW.created_at)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.project_id, OLD.vendor_org_id, OLD.phase, OLD.source_quote_id,
          OLD.contract_id, OLD.reason_code, OLD.client_id, OLD.created_by, OLD.created_at)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a revision request is kept as asked (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_revision_requests_kept BEFORE UPDATE OR DELETE ON project_revision_requests
  FOR EACH ROW EXECUTE FUNCTION project_revision_request_kept();
