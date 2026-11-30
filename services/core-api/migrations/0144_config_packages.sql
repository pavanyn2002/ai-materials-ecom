-- Configuration packages (docs/design/adaptability.md §10.1, D-ADAPT-16; R3-36).
--
-- 1. `config_imports`: a `brand:config-package/1` file imported here: its manifest, its SHA-256,
--    and each item with the admin's decision and the draft it became; `open → activated |
--    discarded`. One open import of a file at a time. A package holding a secret, a statutory
--    value or personal data is refused before it is stored (A7, A8).
-- 2. `config_items.package_id` and `config_values.package_id`: the import that drafted a revision
--    or a value; null when a person here did. Like every other column, never changed once written
--    (the registers' guards are replaced to say so).
-- 3. `config_items_ck` takes bodies up to 3 MB of jsonb text (a translation pack, 2 MB as JSON).
CREATE TABLE "config_imports" (
	"id" text PRIMARY KEY NOT NULL,
	"package_id" text NOT NULL,
	"package_version" integer NOT NULL,
	"produced_at" timestamp with time zone NOT NULL,
	"produced_by" text NOT NULL,
	"release" text NOT NULL,
	"environment" text NOT NULL,
	"kinds" jsonb NOT NULL,
	"sha256" text NOT NULL,
	"entries" jsonb NOT NULL,
	"status" text NOT NULL,
	"imported_by" text NOT NULL,
	"imported_at" timestamp with time zone NOT NULL,
	"activated_by" text,
	"activated_at" timestamp with time zone,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	CONSTRAINT "config_imports_ck" CHECK ("config_imports"."status" in ('open', 'activated', 'discarded')
        and "config_imports"."sha256" ~ '^[0-9a-f]{64}$'
        and char_length("config_imports"."package_id") between 1 and 64
        and "config_imports"."package_version" >= 0
        and char_length("config_imports"."produced_by") between 1 and 64
        and char_length("config_imports"."release") between 1 and 100
        and char_length("config_imports"."environment") between 1 and 40
        and jsonb_typeof("config_imports"."kinds") = 'array'
        and jsonb_typeof("config_imports"."entries") = 'array'
        and octet_length("config_imports"."entries"::text) <= 16777216
        and ("config_imports"."status" <> 'activated' or ("config_imports"."activated_by" is not null and "config_imports"."activated_at" is not null))
        and ("config_imports"."status" <> 'discarded' or ("config_imports"."closed_by" is not null and "config_imports"."closed_at" is not null)))
);
--> statement-breakpoint
ALTER TABLE "config_items" ADD COLUMN "package_id" text;--> statement-breakpoint
ALTER TABLE "config_values" ADD COLUMN "package_id" text;--> statement-breakpoint
-- A translation pack's body is up to 2 MB as compact JSON (R3-34, `maxBodyBytes`), and jsonb's
-- text adds a space after every `:` and `,`; 0131's 256 KB refused any larger pack. Widened to 3 MB,
-- every other condition as 0131 wrote it. NOT VALID, as widening cannot fail a row: no scan under
-- the exclusive lock. The next release may VALIDATE it.
ALTER TABLE "config_items" DROP CONSTRAINT "config_items_ck";--> statement-breakpoint
ALTER TABLE "config_items" ADD CONSTRAINT "config_items_ck" CHECK ("config_items"."status" in ('draft', 'active', 'superseded', 'rejected', 'withdrawn', 'disabled')
        and "config_items"."kind" ~ '^[a-z][a-z0-9_]{1,39}$'
        and "config_items"."key" ~ '^[a-z][a-z0-9_.:-]{1,79}$'
        and "config_items"."revision" >= 1
        and ("config_items"."base_revision" is null or ("config_items"."base_revision" >= 1 and "config_items"."base_revision" < "config_items"."revision"))
        and "config_items"."body_sha256" ~ '^[0-9a-f]{64}$'
        and octet_length("config_items"."body"::text) <= 3145728
        and ("config_items"."status" not in ('active', 'superseded') or ("config_items"."valid_from" is not null and "config_items"."activated_by" is not null and "config_items"."activated_at" is not null))
        and (not "config_items"."two_person" or "config_items"."created_by" = 'system' or "config_items"."activated_by" is null or "config_items"."activated_by" <> "config_items"."created_by")
        and (("config_items"."status" = 'disabled') = ("config_items"."disabled_reason" is not null))
        and ("config_items"."disabled_reason" is null or char_length("config_items"."disabled_reason") between 1 and 1000)
        and ("config_items"."status" not in ('rejected', 'withdrawn', 'disabled') or ("config_items"."closed_by" is not null and "config_items"."closed_at" is not null))
        and ("config_items"."citation" is null or char_length("config_items"."citation") <= 500)
        and ("config_items"."note" is null or char_length("config_items"."note") <= 500)) NOT VALID;--> statement-breakpoint
CREATE UNIQUE INDEX "config_imports_open_file_uq" ON "config_imports" USING btree ("sha256") WHERE "config_imports"."status" = 'open';--> statement-breakpoint
CREATE INDEX "config_imports_imported_idx" ON "config_imports" USING btree ("imported_at");--> statement-breakpoint
-- A1 (0131's guard): `package_id` joins what a revision never changes.
CREATE OR REPLACE FUNCTION config_items_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'config_items rows are never deleted' USING ERRCODE = 'P0001';
  END IF;
  IF NOT ((OLD.status = 'draft' AND NEW.status IN ('active', 'rejected', 'withdrawn', 'disabled'))
      OR (OLD.status = 'active' AND NEW.status IN ('superseded', 'withdrawn', 'disabled'))) THEN
    RAISE EXCEPTION 'config_items: % to % is not a transition', OLD.status, NEW.status
      USING ERRCODE = 'P0001';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
      OR NEW.kind IS DISTINCT FROM OLD.kind
      OR NEW.key IS DISTINCT FROM OLD.key
      OR NEW.revision IS DISTINCT FROM OLD.revision
      OR NEW.base_revision IS DISTINCT FROM OLD.base_revision
      OR NEW.body IS DISTINCT FROM OLD.body
      OR NEW.body_sha256 IS DISTINCT FROM OLD.body_sha256
      OR NEW.two_person IS DISTINCT FROM OLD.two_person
      OR NEW.citation IS DISTINCT FROM OLD.citation
      OR NEW.note IS DISTINCT FROM OLD.note
      OR NEW.package_id IS DISTINCT FROM OLD.package_id
      OR NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR (NEW.valid_from IS DISTINCT FROM OLD.valid_from
        AND NOT (OLD.status = 'draft' AND NEW.status = 'active' AND OLD.valid_from IS NULL))
      OR ((NEW.activated_by IS DISTINCT FROM OLD.activated_by
          OR NEW.activated_at IS DISTINCT FROM OLD.activated_at)
        AND NOT (OLD.status = 'draft' AND NEW.status = 'active'))
      OR ((NEW.closed_by IS DISTINCT FROM OLD.closed_by
          OR NEW.closed_at IS DISTINCT FROM OLD.closed_at)
        AND NEW.status NOT IN ('superseded', 'rejected', 'withdrawn', 'disabled'))
      OR (NEW.disabled_reason IS DISTINCT FROM OLD.disabled_reason AND NEW.status <> 'disabled') THEN
    RAISE EXCEPTION 'config_items: a revision is never edited (%)', OLD.id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- The settings register's guard (0094): `package_id` joins what a value row never changes.
CREATE OR REPLACE FUNCTION config_values_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
      OR NEW.package_id IS DISTINCT FROM OLD.package_id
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
