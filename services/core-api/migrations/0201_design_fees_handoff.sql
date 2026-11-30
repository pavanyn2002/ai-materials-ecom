-- Design and architecture, fees and hand-off (docs/design/design-architecture.md §2; TX-01): the
-- designer's fee milestones (a schedule and its records: no money moves here, DA7), the quantity
-- schedules taken from drawing versions, and the hand-offs of approved design to a build project
-- (DA8). The design trades are data too (network.md, D38): Ops add `architecture` and
-- `interior_design` in the console, so no row is seeded here. Written to match drizzle-kit's output
-- for `src/modules/design/schema.ts`.
CREATE TABLE "design_fee_milestones" (
	"id" text PRIMARY KEY NOT NULL,
	"engagement_id" text NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"deliverable_id" text,
	"status" text NOT NULL,
	"moved_by" text,
	"moved_at" timestamp with time zone,
	"note" text,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "design_fee_milestones_ck" CHECK ("design_fee_milestones"."status" in ('planned', 'due', 'paid', 'waived') and "design_fee_milestones"."position" >= 1 and char_length("design_fee_milestones"."title") between 1 and 120 and "design_fee_milestones"."amount_paise" > 0 and ("design_fee_milestones"."note" is null or char_length("design_fee_milestones"."note") <= 300) and (("design_fee_milestones"."status" = 'planned') = ("design_fee_milestones"."moved_at" is null)) and ("design_fee_milestones"."moved_at" is null) = ("design_fee_milestones"."moved_by" is null) and "design_fee_milestones"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "design_quantity_sets" (
	"id" text PRIMARY KEY NOT NULL,
	"engagement_id" text NOT NULL,
	"version_id" text NOT NULL,
	"rows" jsonb NOT NULL,
	"note" text,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"published_at" timestamp with time zone,
	"handoff_id" text,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "design_quantity_sets_ck" CHECK ("design_quantity_sets"."status" in ('draft', 'published') and jsonb_typeof("design_quantity_sets"."rows") = 'array' and jsonb_array_length("design_quantity_sets"."rows") between 1 and 200 and ("design_quantity_sets"."note" is null or char_length("design_quantity_sets"."note") <= 500) and (("design_quantity_sets"."status" = 'published') = ("design_quantity_sets"."published_at" is not null)) and ("design_quantity_sets"."handoff_id" is null or "design_quantity_sets"."status" = 'published') and "design_quantity_sets"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "design_handoffs" (
	"id" text PRIMARY KEY NOT NULL,
	"engagement_id" text NOT NULL,
	"project_id" text NOT NULL,
	"version_ids" text[] NOT NULL,
	"quantity_set_ids" text[] NOT NULL,
	"boq_id" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "design_handoffs_ck" CHECK (cardinality("design_handoffs"."version_ids") >= 1 and cardinality("design_handoffs"."quantity_set_ids") <= 10 and (cardinality("design_handoffs"."quantity_set_ids") = 0) = ("design_handoffs"."boq_id" is null))
);
--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD CONSTRAINT "design_fee_milestones_engagement_id_design_engagements_id_fk" FOREIGN KEY ("engagement_id") REFERENCES "design_engagements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD CONSTRAINT "design_fee_milestones_deliverable_id_design_deliverables_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "design_deliverables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_quantity_sets" ADD CONSTRAINT "design_quantity_sets_engagement_id_design_engagements_id_fk" FOREIGN KEY ("engagement_id") REFERENCES "design_engagements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_quantity_sets" ADD CONSTRAINT "design_quantity_sets_version_id_design_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "design_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_handoffs" ADD CONSTRAINT "design_handoffs_engagement_id_design_engagements_id_fk" FOREIGN KEY ("engagement_id") REFERENCES "design_engagements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "design_fee_milestones_position_uq" ON "design_fee_milestones" USING btree ("engagement_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "design_quantity_sets_version_uq" ON "design_quantity_sets" USING btree ("version_id");--> statement-breakpoint
CREATE INDEX "design_quantity_sets_engagement_idx" ON "design_quantity_sets" USING btree ("engagement_id");--> statement-breakpoint
CREATE INDEX "design_handoffs_engagement_idx" ON "design_handoffs" USING btree ("engagement_id","created_at");--> statement-breakpoint
CREATE INDEX "design_handoffs_project_idx" ON "design_handoffs" USING btree ("project_id");--> statement-breakpoint
-- DA7: the fee schedule is frozen once the customer accepts it: its titles, amounts, order and
-- deliverables change, or a milestone is removed, only while the engagement is requested or
-- proposed (the proposal is being written). After that only the records of what the parties did
-- (status, who and when, the note, the version) change.
CREATE FUNCTION design_fee_kept() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
BEGIN
  SELECT status INTO state FROM design_engagements WHERE id = OLD.engagement_id;
  IF state IN ('requested', 'proposed') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an accepted fee schedule is kept as accepted' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW.id, NEW.engagement_id, NEW.position, NEW.title, NEW.amount_paise, NEW.deliverable_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.engagement_id, OLD.position, OLD.title, OLD.amount_paise, OLD.deliverable_id, OLD.created_at) THEN
    RAISE EXCEPTION 'an accepted fee schedule is kept as accepted' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER design_fee_milestones_kept BEFORE UPDATE OR DELETE ON design_fee_milestones
  FOR EACH ROW EXECUTE FUNCTION design_fee_kept();
--> statement-breakpoint
-- DA8: a published quantity schedule is final (its rows feed a BOQ's lineage); the one change is
-- the hand-off that used it being recorded, once. No schedule is ever deleted.
CREATE FUNCTION design_quantity_set_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a quantity schedule is never deleted' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.status = 'published'
     AND ((NEW.id, NEW.engagement_id, NEW.version_id, NEW.rows, NEW.note, NEW.status, NEW.created_by, NEW.created_at, NEW.published_at)
          IS DISTINCT FROM
          (OLD.id, OLD.engagement_id, OLD.version_id, OLD.rows, OLD.note, OLD.status, OLD.created_by, OLD.created_at, OLD.published_at)
          OR (OLD.handoff_id IS NOT NULL AND NEW.handoff_id IS DISTINCT FROM OLD.handoff_id)) THEN
    RAISE EXCEPTION 'a published quantity schedule is kept as published' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER design_quantity_sets_kept BEFORE UPDATE OR DELETE ON design_quantity_sets
  FOR EACH ROW EXECUTE FUNCTION design_quantity_set_kept();
--> statement-breakpoint
-- A hand-off is a record of what was handed over: never changed or removed.
CREATE FUNCTION design_handoff_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a design hand-off is kept as made (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER design_handoffs_kept BEFORE UPDATE OR DELETE ON design_handoffs
  FOR EACH ROW EXECUTE FUNCTION design_handoff_kept();
