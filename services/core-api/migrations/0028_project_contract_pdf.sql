ALTER TABLE "project_contracts" ALTER COLUMN "pdf_media_id" DROP NOT NULL;
--> statement-breakpoint
-- The PDF is requested once the contract commits (docs/design/projects.md §2), so a refused
-- acceptance leaves no document behind. The agreed terms stay frozen: only the PDF may be set,
-- once, and the status may move (R1-22 signing). A change of terms is still a new version.
CREATE OR REPLACE FUNCTION project_contract_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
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
