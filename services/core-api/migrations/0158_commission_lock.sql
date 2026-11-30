-- The commission fixed at signing, and Ops' per-project override (docs/design/milestones.md §4b;
-- plan TF-11, Q-G1). Written by hand, as drizzle-kit would write the tables and columns,
-- with the triggers below; its snapshot follows 0157's (TF-10's, merged with it in batch 6).
--
-- `project_contracts.commission_bps`: the commission a contract drawn up with
-- `projects.commission.lock_at_signing` on fixed and printed; its releases take it. Null on every
-- contract before, and on those drawn up with the setting off: each release takes the rule then.
ALTER TABLE "project_contracts" ADD COLUMN "commission_bps" integer;--> statement-breakpoint
ALTER TABLE "project_contracts" ADD CONSTRAINT "project_contracts_commission_ck" CHECK ("project_contracts"."commission_bps" is null or "project_contracts"."commission_bps" between 0 and 10000);--> statement-breakpoint
CREATE TABLE "project_commission_overrides" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"commission_bps" integer NOT NULL,
	"from_bps" integer NOT NULL,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decline_note" text,
	CONSTRAINT "project_commission_overrides_ck" CHECK ("project_commission_overrides"."commission_bps" between 0 and 10000 and "project_commission_overrides"."from_bps" between 0 and 10000 and "project_commission_overrides"."status" in ('pending', 'applied', 'declined', 'withdrawn', 'stale') and char_length("project_commission_overrides"."reason") between 10 and 500 and ("project_commission_overrides"."status" = 'pending') = ("project_commission_overrides"."decided_at" is null) and ("project_commission_overrides"."decided_by" is null) = ("project_commission_overrides"."decided_at" is null) and ("project_commission_overrides"."status" <> 'applied' or "project_commission_overrides"."decided_by" <> "project_commission_overrides"."requested_by"))
);
--> statement-breakpoint
ALTER TABLE "project_commission_overrides" ADD CONSTRAINT "project_commission_overrides_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_commission_overrides_pending_uq" ON "project_commission_overrides" USING btree ("project_id") WHERE "project_commission_overrides"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "project_commission_overrides_project_idx" ON "project_commission_overrides" USING btree ("project_id","decided_at");--> statement-breakpoint
-- A request is a record: what was asked, by whom, when and why never change, and nothing deletes
-- one; a pending request is decided once (applied, declined, withdrawn or stale) and then never
-- changes again, so the applied rows are the project's rate history.
CREATE FUNCTION project_commission_override_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.status = 'pending'
    AND NEW.id = OLD.id
    AND NEW.project_id = OLD.project_id
    AND NEW.commission_bps = OLD.commission_bps
    AND NEW.from_bps = OLD.from_bps
    AND NEW.reason = OLD.reason
    AND NEW.requested_by = OLD.requested_by
    AND NEW.requested_at = OLD.requested_at
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'commission overrides are records, not changed (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_commission_overrides_kept BEFORE UPDATE OR DELETE ON project_commission_overrides
  FOR EACH ROW EXECUTE FUNCTION project_commission_override_kept();
--> statement-breakpoint
-- The agreed terms stay frozen (0028, 0149): now the fixed commission too, which a version keeps
-- from its drawing up and no update changes.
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
    AND NEW.commission_bps IS NOT DISTINCT FROM OLD.commission_bps
    AND (OLD.pdf_media_id IS NULL OR NEW.pdf_media_id IS NOT DISTINCT FROM OLD.pdf_media_id)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'contracts are versioned, not changed (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
