-- Vendor scorecards (docs/design/vendor-scorecards.md §2; TP-16).
-- Numbered 0153 when batch 4 was assembled (built as 0154 alongside the plan's other tasks).
--
-- `vendor_scorecard_exclusions`: Ops leave one record out of one indicator of a vendor's scorecard,
-- with a reason and a note (V4). At most one in force per record and indicator; revoked, never
-- deleted, and nothing but the revocation ever changes (a trigger).
-- `vendor_scorecard_snapshots`: a vendor's whole calculation for one closed IST month (V5), written
-- once by the monthly job; Ops' recompute replaces it only with different figures, numbering the
-- revision. Never deleted.
-- Two indexes on Projects' tables let a vendor's contracts and projects be found without a scan.
CREATE TABLE "vendor_scorecard_exclusions" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"indicator" text NOT NULL,
	"record_kind" text NOT NULL,
	"record_id" text NOT NULL,
	"reason" text NOT NULL,
	"note" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"revoked_by" text,
	"revoked_at" timestamp with time zone,
	"revoke_note" text,
	CONSTRAINT "vendor_scorecard_exclusions_ck" CHECK ("vendor_scorecard_exclusions"."indicator" in ('projects_completed', 'milestones_on_time', 'issues_raised', 'issues_upheld', 'snags_per_handover', 'contracts_cancelled', 'invitations_accepted', 'quote_response_hours', 'review_average')
        and "vendor_scorecard_exclusions"."record_kind" in ('project', 'milestone', 'invitation', 'snag', 'review')
        and "vendor_scorecard_exclusions"."reason" in ('customer_caused', 'force_majeure', 'platform_caused', 'data_error', 'other')
        and char_length("vendor_scorecard_exclusions"."record_id") between 1 and 40
        and char_length("vendor_scorecard_exclusions"."note") between 10 and 500
        and ("vendor_scorecard_exclusions"."revoked_at" is null) = ("vendor_scorecard_exclusions"."revoked_by" is null)
        and ("vendor_scorecard_exclusions"."revoked_at" is null) = ("vendor_scorecard_exclusions"."revoke_note" is null)
        and ("vendor_scorecard_exclusions"."revoke_note" is null or char_length("vendor_scorecard_exclusions"."revoke_note") between 10 and 500)
        and ("vendor_scorecard_exclusions"."revoked_at" is null or "vendor_scorecard_exclusions"."revoked_at" >= "vendor_scorecard_exclusions"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "vendor_scorecard_snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"period" text NOT NULL,
	"rules_version" integer NOT NULL,
	"calculation" jsonb NOT NULL,
	"revision" integer NOT NULL,
	"computed_by" text NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "vendor_scorecard_snapshots_ck" CHECK ("vendor_scorecard_snapshots"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
        and "vendor_scorecard_snapshots"."rules_version" >= 1 and "vendor_scorecard_snapshots"."revision" >= 1
        and jsonb_typeof("vendor_scorecard_snapshots"."calculation") = 'object')
);
--> statement-breakpoint
ALTER TABLE "vendor_scorecard_exclusions" ADD CONSTRAINT "vendor_scorecard_exclusions_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_scorecard_snapshots" ADD CONSTRAINT "vendor_scorecard_snapshots_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_scorecard_exclusions_active_uq" ON "vendor_scorecard_exclusions" USING btree ("org_id","indicator","record_kind","record_id") WHERE "vendor_scorecard_exclusions"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "vendor_scorecard_exclusions_org_idx" ON "vendor_scorecard_exclusions" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_scorecard_snapshots_period_uq" ON "vendor_scorecard_snapshots" USING btree ("org_id","period");--> statement-breakpoint
CREATE INDEX "projects_vendor_idx" ON "projects" USING btree ("vendor_org_id","status");--> statement-breakpoint
CREATE INDEX "project_contracts_vendor_idx" ON "project_contracts" USING btree ("vendor_org_id");--> statement-breakpoint
-- V4: an exclusion is never deleted, and only its revocation is ever written, once.
CREATE FUNCTION vendor_scorecard_exclusions_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'vendor_scorecard_exclusions rows are never deleted (%)', OLD.id USING ERRCODE = 'P0001';
  END IF;
  IF OLD.revoked_at IS NOT NULL
     OR (NEW.id, NEW.org_id, NEW.indicator, NEW.record_kind, NEW.record_id, NEW.reason, NEW.note, NEW.created_by, NEW.created_at)
        IS DISTINCT FROM
        (OLD.id, OLD.org_id, OLD.indicator, OLD.record_kind, OLD.record_id, OLD.reason, OLD.note, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'only an exclusion''s revocation is written, once (%)', OLD.id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vendor_scorecard_exclusions_kept BEFORE UPDATE OR DELETE ON vendor_scorecard_exclusions
  FOR EACH ROW EXECUTE FUNCTION vendor_scorecard_exclusions_kept();
--> statement-breakpoint
-- V5: a snapshot is replaced by a recompute, never deleted.
CREATE FUNCTION vendor_scorecard_snapshots_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'vendor_scorecard_snapshots rows are never deleted (%)', OLD.id USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vendor_scorecard_snapshots_kept BEFORE DELETE ON vendor_scorecard_snapshots
  FOR EACH ROW EXECUTE FUNCTION vendor_scorecard_snapshots_kept();
