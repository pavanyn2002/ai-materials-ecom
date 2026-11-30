-- Design and architecture, the core (docs/design/design-architecture.md §2; TX-01): a designer's
-- profile and portfolio, a customer's engagement with a designer, its versioned briefs, and its
-- deliverables with their versions. A brief is never rewritten (only erasure replaces its words),
-- and a submitted version's note and files never change (DA4, DA5). Written to match drizzle-kit's
-- output for `src/modules/design/schema.ts`; snapshot chained on 0196's.
CREATE TABLE "design_profiles" (
	"org_id" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"headline" text NOT NULL,
	"about" text NOT NULL,
	"cities" text[] NOT NULL,
	"specialities" text[] NOT NULL,
	"fee_note" text,
	"listed_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "design_profiles_ck" CHECK ("design_profiles"."status" in ('draft', 'listed', 'unlisted') and char_length("design_profiles"."headline") between 1 and 120 and char_length("design_profiles"."about") <= 2000 and cardinality("design_profiles"."cities") <= 10 and cardinality("design_profiles"."specialities") <= 10 and ("design_profiles"."fee_note" is null or char_length("design_profiles"."fee_note") between 1 and 200) and ("design_profiles"."status" <> 'listed' or "design_profiles"."listed_at" is not null) and "design_profiles"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "design_portfolio_items" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"work_kind" text NOT NULL,
	"city" text,
	"year" smallint,
	"area_sqft" integer,
	"media_ids" text[] NOT NULL,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "design_portfolio_items_ck" CHECK ("design_portfolio_items"."status" in ('published', 'hidden') and char_length("design_portfolio_items"."title") between 1 and 120 and char_length("design_portfolio_items"."summary") <= 1000 and char_length("design_portfolio_items"."work_kind") between 1 and 40 and ("design_portfolio_items"."city" is null or char_length("design_portfolio_items"."city") between 1 and 60) and ("design_portfolio_items"."year" is null or "design_portfolio_items"."year" between 1950 and 2100) and ("design_portfolio_items"."area_sqft" is null or "design_portfolio_items"."area_sqft" between 1 and 10000000) and cardinality("design_portfolio_items"."media_ids") between 1 and 6 and "design_portfolio_items"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "design_engagements" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"designer_org_id" text NOT NULL,
	"title" text NOT NULL,
	"work_kind" text NOT NULL,
	"city" text NOT NULL,
	"status" text NOT NULL,
	"fee_total_paise" bigint,
	"proposal_note" text,
	"proposed_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"close_reason" text,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "design_engagements_ck" CHECK ("design_engagements"."status" in ('requested', 'proposed', 'active', 'completed', 'declined', 'cancelled') and char_length("design_engagements"."title") between 1 and 120 and char_length("design_engagements"."work_kind") between 1 and 40 and char_length("design_engagements"."city") between 1 and 60 and ("design_engagements"."fee_total_paise" is null or "design_engagements"."fee_total_paise" >= 0) and ("design_engagements"."proposal_note" is null or char_length("design_engagements"."proposal_note") <= 1000) and ("design_engagements"."close_reason" is null or char_length("design_engagements"."close_reason") <= 500) and "design_engagements"."version" >= 1),
	CONSTRAINT "design_engagements_steps_ck" CHECK (("design_engagements"."status" in ('requested') or "design_engagements"."fee_total_paise" is not null or "design_engagements"."status" in ('declined', 'cancelled')) and ("design_engagements"."status" not in ('active', 'completed') or "design_engagements"."accepted_at" is not null) and (("design_engagements"."status" in ('completed', 'declined', 'cancelled')) = ("design_engagements"."closed_at" is not null)))
);
--> statement-breakpoint
CREATE TABLE "design_briefs" (
	"id" text PRIMARY KEY NOT NULL,
	"engagement_id" text NOT NULL,
	"number" integer NOT NULL,
	"body" jsonb NOT NULL,
	"written_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "design_briefs_ck" CHECK ("design_briefs"."number" >= 1 and jsonb_typeof("design_briefs"."body") = 'object' and octet_length("design_briefs"."body"::text) <= 20000)
);
--> statement-breakpoint
CREATE TABLE "design_deliverables" (
	"id" text PRIMARY KEY NOT NULL,
	"engagement_id" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"sheet_ref" text,
	"approved_version_id" text,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "design_deliverables_ck" CHECK ("design_deliverables"."kind" in ('concept', 'drawing') and char_length("design_deliverables"."title") between 1 and 120 and ("design_deliverables"."sheet_ref" is null or char_length("design_deliverables"."sheet_ref") between 1 and 20) and "design_deliverables"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "design_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"deliverable_id" text NOT NULL,
	"engagement_id" text NOT NULL,
	"number" integer NOT NULL,
	"status" text NOT NULL,
	"note" text,
	"files" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"submitted_by" text,
	"submitted_at" timestamp with time zone,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"version" integer NOT NULL,
	CONSTRAINT "design_versions_ck" CHECK ("design_versions"."status" in ('draft', 'submitted', 'changes_requested', 'approved', 'superseded') and "design_versions"."number" >= 1 and jsonb_typeof("design_versions"."files") = 'array' and jsonb_array_length("design_versions"."files") <= 20 and ("design_versions"."note" is null or char_length("design_versions"."note") <= 1000) and ("design_versions"."decision_note" is null or char_length("design_versions"."decision_note") <= 1000) and "design_versions"."version" >= 1),
	CONSTRAINT "design_versions_steps_ck" CHECK (("design_versions"."status" = 'draft' or ("design_versions"."submitted_at" is not null and "design_versions"."submitted_by" is not null and jsonb_array_length("design_versions"."files") >= 1)) and ("design_versions"."status" not in ('approved', 'changes_requested') or ("design_versions"."decided_at" is not null and "design_versions"."decided_by" is not null)))
);
--> statement-breakpoint
ALTER TABLE "design_briefs" ADD CONSTRAINT "design_briefs_engagement_id_design_engagements_id_fk" FOREIGN KEY ("engagement_id") REFERENCES "design_engagements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_deliverables" ADD CONSTRAINT "design_deliverables_engagement_id_design_engagements_id_fk" FOREIGN KEY ("engagement_id") REFERENCES "design_engagements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_versions" ADD CONSTRAINT "design_versions_deliverable_id_design_deliverables_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "design_deliverables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_versions" ADD CONSTRAINT "design_versions_engagement_id_design_engagements_id_fk" FOREIGN KEY ("engagement_id") REFERENCES "design_engagements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "design_profiles_listed_idx" ON "design_profiles" USING btree ("status","listed_at");--> statement-breakpoint
CREATE INDEX "design_portfolio_items_org_idx" ON "design_portfolio_items" USING btree ("org_id","status","created_at");--> statement-breakpoint
CREATE INDEX "design_engagements_customer_idx" ON "design_engagements" USING btree ("customer_id","status","created_at");--> statement-breakpoint
CREATE INDEX "design_engagements_designer_idx" ON "design_engagements" USING btree ("designer_org_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "design_briefs_number_uq" ON "design_briefs" USING btree ("engagement_id","number");--> statement-breakpoint
CREATE INDEX "design_deliverables_engagement_idx" ON "design_deliverables" USING btree ("engagement_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "design_versions_number_uq" ON "design_versions" USING btree ("deliverable_id","number");--> statement-breakpoint
CREATE INDEX "design_versions_engagement_idx" ON "design_versions" USING btree ("engagement_id","created_at");--> statement-breakpoint
-- DA4: a brief is never rewritten or deleted. The one change allowed is the erasure's, which
-- replaces its words (data-rights.md); every other column stays as it was.
CREATE FUNCTION design_brief_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND current_setting('app.erasure', true) = 'on'
     AND (NEW.id, NEW.engagement_id, NEW.number, NEW.written_by, NEW.created_at)
         IS NOT DISTINCT FROM (OLD.id, OLD.engagement_id, OLD.number, OLD.written_by, OLD.created_at) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a design brief is kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER design_briefs_kept BEFORE UPDATE OR DELETE ON design_briefs
  FOR EACH ROW EXECUTE FUNCTION design_brief_kept();
--> statement-breakpoint
-- DA5: a version's identity, number, note and files change only while it is a draft; no version
-- is ever deleted. Its status, decision and the customer's words (erased on request) may change.
CREATE FUNCTION design_version_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a design version is never deleted' USING ERRCODE = 'P0001';
  END IF;
  -- Only the machine's moves, and a decision, once made, is never rewritten.
  IF NEW.status <> OLD.status
     AND NOT ((OLD.status = 'draft' AND NEW.status = 'submitted')
              OR (OLD.status = 'submitted' AND NEW.status IN ('approved', 'changes_requested'))
              OR (OLD.status = 'approved' AND NEW.status = 'superseded')) THEN
    RAISE EXCEPTION 'a design version cannot move from % to %', OLD.status, NEW.status USING ERRCODE = 'P0001';
  END IF;
  IF OLD.decided_at IS NOT NULL
     AND (NEW.decided_by, NEW.decided_at) IS DISTINCT FROM (OLD.decided_by, OLD.decided_at) THEN
    RAISE EXCEPTION 'a design version''s decision is kept as made' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.status <> 'draft'
     AND (NEW.id, NEW.deliverable_id, NEW.engagement_id, NEW.number, NEW.note, NEW.files, NEW.created_by, NEW.created_at)
         IS DISTINCT FROM
         (OLD.id, OLD.deliverable_id, OLD.engagement_id, OLD.number, OLD.note, OLD.files, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'a submitted design version is kept as submitted' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER design_versions_kept BEFORE UPDATE OR DELETE ON design_versions
  FOR EACH ROW EXECUTE FUNCTION design_version_kept();
