-- Erasing a person's name from their invoices (docs/design/data-rights.md §6, invoices-and-tax.md
-- I2). Invoices stay immutable: a correction is a credit note. The one change the guard allows is
-- the erasure of a recipient's name and address (a sole proprietor's trade account): the name
-- becomes 'Erased customer' and the address is cleared, every other column (amounts, GSTINs,
-- numbers, dates) as it was. Anything else, and any delete, raises as ledger_immutable() does.
CREATE FUNCTION invoices_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.recipient_name IS NOT NULL
    AND NEW.recipient_name = 'Erased customer'
    AND NEW.recipient_address IS NULL
    AND to_jsonb(NEW) - 'recipient_name' - 'recipient_address'
      = to_jsonb(OLD) - 'recipient_name' - 'recipient_address'
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ledger rows are immutable (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END
$$;
--> statement-breakpoint
DROP TRIGGER invoices_immutable ON invoices;
--> statement-breakpoint
CREATE TRIGGER invoices_immutable BEFORE UPDATE OR DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_guard();
