-- Configuration versions (docs/design/adaptability.md §10.3; R3-38).
--
-- `config_versions`: one row per activation set (one draft activated or an item retired, values
-- saved together, an import), numbered 1, 2, … in this deployment under the register's counter
-- lock, written in the activation's own transaction: the setting rows it activated (each with the
-- value its scope read before) and the item revisions it activated or retired (each with the
-- revision in force before). A rollback to a version reads them to make drafts. Never changed or
-- deleted. `settings` holds up to 20 MB: an import of up to 8 MB keeps each value and the one
-- before it.
CREATE TABLE "config_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"number" integer NOT NULL,
	"label" text NOT NULL,
	"source" text NOT NULL,
	"package_id" text,
	"settings" jsonb NOT NULL,
	"items" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "config_versions_ck" CHECK ("config_versions"."number" >= 1
        and "config_versions"."source" in ('draft', 'batch', 'package')
        and (("config_versions"."source" = 'package') = ("config_versions"."package_id" is not null))
        and char_length("config_versions"."label") between 1 and 200
        and jsonb_typeof("config_versions"."settings") = 'array'
        and jsonb_typeof("config_versions"."items") = 'array'
        and jsonb_array_length("config_versions"."settings") + jsonb_array_length("config_versions"."items") >= 1
        and octet_length("config_versions"."settings"::text) <= 20971520
        and octet_length("config_versions"."items"::text) <= 2097152
        and char_length("config_versions"."created_by") between 1 and 64)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "config_versions_number_uq" ON "config_versions" USING btree ("number");--> statement-breakpoint
-- A version is the record a rollback restores from: never changed or deleted.
CREATE FUNCTION config_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'config_versions rows are never changed (% on %)', TG_OP, OLD.id USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER config_versions_immutable BEFORE UPDATE OR DELETE ON config_versions
  FOR EACH ROW EXECUTE FUNCTION config_versions_immutable();
