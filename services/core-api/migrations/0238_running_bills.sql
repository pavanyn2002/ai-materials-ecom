CREATE TABLE "project_contract_items" (
	"id" text PRIMARY KEY NOT NULL,
	"item_contract_id" text NOT NULL,
	"position" integer NOT NULL,
	"code" text NOT NULL,
	"description" text NOT NULL,
	"unit" text NOT NULL,
	"contract_qty_milli" bigint NOT NULL,
	"rate_paise" bigint NOT NULL,
	"gst_rate_bps" integer NOT NULL,
	"sac_code" text NOT NULL,
	"variation_id" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_contract_items_ck" CHECK ("project_contract_items"."contract_qty_milli" > 0 and "project_contract_items"."rate_paise" >= 0 and "project_contract_items"."gst_rate_bps" in (0, 500, 1200, 1800, 2800) and char_length("project_contract_items"."code") <= 20 and char_length("project_contract_items"."description") between 1 and 500)
);
--> statement-breakpoint
CREATE TABLE "project_item_contracts" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"contract_id" text NOT NULL,
	"vendor_org_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"escrow" boolean NOT NULL,
	"retention_bps" integer NOT NULL,
	"advance_paise" bigint NOT NULL,
	"advance_recovery_bps" integer NOT NULL,
	"cess_bps" integer NOT NULL,
	"advance_milestone_id" text,
	"retention_milestone_id" text,
	"proposed_by" text NOT NULL,
	"proposed_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_item_contracts_ck" CHECK ("project_item_contracts"."status" in ('proposed', 'active', 'closed', 'declined', 'withdrawn') and "project_item_contracts"."source" in ('quote', 'boq', 'manual') and "project_item_contracts"."retention_bps" between 0 and 1000 and "project_item_contracts"."advance_paise" >= 0 and "project_item_contracts"."advance_recovery_bps" between 0 and 10000 and "project_item_contracts"."cess_bps" between 0 and 200 and ("project_item_contracts"."escrow" = false or "project_item_contracts"."cess_bps" = 0)),
	CONSTRAINT "project_item_contracts_closed_ck" CHECK (("project_item_contracts"."status" = 'closed') = ("project_item_contracts"."closed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "project_measurements" (
	"id" text PRIMARY KEY NOT NULL,
	"item_contract_id" text NOT NULL,
	"item_id" text NOT NULL,
	"project_id" text NOT NULL,
	"kind" text NOT NULL,
	"corrects_id" text,
	"measured_on" date NOT NULL,
	"location" text NOT NULL,
	"nos_milli" bigint,
	"length_milli" bigint,
	"breadth_milli" bigint,
	"depth_milli" bigint,
	"quantity_milli" bigint NOT NULL,
	"note" text,
	"photo_ids" text[] DEFAULT '{}' NOT NULL,
	"measured_by" text NOT NULL,
	"status" text NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"dispute_reason" text,
	"request_key" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_measurements_ck" CHECK ("project_measurements"."kind" in ('measure', 'correction') and "project_measurements"."status" in ('submitted', 'approved', 'disputed', 'withdrawn') and (("project_measurements"."kind" = 'measure' and "project_measurements"."quantity_milli" > 0 and "project_measurements"."corrects_id" is null) or ("project_measurements"."kind" = 'correction' and "project_measurements"."quantity_milli" <> 0 and "project_measurements"."corrects_id" is not null)) and char_length("project_measurements"."location") between 1 and 200 and cardinality("project_measurements"."photo_ids") <= 10 and ("project_measurements"."status" <> 'disputed' or "project_measurements"."dispute_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "project_ra_bill_lines" (
	"bill_id" text NOT NULL,
	"item_id" text NOT NULL,
	"cumulative_qty_milli" bigint NOT NULL,
	"previous_qty_milli" bigint NOT NULL,
	"this_qty_milli" bigint NOT NULL,
	"rate_paise" bigint NOT NULL,
	"amount_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	CONSTRAINT "project_ra_bill_lines_bill_id_item_id_pk" PRIMARY KEY("bill_id","item_id"),
	CONSTRAINT "project_ra_bill_lines_ck" CHECK ("project_ra_bill_lines"."this_qty_milli" = "project_ra_bill_lines"."cumulative_qty_milli" - "project_ra_bill_lines"."previous_qty_milli" and "project_ra_bill_lines"."cumulative_qty_milli" >= 0 and "project_ra_bill_lines"."previous_qty_milli" >= 0)
);
--> statement-breakpoint
CREATE TABLE "project_ra_bills" (
	"id" text PRIMARY KEY NOT NULL,
	"item_contract_id" text NOT NULL,
	"project_id" text NOT NULL,
	"number" integer NOT NULL,
	"final" boolean NOT NULL,
	"status" text NOT NULL,
	"gross_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"retention_paise" bigint NOT NULL,
	"advance_recovery_paise" bigint NOT NULL,
	"tds_paise" bigint NOT NULL,
	"tds_section" text,
	"cess_paise" bigint NOT NULL,
	"net_paise" bigint NOT NULL,
	"milestone_id" text,
	"invoice_id" text,
	"invoice_number" text,
	"prepared_by" text NOT NULL,
	"prepared_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"return_reason" text,
	"request_key" text NOT NULL,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_ra_bills_money_ck" CHECK ("project_ra_bills"."gross_paise" > 0 and "project_ra_bills"."gst_paise" >= 0 and "project_ra_bills"."retention_paise" >= 0 and "project_ra_bills"."advance_recovery_paise" >= 0 and "project_ra_bills"."tds_paise" >= 0 and "project_ra_bills"."cess_paise" >= 0 and "project_ra_bills"."gross_paise" - "project_ra_bills"."retention_paise" - "project_ra_bills"."advance_recovery_paise" - "project_ra_bills"."tds_paise" - "project_ra_bills"."cess_paise" >= 0 and "project_ra_bills"."net_paise" = "project_ra_bills"."gross_paise" + "project_ra_bills"."gst_paise" - "project_ra_bills"."retention_paise" - "project_ra_bills"."advance_recovery_paise" - "project_ra_bills"."tds_paise" - "project_ra_bills"."cess_paise"),
	CONSTRAINT "project_ra_bills_ck" CHECK ("project_ra_bills"."status" in ('submitted', 'approved', 'returned') and "project_ra_bills"."number" > 0 and ("project_ra_bills"."tds_section" is null or "project_ra_bills"."tds_section" in ('194C', '393')) and ("project_ra_bills"."tds_paise" = 0 or "project_ra_bills"."tds_section" is not null) and ("project_ra_bills"."status" <> 'returned' or "project_ra_bills"."return_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "project_ra_payments" (
	"id" text PRIMARY KEY NOT NULL,
	"item_contract_id" text NOT NULL,
	"kind" text NOT NULL,
	"bill_id" text,
	"amount_paise" bigint NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"received_on" date NOT NULL,
	"recorded_by" text NOT NULL,
	"request_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_ra_payments_ck" CHECK ("project_ra_payments"."amount_paise" > 0 and "project_ra_payments"."kind" in ('advance', 'bill', 'retention') and "project_ra_payments"."method" in ('bank', 'upi', 'cheque', 'cash', 'other') and (("project_ra_payments"."kind" = 'bill') = ("project_ra_payments"."bill_id" is not null)) and ("project_ra_payments"."reference" is null or char_length("project_ra_payments"."reference") <= 100))
);
--> statement-breakpoint
CREATE TABLE "project_variations" (
	"id" text PRIMARY KEY NOT NULL,
	"item_contract_id" text NOT NULL,
	"item_id" text,
	"code" text,
	"description" text,
	"unit" text,
	"rate_paise" bigint,
	"gst_rate_bps" integer,
	"sac_code" text,
	"extra_qty_milli" bigint NOT NULL,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"proposed_by" text NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_variations_ck" CHECK ("project_variations"."status" in ('proposed', 'accepted', 'rejected', 'withdrawn') and "project_variations"."extra_qty_milli" > 0 and char_length("project_variations"."reason") between 10 and 1000 and ("project_variations"."item_id" is not null or ("project_variations"."description" is not null and "project_variations"."unit" is not null and "project_variations"."rate_paise" is not null and "project_variations"."rate_paise" >= 0 and "project_variations"."gst_rate_bps" is not null and "project_variations"."sac_code" is not null)))
);
--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "ra_part" text;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "ra_bill_id" text;--> statement-breakpoint
ALTER TABLE "project_contract_items" ADD CONSTRAINT "project_contract_items_item_contract_id_project_item_contracts_id_fk" FOREIGN KEY ("item_contract_id") REFERENCES "project_item_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_contract_items" ADD CONSTRAINT "project_contract_items_variation_id_project_variations_id_fk" FOREIGN KEY ("variation_id") REFERENCES "project_variations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_item_contracts" ADD CONSTRAINT "project_item_contracts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_item_contracts" ADD CONSTRAINT "project_item_contracts_contract_id_project_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "project_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_item_contracts" ADD CONSTRAINT "project_item_contracts_advance_milestone_id_project_milestones_id_fk" FOREIGN KEY ("advance_milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_item_contracts" ADD CONSTRAINT "project_item_contracts_retention_milestone_id_project_milestones_id_fk" FOREIGN KEY ("retention_milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_measurements" ADD CONSTRAINT "project_measurements_item_contract_id_project_item_contracts_id_fk" FOREIGN KEY ("item_contract_id") REFERENCES "project_item_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_measurements" ADD CONSTRAINT "project_measurements_item_id_project_contract_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "project_contract_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_measurements" ADD CONSTRAINT "project_measurements_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_measurements" ADD CONSTRAINT "project_measurements_corrects_id_project_measurements_id_fk" FOREIGN KEY ("corrects_id") REFERENCES "project_measurements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_ra_bill_lines" ADD CONSTRAINT "project_ra_bill_lines_bill_id_project_ra_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "project_ra_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_ra_bill_lines" ADD CONSTRAINT "project_ra_bill_lines_item_id_project_contract_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "project_contract_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_ra_bills" ADD CONSTRAINT "project_ra_bills_item_contract_id_project_item_contracts_id_fk" FOREIGN KEY ("item_contract_id") REFERENCES "project_item_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_ra_bills" ADD CONSTRAINT "project_ra_bills_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_ra_bills" ADD CONSTRAINT "project_ra_bills_milestone_id_project_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_ra_payments" ADD CONSTRAINT "project_ra_payments_item_contract_id_project_item_contracts_id_fk" FOREIGN KEY ("item_contract_id") REFERENCES "project_item_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_ra_payments" ADD CONSTRAINT "project_ra_payments_bill_id_project_ra_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "project_ra_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_variations" ADD CONSTRAINT "project_variations_item_contract_id_project_item_contracts_id_fk" FOREIGN KEY ("item_contract_id") REFERENCES "project_item_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_variations" ADD CONSTRAINT "project_variations_item_id_project_contract_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "project_contract_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_contract_items_position_uq" ON "project_contract_items" USING btree ("item_contract_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "project_item_contracts_live_uq" ON "project_item_contracts" USING btree ("project_id") WHERE "project_item_contracts"."status" in ('proposed', 'active', 'closed');--> statement-breakpoint
CREATE INDEX "project_item_contracts_vendor_idx" ON "project_item_contracts" USING btree ("vendor_org_id","status");--> statement-breakpoint
CREATE INDEX "project_measurements_item_idx" ON "project_measurements" USING btree ("item_id","created_at");--> statement-breakpoint
CREATE INDEX "project_measurements_contract_idx" ON "project_measurements" USING btree ("item_contract_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "project_measurements_key_uq" ON "project_measurements" USING btree ("item_contract_id","request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "project_ra_bills_open_uq" ON "project_ra_bills" USING btree ("item_contract_id") WHERE "project_ra_bills"."status" = 'submitted';--> statement-breakpoint
CREATE UNIQUE INDEX "project_ra_bills_number_uq" ON "project_ra_bills" USING btree ("item_contract_id","number") WHERE "project_ra_bills"."status" <> 'returned';--> statement-breakpoint
CREATE UNIQUE INDEX "project_ra_bills_key_uq" ON "project_ra_bills" USING btree ("item_contract_id","request_key");--> statement-breakpoint
CREATE INDEX "project_ra_bills_project_idx" ON "project_ra_bills" USING btree ("project_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "project_ra_payments_key_uq" ON "project_ra_payments" USING btree ("item_contract_id","request_key");--> statement-breakpoint
CREATE INDEX "project_ra_payments_contract_idx" ON "project_ra_payments" USING btree ("item_contract_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "project_variations_open_uq" ON "project_variations" USING btree ("item_contract_id") WHERE "project_variations"."status" = 'proposed';--> statement-breakpoint
CREATE UNIQUE INDEX "project_milestones_ra_bill_uq" ON "project_milestones" USING btree ("ra_bill_id") WHERE "project_milestones"."ra_bill_id" is not null;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_ra_ck" CHECK (("project_milestones"."ra_part" is null or "project_milestones"."ra_part" in ('advance', 'bill', 'retention')) and ((coalesce("project_milestones"."ra_part", '') = 'bill') = ("project_milestones"."ra_bill_id" is not null)));--> statement-breakpoint
-- running-bills.md R3, R6, R9, R11: a schedule's items, a bill's lines and recorded payments are
-- never changed; an item-rate contract keeps its terms; a measurement keeps what it measured, a
-- variation what it asked and a bill its money, and each is decided once; none is deleted. The
-- customer's reasons may only be erased (data-rights.md), and an invoice is set once.
CREATE FUNCTION project_running_bills_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_TABLE_NAME IN ('project_contract_items', 'project_ra_bill_lines', 'project_ra_payments') THEN
    RAISE EXCEPTION '% rows are kept as they were written', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  -- One table's fields at a time: a record's missing field is never evaluated.
  IF TG_TABLE_NAME = 'project_item_contracts' THEN
    IF (NEW.project_id, NEW.contract_id, NEW.vendor_org_id, NEW.customer_id, NEW.source, NEW.escrow,
        NEW.retention_bps, NEW.advance_paise, NEW.advance_recovery_bps, NEW.cess_bps, NEW.proposed_by,
        NEW.proposed_at)
       IS DISTINCT FROM
       (OLD.project_id, OLD.contract_id, OLD.vendor_org_id, OLD.customer_id, OLD.source, OLD.escrow,
        OLD.retention_bps, OLD.advance_paise, OLD.advance_recovery_bps, OLD.cess_bps, OLD.proposed_by,
        OLD.proposed_at)
       OR (OLD.advance_milestone_id IS NOT NULL AND NEW.advance_milestone_id IS DISTINCT FROM OLD.advance_milestone_id)
       OR (OLD.retention_milestone_id IS NOT NULL AND NEW.retention_milestone_id IS DISTINCT FROM OLD.retention_milestone_id) THEN
      RAISE EXCEPTION 'an item-rate contract keeps its terms' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'project_measurements' THEN
    IF (NEW.item_id, NEW.item_contract_id, NEW.project_id, NEW.kind, NEW.corrects_id, NEW.measured_on,
        NEW.location, NEW.nos_milli, NEW.length_milli, NEW.breadth_milli, NEW.depth_milli,
        NEW.quantity_milli, NEW.note, NEW.photo_ids, NEW.measured_by, NEW.request_key, NEW.created_at)
       IS DISTINCT FROM
       (OLD.item_id, OLD.item_contract_id, OLD.project_id, OLD.kind, OLD.corrects_id, OLD.measured_on,
        OLD.location, OLD.nos_milli, OLD.length_milli, OLD.breadth_milli, OLD.depth_milli,
        OLD.quantity_milli, OLD.note, OLD.photo_ids, OLD.measured_by, OLD.request_key, OLD.created_at)
       OR (OLD.status <> 'submitted' AND (
         (NEW.status, NEW.reviewed_by, NEW.reviewed_at) IS DISTINCT FROM (OLD.status, OLD.reviewed_by, OLD.reviewed_at)
         OR (NEW.dispute_reason IS DISTINCT FROM OLD.dispute_reason AND NEW.dispute_reason IS DISTINCT FROM '[erased]'))) THEN
      RAISE EXCEPTION 'a measurement is decided once and never re-measured' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'project_variations' THEN
    IF (NEW.item_contract_id, NEW.item_id, NEW.code, NEW.description, NEW.unit, NEW.rate_paise,
        NEW.gst_rate_bps, NEW.sac_code, NEW.extra_qty_milli, NEW.reason, NEW.proposed_by, NEW.created_at)
       IS DISTINCT FROM
       (OLD.item_contract_id, OLD.item_id, OLD.code, OLD.description, OLD.unit, OLD.rate_paise,
        OLD.gst_rate_bps, OLD.sac_code, OLD.extra_qty_milli, OLD.reason, OLD.proposed_by, OLD.created_at)
       OR (OLD.status <> 'proposed' AND
         (NEW.status, NEW.decided_by, NEW.decided_at) IS DISTINCT FROM (OLD.status, OLD.decided_by, OLD.decided_at)) THEN
      RAISE EXCEPTION 'a variation is decided once' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'project_ra_bills' THEN
    IF (NEW.item_contract_id, NEW.project_id, NEW.number, NEW.final, NEW.gross_paise, NEW.gst_paise,
        NEW.retention_paise, NEW.advance_recovery_paise, NEW.tds_paise, NEW.tds_section, NEW.cess_paise,
        NEW.net_paise, NEW.prepared_by, NEW.prepared_at, NEW.request_key)
       IS DISTINCT FROM
       (OLD.item_contract_id, OLD.project_id, OLD.number, OLD.final, OLD.gross_paise, OLD.gst_paise,
        OLD.retention_paise, OLD.advance_recovery_paise, OLD.tds_paise, OLD.tds_section, OLD.cess_paise,
        OLD.net_paise, OLD.prepared_by, OLD.prepared_at, OLD.request_key)
       OR (NEW.milestone_id IS NOT NULL AND NEW.status <> 'approved')
       OR (OLD.invoice_id IS NOT NULL AND NEW.invoice_id IS DISTINCT FROM OLD.invoice_id)
       OR (OLD.status <> 'submitted' AND (
         (NEW.status, NEW.decided_by, NEW.decided_at, NEW.milestone_id) IS DISTINCT FROM (OLD.status, OLD.decided_by, OLD.decided_at, OLD.milestone_id)
         OR (NEW.return_reason IS DISTINCT FROM OLD.return_reason AND NEW.return_reason IS DISTINCT FROM '[erased]'))) THEN
      RAISE EXCEPTION 'a bill keeps its money and is decided once' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER project_item_contracts_kept BEFORE UPDATE OR DELETE ON project_item_contracts
  FOR EACH ROW EXECUTE FUNCTION project_running_bills_kept();
--> statement-breakpoint
CREATE TRIGGER project_variations_kept BEFORE UPDATE OR DELETE ON project_variations
  FOR EACH ROW EXECUTE FUNCTION project_running_bills_kept();
--> statement-breakpoint
CREATE TRIGGER project_contract_items_kept BEFORE UPDATE OR DELETE ON project_contract_items
  FOR EACH ROW EXECUTE FUNCTION project_running_bills_kept();
--> statement-breakpoint
CREATE TRIGGER project_ra_bill_lines_kept BEFORE UPDATE OR DELETE ON project_ra_bill_lines
  FOR EACH ROW EXECUTE FUNCTION project_running_bills_kept();
--> statement-breakpoint
CREATE TRIGGER project_measurements_kept BEFORE UPDATE OR DELETE ON project_measurements
  FOR EACH ROW EXECUTE FUNCTION project_running_bills_kept();
--> statement-breakpoint
CREATE TRIGGER project_ra_bills_kept BEFORE UPDATE OR DELETE ON project_ra_bills
  FOR EACH ROW EXECUTE FUNCTION project_running_bills_kept();
--> statement-breakpoint
CREATE TRIGGER project_ra_payments_kept BEFORE UPDATE OR DELETE ON project_ra_payments
  FOR EACH ROW EXECUTE FUNCTION project_running_bills_kept();
