-- Catalogue guards (docs/design/catalogue.md I2): products and variants are archived or
-- discontinued, never deleted, and a variant never moves to another product.
CREATE FUNCTION catalogue_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'catalogue rows are archived, not deleted (%)', TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER catalogue_products_no_delete BEFORE DELETE ON catalogue_products
  FOR EACH ROW EXECUTE FUNCTION catalogue_no_delete();
--> statement-breakpoint
CREATE TRIGGER catalogue_variants_no_delete BEFORE DELETE ON catalogue_variants
  FOR EACH ROW EXECUTE FUNCTION catalogue_no_delete();
--> statement-breakpoint
CREATE FUNCTION catalogue_variant_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.product_id <> OLD.product_id OR NEW.sku <> OLD.sku THEN
    RAISE EXCEPTION 'a variant keeps its product and SKU' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER catalogue_variants_fixed BEFORE UPDATE ON catalogue_variants
  FOR EACH ROW EXECUTE FUNCTION catalogue_variant_fixed();
--> statement-breakpoint
ALTER TABLE catalogue_categories ADD CONSTRAINT catalogue_categories_status_ck CHECK (status IN ('active', 'archived'));
--> statement-breakpoint
ALTER TABLE catalogue_categories ADD CONSTRAINT catalogue_categories_bis_ck CHECK ((bis_scheme IS NULL) = (bis_standard IS NULL) AND (bis_scheme IS NULL OR bis_scheme IN ('licence', 'registration')));
--> statement-breakpoint
ALTER TABLE catalogue_products ADD CONSTRAINT catalogue_products_status_ck CHECK (status IN ('draft', 'active', 'archived') AND version >= 1);
--> statement-breakpoint
ALTER TABLE catalogue_variants ADD CONSTRAINT catalogue_variants_status_ck CHECK (status IN ('active', 'discontinued') AND (mrp_paise IS NULL OR mrp_paise > 0));
