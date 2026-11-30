-- Package quotes are frozen (docs/design/packages.md K2): a quote is never updated or deleted,
-- so the price a customer accepted can always be shown as it was.
CREATE FUNCTION catalogue_package_quote_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'package quotes are frozen (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER catalogue_package_quotes_frozen BEFORE UPDATE OR DELETE ON catalogue_package_quotes
  FOR EACH ROW EXECUTE FUNCTION catalogue_package_quote_frozen();
--> statement-breakpoint
-- Packages are archived, never deleted: quotes name them.
CREATE TRIGGER catalogue_packages_no_delete BEFORE DELETE ON catalogue_packages
  FOR EACH ROW EXECUTE FUNCTION catalogue_no_delete();
--> statement-breakpoint
ALTER TABLE catalogue_packages ADD CONSTRAINT catalogue_packages_ck CHECK (
  kind IN ('measured', 'fixed')
  AND status IN ('draft', 'active', 'archived')
  AND version >= 0
  AND (status <> 'active' OR version > 0)
);
--> statement-breakpoint
ALTER TABLE catalogue_package_quotes ADD CONSTRAINT catalogue_package_quotes_ck CHECK (
  subject_kind IN ('user', 'ops') AND total_paise >= 0
);
