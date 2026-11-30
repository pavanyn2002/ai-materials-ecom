-- Previews of configuration changes (docs/design/adaptability.md §10.2, A6, D-ADAPT-16; R3-37).
--
-- 1. `config_previews`: what a set of drafts would change, computed when it was asked for and kept
--    as it was: the drafts (setting values, definition revisions, proposed commission and
--    platform-fee rules), the keys the A6 check finds a draft by, and each effect's counts and up
--    to 20 samples (ids, places and amounts; never a person's name or contact). Never changed or
--    deleted: an activation names the preview it was made after.
-- 2. `config_items.preview_id`: the preview a revision was activated after (A6); set once, as it
--    activates, and never changed (0144's guard replaced to say so).
CREATE TABLE "config_previews" (
	"id" text PRIMARY KEY NOT NULL,
	"drafts" jsonb NOT NULL,
	"draft_keys" text[] NOT NULL,
	"effects" jsonb NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	CONSTRAINT "config_previews_ck" CHECK (jsonb_typeof("config_previews"."drafts") = 'array'
        and jsonb_typeof("config_previews"."effects") = 'array'
        and cardinality("config_previews"."draft_keys") between 1 and 20
        and octet_length("config_previews"."drafts"::text) <= 65536
        and octet_length("config_previews"."effects"::text) <= 4194304
        and char_length("config_previews"."requested_by") between 1 and 64)
);
--> statement-breakpoint
ALTER TABLE "config_items" ADD COLUMN "preview_id" text;--> statement-breakpoint
CREATE INDEX "config_previews_draft_keys_idx" ON "config_previews" USING gin ("draft_keys");--> statement-breakpoint
CREATE INDEX "config_previews_requested_idx" ON "config_previews" USING btree ("requested_at");--> statement-breakpoint
-- A preview is evidence of what was seen before an activation (A6): never changed or deleted.
CREATE FUNCTION config_previews_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'config_previews rows are never changed (% on %)', TG_OP, OLD.id USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER config_previews_immutable BEFORE UPDATE OR DELETE ON config_previews
  FOR EACH ROW EXECUTE FUNCTION config_previews_immutable();
--> statement-breakpoint
-- A1 (0131's guard, 0144's version): `preview_id` is written once, by the activation (draft to
-- active, from null), and joins what a revision never changes after that.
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
      OR (NEW.preview_id IS DISTINCT FROM OLD.preview_id
        AND NOT (OLD.status = 'draft' AND NEW.status = 'active' AND OLD.preview_id IS NULL))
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
