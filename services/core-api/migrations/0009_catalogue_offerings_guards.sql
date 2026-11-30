-- Catalogue offering guards (docs/design/catalogue.md I9, I10): services and work items are
-- archived, never deleted, and a work item keeps its service, unit and materials flag, which
-- rate cards and sent quotes price by.
CREATE TRIGGER catalogue_services_no_delete BEFORE DELETE ON catalogue_services
  FOR EACH ROW EXECUTE FUNCTION catalogue_no_delete();
--> statement-breakpoint
CREATE TRIGGER catalogue_work_items_no_delete BEFORE DELETE ON catalogue_work_items
  FOR EACH ROW EXECUTE FUNCTION catalogue_no_delete();
--> statement-breakpoint
CREATE FUNCTION catalogue_work_item_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.service_code <> OLD.service_code OR NEW.unit <> OLD.unit
     OR NEW.includes_materials <> OLD.includes_materials THEN
    RAISE EXCEPTION 'a work item keeps its service, unit and materials flag' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER catalogue_work_items_fixed BEFORE UPDATE ON catalogue_work_items
  FOR EACH ROW EXECUTE FUNCTION catalogue_work_item_fixed();
--> statement-breakpoint
ALTER TABLE catalogue_services ADD CONSTRAINT catalogue_services_ck CHECK (status IN ('active', 'archived') AND sac_code ~ '^99[0-9]{4}$');
--> statement-breakpoint
ALTER TABLE catalogue_work_items ADD CONSTRAINT catalogue_work_items_status_ck CHECK (status IN ('active', 'archived'));
--> statement-breakpoint
ALTER TABLE catalogue_collections ADD CONSTRAINT catalogue_collections_status_ck CHECK (status IN ('draft', 'published', 'archived'));
