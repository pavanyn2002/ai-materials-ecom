CREATE TABLE "config_packs" (
	"id" text PRIMARY KEY NOT NULL,
	"pack" text NOT NULL,
	"version" integer NOT NULL,
	"country" text NOT NULL,
	"title" text,
	"note" text,
	"sha256" text NOT NULL,
	"manifest" jsonb NOT NULL,
	"status" text NOT NULL,
	"imported_by" text NOT NULL,
	"imported_at" timestamp with time zone NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"activated_by" text,
	"activated_at" timestamp with time zone,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	CONSTRAINT "config_packs_ck" CHECK ("config_packs"."status" in ('draft', 'reviewed', 'active', 'rejected')
        and "config_packs"."sha256" ~ '^[0-9a-f]{64}$'
        and char_length("config_packs"."pack") <= 40 and "config_packs"."version" between 1 and 999
        and ("config_packs"."title" is null or char_length("config_packs"."title") <= 200)
        and ("config_packs"."note" is null or char_length("config_packs"."note") <= 1000)
        and ("config_packs"."status" not in ('reviewed', 'active') or "config_packs"."reviewed_by" is not null)
        and ("config_packs"."status" <> 'active' or ("config_packs"."activated_by" is not null
          and "config_packs"."activated_by" <> "config_packs"."imported_by" and "config_packs"."activated_by" <> "config_packs"."reviewed_by"))
        and ("config_packs"."status" <> 'rejected' or "config_packs"."closed_by" is not null))
);
--> statement-breakpoint
CREATE TABLE "config_reminders" (
	"id" text PRIMARY KEY NOT NULL,
	"keys" jsonb NOT NULL,
	"sent_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "config_packs_open_file_uq" ON "config_packs" USING btree ("sha256") WHERE "config_packs"."status" in ('draft', 'reviewed', 'active');--> statement-breakpoint
CREATE UNIQUE INDEX "config_packs_active_version_uq" ON "config_packs" USING btree ("pack","version") WHERE "config_packs"."status" = 'active';--> statement-breakpoint
CREATE INDEX "config_packs_imported_idx" ON "config_packs" USING btree ("imported_at");--> statement-breakpoint
-- A rule pack is never deleted, moves only along the PACK machine (draft → reviewed | rejected,
-- reviewed → active | rejected | draft) and, once active or rejected, never changes; while
-- reviewed, its rows and reviewer are frozen; what was imported (the file's code, version and
-- hash, who imported it and when) never changes at all.
CREATE FUNCTION config_packs_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'config_packs rows are never deleted' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.status IN ('active', 'rejected') THEN
    RAISE EXCEPTION 'config_packs: a decided pack is never edited (%)', OLD.id USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
      (OLD.status = 'draft' AND NEW.status IN ('reviewed', 'rejected'))
      OR (OLD.status = 'reviewed' AND NEW.status IN ('active', 'rejected', 'draft'))) THEN
    RAISE EXCEPTION 'config_packs: % to % is not a transition', OLD.status, NEW.status
      USING ERRCODE = 'P0001';
  END IF;
  -- What a reviewer reviewed stays as it was: the decisions until the pack is reopened (or
  -- activated, which records each row's outcome), the reviewer until it is reopened.
  IF OLD.status = 'reviewed' AND NEW.status <> 'active'
      AND NEW.manifest IS DISTINCT FROM OLD.manifest THEN
    RAISE EXCEPTION 'config_packs: a reviewed pack''s rows change only when reopened (%)', OLD.id
      USING ERRCODE = 'P0001';
  END IF;
  IF OLD.status = 'reviewed' AND NEW.status <> 'draft'
      AND (NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
        OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at) THEN
    RAISE EXCEPTION 'config_packs: a reviewed pack keeps its reviewer (%)', OLD.id
      USING ERRCODE = 'P0001';
  END IF;
  IF NEW.pack IS DISTINCT FROM OLD.pack
      OR NEW.version IS DISTINCT FROM OLD.version
      OR NEW.country IS DISTINCT FROM OLD.country
      OR NEW.sha256 IS DISTINCT FROM OLD.sha256
      OR NEW.imported_by IS DISTINCT FROM OLD.imported_by
      OR NEW.imported_at IS DISTINCT FROM OLD.imported_at THEN
    RAISE EXCEPTION 'config_packs: what was imported never changes (%)', OLD.id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER config_packs_guard BEFORE UPDATE OR DELETE ON config_packs
  FOR EACH ROW EXECUTE FUNCTION config_packs_guard();