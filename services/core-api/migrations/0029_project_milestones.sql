CREATE TABLE "project_milestones" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"contract_id" text NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"due_on" text NOT NULL,
	"status" text NOT NULL,
	"intent_id" text,
	"hold_id" text,
	"proof_photo_ids" text[] DEFAULT '{}' NOT NULL,
	"completed_at" timestamp with time zone,
	"auto_release_at" timestamp with time zone,
	"issue" text,
	"released_at" timestamp with time zone,
	"fund_attempt" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_milestones_money_ck" CHECK ("project_milestones"."amount_paise" > 0 and "project_milestones"."gst_paise" >= 0 and "project_milestones"."taxable_paise" >= 0 and "project_milestones"."amount_paise" = "project_milestones"."gst_paise" + "project_milestones"."taxable_paise")
);
--> statement-breakpoint
CREATE TABLE "project_signatures" (
	"contract_id" text NOT NULL,
	"role" text NOT NULL,
	"provider" text NOT NULL,
	"envelope_ref" text NOT NULL,
	"link" text NOT NULL,
	"status" text NOT NULL,
	"signed_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_signatures_contract_id_role_pk" PRIMARY KEY("contract_id","role")
);
--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_contract_id_project_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "project_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_signatures" ADD CONSTRAINT "project_signatures_contract_id_project_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "project_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_milestones_position_uq" ON "project_milestones" USING btree ("contract_id","position");--> statement-breakpoint
CREATE INDEX "project_milestones_hold_idx" ON "project_milestones" USING btree ("hold_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_milestones_one_in_money_uq" ON "project_milestones" USING btree ("project_id") WHERE "project_milestones"."status" in ('funding', 'funded', 'completed', 'approved', 'issue');--> statement-breakpoint
CREATE INDEX "project_signatures_envelope_idx" ON "project_signatures" USING btree ("envelope_ref");--> statement-breakpoint
-- A milestone's place and money are the signed contract's (docs/design/milestones.md M4, M7):
-- they never change and milestones are never deleted. A change re-plans by superseding unfunded
-- milestones and adding the new version's.
CREATE FUNCTION project_milestone_terms_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.id = OLD.id
    AND NEW.project_id = OLD.project_id
    AND NEW.contract_id = OLD.contract_id
    AND NEW.position = OLD.position
    AND NEW.kind = OLD.kind
    AND NEW.amount_paise = OLD.amount_paise
    AND NEW.gst_paise = OLD.gst_paise
    AND NEW.taxable_paise = OLD.taxable_paise
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'milestone terms follow the contract (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_milestones_terms_frozen BEFORE UPDATE OR DELETE ON project_milestones
  FOR EACH ROW EXECUTE FUNCTION project_milestone_terms_frozen();
--> statement-breakpoint
ALTER TABLE project_milestones ADD CONSTRAINT project_milestones_status_ck CHECK (
  status IN ('pending', 'funding', 'funded', 'completed', 'approved', 'issue', 'released',
    'cancelled', 'refunding', 'refunded', 'superseded')
  AND kind IN ('work', 'handover')
  AND position > 0
  AND fund_attempt >= 0
);
--> statement-breakpoint
ALTER TABLE project_signatures ADD CONSTRAINT project_signatures_ck CHECK (
  role IN ('customer', 'vendor') AND status IN ('pending', 'signed', 'declined')
  AND (status = 'signed') = (signed_at IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE project_contracts ADD CONSTRAINT project_contracts_status_ck CHECK (
  status IN ('generated', 'signing', 'signed')
);
