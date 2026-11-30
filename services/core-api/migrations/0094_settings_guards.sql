-- The register is append-only (docs/design/configuration.md §2, §3, D33): a row is never
-- deleted, moves only along the VALUE machine (draft → active | rejected | withdrawn, active →
-- withdrawn), and what it says never changes; `valid_from` is set only as a draft becomes active.
CREATE FUNCTION config_values_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'config_values rows are never deleted' USING ERRCODE = 'P0001';
  END IF;
  IF NOT ((OLD.status = 'draft' AND NEW.status IN ('active', 'rejected', 'withdrawn'))
      OR (OLD.status = 'active' AND NEW.status = 'withdrawn')) THEN
    RAISE EXCEPTION 'config_values: % to % is not a transition', OLD.status, NEW.status
      USING ERRCODE = 'P0001';
  END IF;
  IF NEW.key IS DISTINCT FROM OLD.key
      OR NEW.scope IS DISTINCT FROM OLD.scope
      OR NEW.value IS DISTINCT FROM OLD.value
      OR NEW.approval IS DISTINCT FROM OLD.approval
      OR NEW.citation IS DISTINCT FROM OLD.citation
      OR NEW.note IS DISTINCT FROM OLD.note
      OR NEW.pack_id IS DISTINCT FROM OLD.pack_id
      OR NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR (NEW.valid_from IS DISTINCT FROM OLD.valid_from
        AND NOT (OLD.status = 'draft' AND NEW.status = 'active'))
      OR (OLD.status = 'active' AND (NEW.activated_by IS DISTINCT FROM OLD.activated_by
        OR NEW.activated_at IS DISTINCT FROM OLD.activated_at)) THEN
    RAISE EXCEPTION 'config_values: a value row is never edited (%)', OLD.id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER config_values_guard BEFORE UPDATE OR DELETE ON config_values
  FOR EACH ROW EXECUTE FUNCTION config_values_guard();
