CREATE TABLE "project_subcontract_backcharges" (
	"id" text PRIMARY KEY NOT NULL,
	"subcontract_id" text NOT NULL,
	"kind" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"reason" text NOT NULL,
	"photo_ids" text[] DEFAULT '{}' NOT NULL,
	"status" text NOT NULL,
	"bill_id" text,
	"raised_by" text NOT NULL,
	"raised_at" timestamp with time zone NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"request_key" text NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "project_subcontract_backcharges_ck" CHECK ("project_subcontract_backcharges"."amount_paise" > 0 and "project_subcontract_backcharges"."kind" in ('material', 'damage', 'rework', 'other') and "project_subcontract_backcharges"."status" in ('open', 'deducted', 'withdrawn') and char_length("project_subcontract_backcharges"."reason") between 10 and 1000 and cardinality("project_subcontract_backcharges"."photo_ids") <= 10 and ("project_subcontract_backcharges"."status" <> 'deducted' or "project_subcontract_backcharges"."bill_id" is not null) and ("project_subcontract_backcharges"."status" <> 'withdrawn' or "project_subcontract_backcharges"."bill_id" is null))
);
--> statement-breakpoint
CREATE TABLE "project_subcontract_bill_lines" (
	"bill_id" text NOT NULL,
	"item_id" text NOT NULL,
	"cumulative_qty_milli" bigint NOT NULL,
	"previous_qty_milli" bigint NOT NULL,
	"this_qty_milli" bigint NOT NULL,
	"rate_paise" bigint NOT NULL,
	"amount_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	CONSTRAINT "project_subcontract_bill_lines_bill_id_item_id_pk" PRIMARY KEY("bill_id","item_id"),
	CONSTRAINT "project_subcontract_bill_lines_ck" CHECK ("project_subcontract_bill_lines"."this_qty_milli" = "project_subcontract_bill_lines"."cumulative_qty_milli" - "project_subcontract_bill_lines"."previous_qty_milli" and "project_subcontract_bill_lines"."cumulative_qty_milli" >= 0 and "project_subcontract_bill_lines"."previous_qty_milli" >= 0)
);
--> statement-breakpoint
CREATE TABLE "project_subcontract_bills" (
	"id" text PRIMARY KEY NOT NULL,
	"subcontract_id" text NOT NULL,
	"project_id" text NOT NULL,
	"number" integer NOT NULL,
	"final" boolean NOT NULL,
	"status" text NOT NULL,
	"gross_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"retention_paise" bigint NOT NULL,
	"advance_recovery_paise" bigint NOT NULL,
	"backcharge_paise" bigint NOT NULL,
	"tds_paise" bigint NOT NULL,
	"tds_section" text,
	"net_paise" bigint NOT NULL,
	"pay_when_paid" boolean DEFAULT false NOT NULL,
	"main_bill_id" text,
	"main_milestone_id" text,
	"prepared_by" text NOT NULL,
	"prepared_by_org" text NOT NULL,
	"prepared_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"return_reason" text,
	"request_key" text NOT NULL,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_subcontract_bills_money_ck" CHECK ("project_subcontract_bills"."gross_paise" > 0 and "project_subcontract_bills"."gst_paise" >= 0 and "project_subcontract_bills"."retention_paise" >= 0 and "project_subcontract_bills"."advance_recovery_paise" >= 0 and "project_subcontract_bills"."backcharge_paise" >= 0 and "project_subcontract_bills"."tds_paise" >= 0 and "project_subcontract_bills"."gross_paise" - "project_subcontract_bills"."retention_paise" - "project_subcontract_bills"."advance_recovery_paise" - "project_subcontract_bills"."backcharge_paise" - "project_subcontract_bills"."tds_paise" >= 0 and "project_subcontract_bills"."net_paise" = "project_subcontract_bills"."gross_paise" + "project_subcontract_bills"."gst_paise" - "project_subcontract_bills"."retention_paise" - "project_subcontract_bills"."advance_recovery_paise" - "project_subcontract_bills"."backcharge_paise" - "project_subcontract_bills"."tds_paise"),
	CONSTRAINT "project_subcontract_bills_ck" CHECK ("project_subcontract_bills"."status" in ('submitted', 'approved', 'returned') and "project_subcontract_bills"."number" > 0 and ("project_subcontract_bills"."tds_section" is null or "project_subcontract_bills"."tds_section" in ('194C', '393')) and ("project_subcontract_bills"."tds_paise" = 0 or "project_subcontract_bills"."tds_section" is not null) and ("project_subcontract_bills"."status" <> 'returned' or "project_subcontract_bills"."return_reason" is not null) and ("project_subcontract_bills"."pay_when_paid" = (("project_subcontract_bills"."main_bill_id" is not null) or ("project_subcontract_bills"."main_milestone_id" is not null))) and ("project_subcontract_bills"."main_bill_id" is null or "project_subcontract_bills"."main_milestone_id" is null))
);
--> statement-breakpoint
CREATE TABLE "project_subcontract_days" (
	"project_id" text NOT NULL,
	"crew_id" text NOT NULL,
	"work_date" text NOT NULL,
	"measurement_id" text NOT NULL,
	CONSTRAINT "project_subcontract_days_project_id_crew_id_work_date_pk" PRIMARY KEY("project_id","crew_id","work_date")
);
--> statement-breakpoint
CREATE TABLE "project_subcontract_items" (
	"id" text PRIMARY KEY NOT NULL,
	"subcontract_id" text NOT NULL,
	"position" integer NOT NULL,
	"code" text NOT NULL,
	"description" text NOT NULL,
	"unit" text NOT NULL,
	"qty_milli" bigint,
	"rate_paise" bigint NOT NULL,
	"gst_rate_bps" integer NOT NULL,
	"sac_code" text NOT NULL,
	"main_item_id" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_subcontract_items_ck" CHECK (("project_subcontract_items"."qty_milli" is null or "project_subcontract_items"."qty_milli" > 0) and "project_subcontract_items"."rate_paise" >= 0 and "project_subcontract_items"."gst_rate_bps" in (0, 500, 1200, 1800, 2800) and char_length("project_subcontract_items"."code") <= 20 and char_length("project_subcontract_items"."description") between 1 and 500)
);
--> statement-breakpoint
CREATE TABLE "project_subcontract_measurements" (
	"id" text PRIMARY KEY NOT NULL,
	"subcontract_id" text NOT NULL,
	"item_id" text NOT NULL,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"corrects_id" text,
	"measured_on" date NOT NULL,
	"location" text NOT NULL,
	"nos_milli" bigint,
	"length_milli" bigint,
	"breadth_milli" bigint,
	"depth_milli" bigint,
	"quantity_milli" bigint NOT NULL,
	"from_date" date,
	"to_date" date,
	"crew_ids" text[] DEFAULT '{}' NOT NULL,
	"note" text,
	"photo_ids" text[] DEFAULT '{}' NOT NULL,
	"measured_by" text NOT NULL,
	"measured_by_org" text NOT NULL,
	"status" text NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"dispute_reason" text,
	"request_key" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_subcontract_measurements_ck" CHECK ("project_subcontract_measurements"."kind" in ('measure', 'correction') and "project_subcontract_measurements"."source" in ('site', 'attendance') and "project_subcontract_measurements"."status" in ('submitted', 'approved', 'disputed', 'withdrawn') and (("project_subcontract_measurements"."kind" = 'measure' and "project_subcontract_measurements"."quantity_milli" > 0 and "project_subcontract_measurements"."corrects_id" is null) or ("project_subcontract_measurements"."kind" = 'correction' and "project_subcontract_measurements"."quantity_milli" <> 0 and "project_subcontract_measurements"."corrects_id" is not null and "project_subcontract_measurements"."source" = 'site')) and (("project_subcontract_measurements"."source" = 'attendance') = ("project_subcontract_measurements"."from_date" is not null and "project_subcontract_measurements"."to_date" is not null and cardinality("project_subcontract_measurements"."crew_ids") > 0)) and char_length("project_subcontract_measurements"."location") between 1 and 200 and cardinality("project_subcontract_measurements"."photo_ids") <= 10 and ("project_subcontract_measurements"."status" <> 'disputed' or "project_subcontract_measurements"."dispute_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "project_subcontract_payments" (
	"id" text PRIMARY KEY NOT NULL,
	"subcontract_id" text NOT NULL,
	"kind" text NOT NULL,
	"bill_id" text,
	"amount_paise" bigint NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"paid_on" date NOT NULL,
	"recorded_by" text NOT NULL,
	"request_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_subcontract_payments_ck" CHECK ("project_subcontract_payments"."amount_paise" > 0 and "project_subcontract_payments"."kind" in ('advance', 'bill', 'retention') and "project_subcontract_payments"."method" in ('bank', 'upi', 'cheque', 'cash', 'other') and (("project_subcontract_payments"."kind" = 'bill') = ("project_subcontract_payments"."bill_id" is not null)) and ("project_subcontract_payments"."reference" is null or char_length("project_subcontract_payments"."reference") <= 100))
);
--> statement-breakpoint
CREATE TABLE "project_subcontracts" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"contractor_org_id" text NOT NULL,
	"party" text NOT NULL,
	"sub_org_id" text,
	"outside_name" text,
	"outside_phone" text,
	"outside_gstin" text,
	"pan_kind" text,
	"pan_last4" text,
	"gang_crew_ids" text[] DEFAULT '{}' NOT NULL,
	"title" text NOT NULL,
	"scope" text NOT NULL,
	"basis" text NOT NULL,
	"status" text NOT NULL,
	"gst_registered" boolean NOT NULL,
	"payee" text NOT NULL,
	"retention_bps" integer NOT NULL,
	"advance_paise" bigint NOT NULL,
	"advance_recovery_bps" integer NOT NULL,
	"pay_days" integer NOT NULL,
	"issued_by" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decline_reason" text,
	"closed_at" timestamp with time zone,
	"request_key" text NOT NULL,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_subcontracts_ck" CHECK ("project_subcontracts"."status" in ('issued', 'active', 'closed', 'declined', 'withdrawn') and "project_subcontracts"."basis" in ('item_rate', 'piece_rate', 'lump_sum', 'gang') and "project_subcontracts"."payee" in ('individual_huf', 'other', 'no_pan') and "project_subcontracts"."retention_bps" between 0 and 1000 and "project_subcontracts"."advance_paise" >= 0 and "project_subcontracts"."advance_recovery_bps" between 100 and 10000 and "project_subcontracts"."pay_days" between 0 and 90 and char_length("project_subcontracts"."title") between 3 and 120 and char_length("project_subcontracts"."scope") between 10 and 4000 and cardinality("project_subcontracts"."gang_crew_ids") <= 50),
	CONSTRAINT "project_subcontracts_party_ck" CHECK (("project_subcontracts"."party" = 'platform' and "project_subcontracts"."sub_org_id" is not null and "project_subcontracts"."sub_org_id" <> "project_subcontracts"."contractor_org_id" and "project_subcontracts"."outside_name" is null and "project_subcontracts"."outside_phone" is null and "project_subcontracts"."outside_gstin" is null and cardinality("project_subcontracts"."gang_crew_ids") = 0) or ("project_subcontracts"."party" = 'outside' and "project_subcontracts"."sub_org_id" is null and char_length("project_subcontracts"."outside_name") between 2 and 120 and "project_subcontracts"."outside_phone" ~ '^[6-9][0-9]{9}$' and ("project_subcontracts"."pan_last4" is null or char_length("project_subcontracts"."pan_last4") = 4))),
	CONSTRAINT "project_subcontracts_closed_ck" CHECK (("project_subcontracts"."status" = 'closed') = ("project_subcontracts"."closed_at" is not null) and ("project_subcontracts"."status" <> 'declined' or "project_subcontracts"."decline_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "project_subcontract_backcharges" ADD CONSTRAINT "project_subcontract_backcharges_subcontract_id_project_subcontracts_id_fk" FOREIGN KEY ("subcontract_id") REFERENCES "project_subcontracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_backcharges" ADD CONSTRAINT "project_subcontract_backcharges_bill_id_project_subcontract_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "project_subcontract_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_bill_lines" ADD CONSTRAINT "project_subcontract_bill_lines_bill_id_project_subcontract_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "project_subcontract_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_bill_lines" ADD CONSTRAINT "project_subcontract_bill_lines_item_id_project_subcontract_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "project_subcontract_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_bills" ADD CONSTRAINT "project_subcontract_bills_subcontract_id_project_subcontracts_id_fk" FOREIGN KEY ("subcontract_id") REFERENCES "project_subcontracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_bills" ADD CONSTRAINT "project_subcontract_bills_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_bills" ADD CONSTRAINT "project_subcontract_bills_main_bill_id_project_ra_bills_id_fk" FOREIGN KEY ("main_bill_id") REFERENCES "project_ra_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_bills" ADD CONSTRAINT "project_subcontract_bills_main_milestone_id_project_milestones_id_fk" FOREIGN KEY ("main_milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_days" ADD CONSTRAINT "project_subcontract_days_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_days" ADD CONSTRAINT "project_subcontract_days_measurement_id_project_subcontract_measurements_id_fk" FOREIGN KEY ("measurement_id") REFERENCES "project_subcontract_measurements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_items" ADD CONSTRAINT "project_subcontract_items_subcontract_id_project_subcontracts_id_fk" FOREIGN KEY ("subcontract_id") REFERENCES "project_subcontracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_items" ADD CONSTRAINT "project_subcontract_items_main_item_id_project_contract_items_id_fk" FOREIGN KEY ("main_item_id") REFERENCES "project_contract_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_measurements" ADD CONSTRAINT "project_subcontract_measurements_subcontract_id_project_subcontracts_id_fk" FOREIGN KEY ("subcontract_id") REFERENCES "project_subcontracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_measurements" ADD CONSTRAINT "project_subcontract_measurements_item_id_project_subcontract_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "project_subcontract_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_measurements" ADD CONSTRAINT "project_subcontract_measurements_corrects_id_project_subcontract_measurements_id_fk" FOREIGN KEY ("corrects_id") REFERENCES "project_subcontract_measurements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_payments" ADD CONSTRAINT "project_subcontract_payments_subcontract_id_project_subcontracts_id_fk" FOREIGN KEY ("subcontract_id") REFERENCES "project_subcontracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontract_payments" ADD CONSTRAINT "project_subcontract_payments_bill_id_project_subcontract_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "project_subcontract_bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_subcontracts" ADD CONSTRAINT "project_subcontracts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_subcontract_backcharges_key_uq" ON "project_subcontract_backcharges" USING btree ("subcontract_id","request_key");--> statement-breakpoint
CREATE INDEX "project_subcontract_backcharges_idx" ON "project_subcontract_backcharges" USING btree ("subcontract_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "project_subcontract_bills_open_uq" ON "project_subcontract_bills" USING btree ("subcontract_id") WHERE "project_subcontract_bills"."status" = 'submitted';--> statement-breakpoint
CREATE UNIQUE INDEX "project_subcontract_bills_number_uq" ON "project_subcontract_bills" USING btree ("subcontract_id","number") WHERE "project_subcontract_bills"."status" <> 'returned';--> statement-breakpoint
CREATE UNIQUE INDEX "project_subcontract_bills_key_uq" ON "project_subcontract_bills" USING btree ("subcontract_id","request_key");--> statement-breakpoint
CREATE INDEX "project_subcontract_bills_project_idx" ON "project_subcontract_bills" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "project_subcontract_days_measurement_idx" ON "project_subcontract_days" USING btree ("measurement_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_subcontract_items_position_uq" ON "project_subcontract_items" USING btree ("subcontract_id","position");--> statement-breakpoint
CREATE INDEX "project_subcontract_measurements_idx" ON "project_subcontract_measurements" USING btree ("subcontract_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "project_subcontract_measurements_key_uq" ON "project_subcontract_measurements" USING btree ("subcontract_id","request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "project_subcontract_payments_key_uq" ON "project_subcontract_payments" USING btree ("subcontract_id","request_key");--> statement-breakpoint
CREATE INDEX "project_subcontract_payments_idx" ON "project_subcontract_payments" USING btree ("subcontract_id","created_at");--> statement-breakpoint
CREATE INDEX "project_subcontracts_project_idx" ON "project_subcontracts" USING btree ("project_id","issued_at");--> statement-breakpoint
CREATE INDEX "project_subcontracts_sub_idx" ON "project_subcontracts" USING btree ("sub_org_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "project_subcontracts_key_uq" ON "project_subcontracts" USING btree ("contractor_org_id","request_key");--> statement-breakpoint
-- subcontracts.md S3, S5, S8, S9, S12: a work order keeps its party and terms; its items, bill lines
-- and recorded payments are never changed; a measurement keeps what it measured and a bill its
-- money, and each is decided once; a back-charge keeps its amount and reason and, once deducted or
-- withdrawn, its state. Nothing is deleted except a man-day claim given back (S10).
CREATE FUNCTION project_subcontracts_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_TABLE_NAME IN ('project_subcontract_items', 'project_subcontract_bill_lines', 'project_subcontract_payments', 'project_subcontract_days') THEN
    RAISE EXCEPTION '% rows are kept as they were written', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'project_subcontracts' THEN
    IF (NEW.project_id, NEW.contractor_org_id, NEW.party, NEW.sub_org_id, NEW.outside_name, NEW.outside_phone,
        NEW.outside_gstin, NEW.pan_kind, NEW.pan_last4, NEW.gang_crew_ids, NEW.title, NEW.scope, NEW.basis,
        NEW.gst_registered, NEW.payee, NEW.retention_bps, NEW.advance_paise, NEW.advance_recovery_bps,
        NEW.pay_days, NEW.issued_by, NEW.issued_at, NEW.request_key)
       IS DISTINCT FROM
       (OLD.project_id, OLD.contractor_org_id, OLD.party, OLD.sub_org_id, OLD.outside_name, OLD.outside_phone,
        OLD.outside_gstin, OLD.pan_kind, OLD.pan_last4, OLD.gang_crew_ids, OLD.title, OLD.scope, OLD.basis,
        OLD.gst_registered, OLD.payee, OLD.retention_bps, OLD.advance_paise, OLD.advance_recovery_bps,
        OLD.pay_days, OLD.issued_by, OLD.issued_at, OLD.request_key)
       OR (OLD.status IN ('closed', 'declined', 'withdrawn') AND NEW.status IS DISTINCT FROM OLD.status) THEN
      RAISE EXCEPTION 'a work order keeps its party and terms' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'project_subcontract_measurements' THEN
    IF (NEW.subcontract_id, NEW.item_id, NEW.kind, NEW.source, NEW.corrects_id, NEW.measured_on, NEW.location,
        NEW.nos_milli, NEW.length_milli, NEW.breadth_milli, NEW.depth_milli, NEW.quantity_milli, NEW.from_date,
        NEW.to_date, NEW.crew_ids, NEW.note, NEW.photo_ids, NEW.measured_by, NEW.measured_by_org,
        NEW.request_key, NEW.created_at)
       IS DISTINCT FROM
       (OLD.subcontract_id, OLD.item_id, OLD.kind, OLD.source, OLD.corrects_id, OLD.measured_on, OLD.location,
        OLD.nos_milli, OLD.length_milli, OLD.breadth_milli, OLD.depth_milli, OLD.quantity_milli, OLD.from_date,
        OLD.to_date, OLD.crew_ids, OLD.note, OLD.photo_ids, OLD.measured_by, OLD.measured_by_org,
        OLD.request_key, OLD.created_at)
       OR (OLD.status <> 'submitted' AND
         (NEW.status, NEW.reviewed_by, NEW.reviewed_at, NEW.dispute_reason) IS DISTINCT FROM
         (OLD.status, OLD.reviewed_by, OLD.reviewed_at, OLD.dispute_reason)) THEN
      RAISE EXCEPTION 'a measurement is decided once and never re-measured' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'project_subcontract_bills' THEN
    IF (NEW.subcontract_id, NEW.project_id, NEW.number, NEW.final, NEW.gross_paise, NEW.gst_paise,
        NEW.retention_paise, NEW.advance_recovery_paise, NEW.backcharge_paise, NEW.tds_paise, NEW.tds_section,
        NEW.net_paise, NEW.prepared_by, NEW.prepared_by_org, NEW.prepared_at, NEW.request_key)
       IS DISTINCT FROM
       (OLD.subcontract_id, OLD.project_id, OLD.number, OLD.final, OLD.gross_paise, OLD.gst_paise,
        OLD.retention_paise, OLD.advance_recovery_paise, OLD.backcharge_paise, OLD.tds_paise, OLD.tds_section,
        OLD.net_paise, OLD.prepared_by, OLD.prepared_by_org, OLD.prepared_at, OLD.request_key)
       OR (OLD.status <> 'submitted' AND
         (NEW.status, NEW.decided_by, NEW.decided_at, NEW.return_reason) IS DISTINCT FROM
         (OLD.status, OLD.decided_by, OLD.decided_at, OLD.return_reason)) THEN
      RAISE EXCEPTION 'a bill keeps its money and is decided once' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'project_subcontract_backcharges' THEN
    IF (NEW.subcontract_id, NEW.kind, NEW.amount_paise, NEW.reason, NEW.photo_ids, NEW.raised_by, NEW.raised_at,
        NEW.request_key)
       IS DISTINCT FROM
       (OLD.subcontract_id, OLD.kind, OLD.amount_paise, OLD.reason, OLD.photo_ids, OLD.raised_by, OLD.raised_at,
        OLD.request_key)
       OR (OLD.status <> 'open' AND (NEW.status, NEW.bill_id) IS DISTINCT FROM (OLD.status, OLD.bill_id)) THEN
      RAISE EXCEPTION 'a back-charge keeps its amount and is deducted once' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER project_subcontracts_kept BEFORE UPDATE OR DELETE ON project_subcontracts
  FOR EACH ROW EXECUTE FUNCTION project_subcontracts_kept();
--> statement-breakpoint
CREATE TRIGGER project_subcontract_items_kept BEFORE UPDATE OR DELETE ON project_subcontract_items
  FOR EACH ROW EXECUTE FUNCTION project_subcontracts_kept();
--> statement-breakpoint
CREATE TRIGGER project_subcontract_measurements_kept BEFORE UPDATE OR DELETE ON project_subcontract_measurements
  FOR EACH ROW EXECUTE FUNCTION project_subcontracts_kept();
--> statement-breakpoint
CREATE TRIGGER project_subcontract_bills_kept BEFORE UPDATE OR DELETE ON project_subcontract_bills
  FOR EACH ROW EXECUTE FUNCTION project_subcontracts_kept();
--> statement-breakpoint
CREATE TRIGGER project_subcontract_bill_lines_kept BEFORE UPDATE OR DELETE ON project_subcontract_bill_lines
  FOR EACH ROW EXECUTE FUNCTION project_subcontracts_kept();
--> statement-breakpoint
CREATE TRIGGER project_subcontract_backcharges_kept BEFORE UPDATE OR DELETE ON project_subcontract_backcharges
  FOR EACH ROW EXECUTE FUNCTION project_subcontracts_kept();
--> statement-breakpoint
CREATE TRIGGER project_subcontract_payments_kept BEFORE UPDATE OR DELETE ON project_subcontract_payments
  FOR EACH ROW EXECUTE FUNCTION project_subcontracts_kept();
--> statement-breakpoint
-- S10: a claim is given back only by deleting it; it is never moved to another measurement.
CREATE TRIGGER project_subcontract_days_kept BEFORE UPDATE ON project_subcontract_days
  FOR EACH ROW EXECUTE FUNCTION project_subcontracts_kept();
