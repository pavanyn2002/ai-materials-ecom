-- Custom fields' answers (docs/design/adaptability.md §6.1.3; TP-20).
--
-- `custom_field_answers`: one row each time a custom field's value on a record is set or cleared,
-- written in the same transaction as the value. A field's newest row is the definition revision
-- its answer was given under; the rows are its history (who, when, what). The value is kept only
-- for a field holding no personal data (the audit's rule, §6.1.1); a personal field keeps only that
-- it changed.
CREATE TABLE "custom_field_answers" (
	"id" text PRIMARY KEY NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"field" text NOT NULL,
	"item_id" text NOT NULL,
	"revision" integer NOT NULL,
	"change" text NOT NULL,
	"value" jsonb,
	"personal_data" text NOT NULL,
	"by_kind" text NOT NULL,
	"by_id" text,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "custom_field_answers_ck" CHECK ("custom_field_answers"."record_type" ~ '^[a-z][a-z0-9_]{1,39}$'
        and "custom_field_answers"."field" ~ '^[a-z][a-z0-9_]{1,31}$'
        and "custom_field_answers"."revision" >= 1
        and "custom_field_answers"."change" in ('set', 'cleared')
        and "custom_field_answers"."personal_data" in ('none', 'direct', 'sensitive')
        and "custom_field_answers"."by_kind" in ('customer', 'vendor', 'staff', 'system')
        and ("custom_field_answers"."by_id" is null or char_length("custom_field_answers"."by_id") between 1 and 64)
        and ("custom_field_answers"."value" is null or ("custom_field_answers"."change" = 'set' and "custom_field_answers"."personal_data" = 'none'))
        and ("custom_field_answers"."value" is null or octet_length("custom_field_answers"."value"::text) <= 16384))
);
--> statement-breakpoint
CREATE INDEX "custom_field_answers_record_idx" ON "custom_field_answers" USING btree ("record_type","record_id","field","at");--> statement-breakpoint
-- An answer is kept as given: nothing deletes one, and the only change allowed is clearing its kept
-- value (a person's erasure, or a deleted field's purge); who, when, which revision and what
-- happened never change.
CREATE FUNCTION custom_field_answer_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.value IS NULL
     AND (NEW.id, NEW.record_type, NEW.record_id, NEW.field, NEW.item_id, NEW.revision, NEW.change,
          NEW.personal_data, NEW.by_kind, NEW.by_id, NEW.at)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.record_type, OLD.record_id, OLD.field, OLD.item_id, OLD.revision, OLD.change,
          OLD.personal_data, OLD.by_kind, OLD.by_id, OLD.at)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a custom field answer is kept as given (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER custom_field_answers_kept BEFORE UPDATE OR DELETE ON custom_field_answers
  FOR EACH ROW EXECUTE FUNCTION custom_field_answer_kept();
