-- Projects guards (docs/design/projects.md §2): an inspection report is never changed or
-- deleted, and a project's path, status and request stay within their lists.
CREATE FUNCTION project_inspection_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'inspection reports are kept as filed (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_inspections_frozen BEFORE UPDATE OR DELETE ON project_inspections
  FOR EACH ROW EXECUTE FUNCTION project_inspection_frozen();
--> statement-breakpoint
ALTER TABLE projects ADD CONSTRAINT projects_ck CHECK (
  path IN ('quote', 'package')
  AND status IN ('requested', 'inspected', 'shortlisted', 'quoting', 'contracted', 'cancelled')
  AND (path = 'package') = (package_quote_id IS NOT NULL)
  AND pincode ~ '^[1-9][0-9]{5}$'
);
