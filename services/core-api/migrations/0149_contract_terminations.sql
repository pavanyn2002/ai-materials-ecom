CREATE TABLE "project_contract_terminations" (
	"contract_id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"cause" text NOT NULL,
	"terminated_by_type" text NOT NULL,
	"terminated_by" text NOT NULL,
	"terminated_at" timestamp with time zone NOT NULL,
	"statement" jsonb,
	"statement_at" timestamp with time zone,
	"pdf_media_id" text
);
--> statement-breakpoint
ALTER TABLE "project_contract_terminations" ADD CONSTRAINT "project_contract_terminations_contract_id_project_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "project_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_contract_terminations" ADD CONSTRAINT "project_contract_terminations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_contract_terminations_project_uq" ON "project_contract_terminations" USING btree ("project_id");--> statement-breakpoint
-- Cancellation's document trail (docs/design/milestones.md §3b, TP-07). Written by hand: the parts
-- above as drizzle-kit writes them, the checks and triggers below.
ALTER TABLE project_contract_terminations ADD CONSTRAINT project_contract_terminations_ck CHECK (
  cause IN ('customer', 'staff', 'approved')
  AND terminated_by_type IN ('user', 'staff')
  AND char_length(terminated_by) BETWEEN 1 AND 64
  AND (statement IS NULL) = (statement_at IS NULL)
  AND (statement IS NULL OR jsonb_typeof(statement) = 'object')
  AND (pdf_media_id IS NULL OR statement IS NOT NULL)
);
--> statement-breakpoint
-- A termination is a record: who ended the contract and when never change, the statement is kept
-- once (when every hold has settled) and never changes after, and its PDF is set once.
CREATE FUNCTION project_contract_termination_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.contract_id = OLD.contract_id
    AND NEW.project_id = OLD.project_id
    AND NEW.cause = OLD.cause
    AND NEW.terminated_by_type = OLD.terminated_by_type
    AND NEW.terminated_by = OLD.terminated_by
    AND NEW.terminated_at = OLD.terminated_at
    AND (OLD.statement IS NULL OR (NEW.statement = OLD.statement AND NEW.statement_at = OLD.statement_at))
    AND (OLD.pdf_media_id IS NULL OR NEW.pdf_media_id IS NOT DISTINCT FROM OLD.pdf_media_id)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'contract terminations are records, not changed (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_contract_terminations_frozen BEFORE UPDATE OR DELETE ON project_contract_terminations
  FOR EACH ROW EXECUTE FUNCTION project_contract_termination_frozen();
--> statement-breakpoint
-- A cancelled project's contract in force ends `terminated` (TP-07); like `voided`, final.
ALTER TABLE project_contracts DROP CONSTRAINT project_contracts_status_ck;
--> statement-breakpoint
ALTER TABLE project_contracts ADD CONSTRAINT project_contracts_status_ck CHECK (
  status IN ('generated', 'signing', 'signed', 'voided', 'terminated')
);
--> statement-breakpoint
-- The agreed terms stay frozen (0028): only the PDF may be set, once, and the status may move. Now
-- also: only a signed version may become terminated, and a terminated one never changes again (it
-- is never signed, voided or reopened).
CREATE OR REPLACE FUNCTION project_contract_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.status <> 'terminated'
    AND (NEW.status <> 'terminated' OR OLD.status = 'signed')
    AND NEW.id = OLD.id
    AND NEW.project_id = OLD.project_id
    AND NEW.version = OLD.version
    AND NEW.vendor_org_id = OLD.vendor_org_id
    AND NEW.quote_id IS NOT DISTINCT FROM OLD.quote_id
    AND NEW.package_quote_id IS NOT DISTINCT FROM OLD.package_quote_id
    AND NEW.document = OLD.document
    AND NEW.contract_value_paise = OLD.contract_value_paise
    AND NEW.created_at = OLD.created_at
    AND (OLD.pdf_media_id IS NULL OR NEW.pdf_media_id IS NOT DISTINCT FROM OLD.pdf_media_id)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'contracts are versioned, not changed (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
