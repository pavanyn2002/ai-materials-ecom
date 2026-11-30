-- Design fees through escrow (docs/design/design-fees-escrow.md §2; TP-03): an engagement's fees
-- pinned to escrow at acceptance (FE1), each fee's money at Payments (FE2 to FE5), and the
-- designer's reviewer seat on the build project with its notes (FE8).
CREATE TABLE "design_review_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"reviewer_id" text NOT NULL,
	"project_id" text NOT NULL,
	"version_id" text,
	"body" text NOT NULL,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"resolved_by" text,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "design_review_notes_ck" CHECK ("design_review_notes"."status" in ('open', 'resolved') and char_length("design_review_notes"."body") between 1 and 1000 and (("design_review_notes"."status" = 'resolved') = ("design_review_notes"."resolved_at" is not null)) and ("design_review_notes"."resolved_at" is null) = ("design_review_notes"."resolved_by" is null))
);
--> statement-breakpoint
CREATE TABLE "design_reviewers" (
	"id" text PRIMARY KEY NOT NULL,
	"engagement_id" text NOT NULL,
	"project_id" text NOT NULL,
	"designer_org_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"status" text NOT NULL,
	"invited_at" timestamp with time zone NOT NULL,
	"removed_at" timestamp with time zone,
	"version" integer NOT NULL,
	CONSTRAINT "design_reviewers_ck" CHECK ("design_reviewers"."status" in ('active', 'removed') and (("design_reviewers"."status" = 'removed') = ("design_reviewers"."removed_at" is not null)) and "design_reviewers"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "design_fee_milestones" DROP CONSTRAINT "design_fee_milestones_ck";--> statement-breakpoint
ALTER TABLE "design_engagements" ADD COLUMN "fee_escrow" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD COLUMN "intent_id" text;--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD COLUMN "hold_id" text;--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD COLUMN "pay_attempt" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD COLUMN "checkout" jsonb;--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD COLUMN "funded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD COLUMN "release_after" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD COLUMN "release_asked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD COLUMN "released_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD COLUMN "money_error" text;--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD COLUMN "refund_reason" text;--> statement-breakpoint
ALTER TABLE "design_review_notes" ADD CONSTRAINT "design_review_notes_reviewer_id_design_reviewers_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "design_reviewers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_review_notes" ADD CONSTRAINT "design_review_notes_version_id_design_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "design_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_reviewers" ADD CONSTRAINT "design_reviewers_engagement_id_design_engagements_id_fk" FOREIGN KEY ("engagement_id") REFERENCES "design_engagements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "design_review_notes_reviewer_idx" ON "design_review_notes" USING btree ("reviewer_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "design_reviewers_active_uq" ON "design_reviewers" USING btree ("project_id","designer_org_id") WHERE "design_reviewers"."status" = 'active';--> statement-breakpoint
CREATE INDEX "design_reviewers_designer_idx" ON "design_reviewers" USING btree ("designer_org_id","status");--> statement-breakpoint
CREATE INDEX "design_reviewers_engagement_idx" ON "design_reviewers" USING btree ("engagement_id");--> statement-breakpoint
CREATE INDEX "design_fee_milestones_hold_idx" ON "design_fee_milestones" USING btree ("hold_id");--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD CONSTRAINT "design_fee_milestones_money_ck" CHECK (("design_fee_milestones"."status" not in ('funding', 'funded', 'refunding', 'refunded') or ("design_fee_milestones"."intent_id" is not null and "design_fee_milestones"."hold_id" is not null)) and ("design_fee_milestones"."status" not in ('funded', 'refunding', 'refunded') or ("design_fee_milestones"."funded_at" is not null and "design_fee_milestones"."release_after" is not null)) and "design_fee_milestones"."pay_attempt" >= 0 and ("design_fee_milestones"."refund_reason" is null or char_length("design_fee_milestones"."refund_reason") <= 300) and ("design_fee_milestones"."money_error" is null or char_length("design_fee_milestones"."money_error") <= 200));--> statement-breakpoint
ALTER TABLE "design_fee_milestones" ADD CONSTRAINT "design_fee_milestones_ck" CHECK ("design_fee_milestones"."status" in ('planned', 'due', 'funding', 'funded', 'paid', 'waived', 'refunding', 'refunded') and "design_fee_milestones"."position" >= 1 and char_length("design_fee_milestones"."title") between 1 and 120 and "design_fee_milestones"."amount_paise" > 0 and ("design_fee_milestones"."note" is null or char_length("design_fee_milestones"."note") <= 300) and (("design_fee_milestones"."status" = 'planned') = ("design_fee_milestones"."moved_at" is null)) and ("design_fee_milestones"."moved_at" is null) = ("design_fee_milestones"."moved_by" is null) and "design_fee_milestones"."version" >= 1);--> statement-breakpoint
-- FE8, FE9: a reviewer's note is kept as written; only its closing (status, who, when) changes,
-- and neither a note nor a seat is ever deleted.
CREATE FUNCTION design_review_note_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a design review record is never deleted' USING ERRCODE = 'P0001';
  END IF;
  IF TG_TABLE_NAME = 'design_review_notes'
     AND (NEW.id, NEW.reviewer_id, NEW.project_id, NEW.version_id, NEW.body, NEW.created_by, NEW.created_at)
         IS DISTINCT FROM
         (OLD.id, OLD.reviewer_id, OLD.project_id, OLD.version_id, OLD.body, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'a review note is kept as written' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER design_review_notes_kept BEFORE UPDATE OR DELETE ON design_review_notes
  FOR EACH ROW EXECUTE FUNCTION design_review_note_kept();
--> statement-breakpoint
CREATE TRIGGER design_reviewers_kept BEFORE DELETE ON design_reviewers
  FOR EACH ROW EXECUTE FUNCTION design_review_note_kept();
