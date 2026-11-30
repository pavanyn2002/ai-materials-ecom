-- A sent quote is frozen (docs/design/projects.md P3): only its status moves (superseded,
-- withdrawn, accepted, declined); its document, total and version never change, and it is never
-- deleted.
CREATE FUNCTION project_quote_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'project quotes are kept (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  IF (NEW.id, NEW.project_id, NEW.vendor_org_id, NEW.version, NEW.template_id, NEW.template_version,
      NEW.document, NEW.total_paise, NEW.sent_by, NEW.sent_at)
     IS DISTINCT FROM
     (OLD.id, OLD.project_id, OLD.vendor_org_id, OLD.version, OLD.template_id, OLD.template_version,
      OLD.document, OLD.total_paise, OLD.sent_by, OLD.sent_at) THEN
    RAISE EXCEPTION 'a sent quote changes only its status' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_quotes_frozen BEFORE UPDATE OR DELETE ON project_quotes
  FOR EACH ROW EXECUTE FUNCTION project_quote_frozen();
--> statement-breakpoint
ALTER TABLE project_quotes ADD CONSTRAINT project_quotes_ck CHECK (
  status IN ('sent', 'withdrawn', 'accepted', 'declined', 'superseded') AND total_paise >= 0 AND version > 0
);
--> statement-breakpoint
ALTER TABLE project_shortlist ADD CONSTRAINT project_shortlist_ck CHECK (
  status IN ('proposed', 'invited', 'declined', 'removed') AND rank > 0
);
