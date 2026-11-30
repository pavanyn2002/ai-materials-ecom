-- Paid inspections (docs/design/inspection-fees.md §2; plan TF-13, Q-G8). Written by hand,
-- as drizzle-kit would write the table, with the trigger below; its snapshot follows 0161's.
--
-- project_inspection_fees: one row per quote-path project whose request found a fee in force
-- (projects.inspections.fee_paise, 0 = free as shipped, so no row). The amount, its GST split, the
-- SAC, the words shown for what it covers, the cancellation and credit rule, the register rows they
-- came from and the site's place of supply are pinned at the request (IF1) and never change: a
-- trigger refuses any change to them, and any deletion. The other columns mirror where Payments
-- has the money (an intent, a hold of purpose `inspection`, its earn or refund).
--
-- The seven settings (projects.inspections.*) are commercial and dated, a lawyer's, a CA's or the
-- owner's to confirm: their shipped values are the registry's defaults, so no rows are seeded.
CREATE TABLE "project_inspection_fees" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"gst_rate_bps" integer NOT NULL,
	"sac_code" text NOT NULL,
	"covers" text NOT NULL,
	"rule" jsonb NOT NULL,
	"setting_refs" jsonb NOT NULL,
	"customer_state_code" text,
	"status" text NOT NULL,
	"intent_id" text,
	"hold_id" text,
	"pay_attempt" integer DEFAULT 0 NOT NULL,
	"checkout" jsonb,
	"held_at" timestamp with time zone,
	"inspected_at" timestamp with time zone,
	"earned_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"refund_paise" bigint,
	"refunded_paise" bigint DEFAULT 0 NOT NULL,
	"keep_paise" bigint,
	"credited_paise" bigint DEFAULT 0 NOT NULL,
	"waived_by" text,
	"waive_reason" text,
	"money_error" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "project_inspection_fees_ck" CHECK ("project_inspection_fees"."status" in ('unpaid', 'paying', 'held', 'earned', 'credited', 'refund_due', 'refunding', 'refunded', 'waived', 'void')
        and "project_inspection_fees"."amount_paise" > 0 and "project_inspection_fees"."taxable_paise" > 0 and "project_inspection_fees"."gst_paise" >= 0
        and "project_inspection_fees"."taxable_paise" + "project_inspection_fees"."gst_paise" = "project_inspection_fees"."amount_paise"
        and "project_inspection_fees"."gst_rate_bps" between 0 and 10000
        and "project_inspection_fees"."sac_code" ~ '^[0-9]{4,8}$'
        and char_length("project_inspection_fees"."covers") between 1 and 300
        and ("project_inspection_fees"."customer_state_code" is null or "project_inspection_fees"."customer_state_code" ~ '^[0-9]{2}$')
        and "project_inspection_fees"."pay_attempt" >= 0
        and "project_inspection_fees"."credited_paise" between 0 and "project_inspection_fees"."amount_paise"
        and "project_inspection_fees"."refunded_paise" between 0 and "project_inspection_fees"."amount_paise"
        and ("project_inspection_fees"."refund_paise" is null or "project_inspection_fees"."refund_paise" between 0 and "project_inspection_fees"."amount_paise")
        and ("project_inspection_fees"."keep_paise" is null or "project_inspection_fees"."keep_paise" between 0 and "project_inspection_fees"."amount_paise")
        and ("project_inspection_fees"."status" <> 'paying' or "project_inspection_fees"."intent_id" is not null)
        and ("project_inspection_fees"."status" not in ('held', 'earned', 'credited', 'refund_due', 'refunding', 'refunded') or "project_inspection_fees"."hold_id" is not null)
        and ("project_inspection_fees"."status" <> 'waived' or "project_inspection_fees"."waived_by" is not null)
        and ("project_inspection_fees"."waive_reason" is null or char_length("project_inspection_fees"."waive_reason") between 3 and 500))
);
--> statement-breakpoint
ALTER TABLE "project_inspection_fees" ADD CONSTRAINT "project_inspection_fees_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_inspection_fees_project_uq" ON "project_inspection_fees" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "project_inspection_fees_hold_idx" ON "project_inspection_fees" USING btree ("hold_id");--> statement-breakpoint
CREATE INDEX "project_inspection_fees_due_idx" ON "project_inspection_fees" USING btree ("status","updated_at");--> statement-breakpoint
-- IF1: the terms pinned at the request are kept as they were shown, and a fee is never deleted
-- (its rows are the money's record beside the audit log).
CREATE FUNCTION project_inspection_fee_terms_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inspection fees are never deleted' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.amount_paise IS DISTINCT FROM OLD.amount_paise
    OR NEW.taxable_paise IS DISTINCT FROM OLD.taxable_paise
    OR NEW.gst_paise IS DISTINCT FROM OLD.gst_paise
    OR NEW.gst_rate_bps IS DISTINCT FROM OLD.gst_rate_bps
    OR NEW.sac_code IS DISTINCT FROM OLD.sac_code
    OR NEW.covers IS DISTINCT FROM OLD.covers
    OR NEW.rule IS DISTINCT FROM OLD.rule
    OR NEW.setting_refs IS DISTINCT FROM OLD.setting_refs
    OR NEW.customer_state_code IS DISTINCT FROM OLD.customer_state_code
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'an inspection fee''s pinned terms never change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_inspection_fees_terms_kept BEFORE UPDATE OR DELETE ON project_inspection_fees
  FOR EACH ROW EXECUTE FUNCTION project_inspection_fee_terms_kept();
