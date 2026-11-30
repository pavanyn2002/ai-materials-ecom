-- The definition register (docs/design/adaptability.md §3, A1, A2, A5, D-ADAPT-2; R3-13): one row
-- per revision of a structural definition (a custom field, a stage template, an approval policy,
-- …), its kind declared in code. Append-only like `config_values`: a row is never deleted, moves
-- only along the ITEM machine, and what it says never changes; a change is a new revision. The
-- CHECK holds the second person of a two-person revision (C5) as `config_values_ck` does.
CREATE TABLE "config_items" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"revision" integer NOT NULL,
	"base_revision" integer,
	"body" jsonb NOT NULL,
	"body_sha256" text NOT NULL,
	"status" text NOT NULL,
	"two_person" boolean NOT NULL,
	"valid_from" timestamp with time zone,
	"citation" text,
	"note" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"activated_by" text,
	"activated_at" timestamp with time zone,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"disabled_reason" text,
	CONSTRAINT "config_items_ck" CHECK ("config_items"."status" in ('draft', 'active', 'superseded', 'rejected', 'withdrawn', 'disabled')
        and "config_items"."kind" ~ '^[a-z][a-z0-9_]{1,39}$'
        and "config_items"."key" ~ '^[a-z][a-z0-9_.:-]{1,79}$'
        and "config_items"."revision" >= 1
        and ("config_items"."base_revision" is null or ("config_items"."base_revision" >= 1 and "config_items"."base_revision" < "config_items"."revision"))
        and "config_items"."body_sha256" ~ '^[0-9a-f]{64}$'
        and octet_length("config_items"."body"::text) <= 262144
        and ("config_items"."status" not in ('active', 'superseded') or ("config_items"."valid_from" is not null and "config_items"."activated_by" is not null and "config_items"."activated_at" is not null))
        and (not "config_items"."two_person" or "config_items"."created_by" = 'system' or "config_items"."activated_by" is null or "config_items"."activated_by" <> "config_items"."created_by")
        and (("config_items"."status" = 'disabled') = ("config_items"."disabled_reason" is not null))
        and ("config_items"."disabled_reason" is null or char_length("config_items"."disabled_reason") between 1 and 1000)
        and ("config_items"."status" not in ('rejected', 'withdrawn', 'disabled') or ("config_items"."closed_by" is not null and "config_items"."closed_at" is not null))
        and ("config_items"."citation" is null or char_length("config_items"."citation") <= 500)
        and ("config_items"."note" is null or char_length("config_items"."note") <= 500))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "config_items_active_uq" ON "config_items" USING btree ("kind","key") WHERE "config_items"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "config_items_revision_uq" ON "config_items" USING btree ("kind","key","revision");--> statement-breakpoint
CREATE INDEX "config_items_drafts_idx" ON "config_items" USING btree ("created_at") WHERE "config_items"."status" = 'draft';--> statement-breakpoint
-- A1: the ITEM machine (draft → active | rejected | withdrawn | disabled; active → superseded |
-- withdrawn | disabled); the revision's content and id never change; `valid_from` is set as a
-- draft of a kind that is not dated becomes active, the activation once, who closed it and when
-- only as it closes (superseded, rejected, withdrawn, disabled), and the reason only on disabling.
CREATE FUNCTION config_items_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER config_items_guard BEFORE UPDATE OR DELETE ON config_items
  FOR EACH ROW EXECUTE FUNCTION config_items_guard();
