-- Building permits and approvals (docs/design/permits.md; TX-02).
--
-- permit_checklists: one per project, made from its city's permit_template and kept as made (PM3).
-- permit_items: a permit, its machine's status, due date, filer, filing and approval (§3).
-- permit_item_documents: the documents a permit needs.
-- permit_files: a file attached to a permit; a file proves one permit (PM5).
-- permit_fees: fees recorded, never paid here; voided, never changed or deleted (PM7).
-- Written in drizzle-kit's format; snapshot chained on 0196's (the lane rechains it at the batch).
CREATE TABLE "permit_checklists" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"org_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"city_slug" text NOT NULL,
	"project_type" text NOT NULL,
	"template_ref" jsonb NOT NULL,
	"source" text NOT NULL,
	"checked_on" date NOT NULL,
	"reference_date" date NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "permit_checklists_ck" CHECK ("permit_checklists"."version" >= 1 and "permit_checklists"."reference_date" between '2000-01-01' and '2100-12-31' and char_length("permit_checklists"."source") between 3 and 500)
);
--> statement-breakpoint
CREATE TABLE "permit_fees" (
	"id" text PRIMARY KEY NOT NULL,
	"item_id" text NOT NULL,
	"kind" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"paid_on" date NOT NULL,
	"paid_by" text NOT NULL,
	"receipt_ref" text,
	"receipt_media_id" text,
	"note" text,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"voided_by" text,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	CONSTRAINT "permit_fees_ck" CHECK ("permit_fees"."kind" in ('authority_fee', 'professional_fee', 'other')
        and "permit_fees"."paid_by" in ('owner', 'business', 'professional') and "permit_fees"."amount_paise" > 0
        and "permit_fees"."paid_on" between '2000-01-01' and '2100-12-31'
        and ("permit_fees"."receipt_ref" is null or char_length("permit_fees"."receipt_ref") <= 80)
        and ("permit_fees"."note" is null or char_length("permit_fees"."note") <= 500)
        and (("permit_fees"."voided_at" is null) = ("permit_fees"."void_reason" is null) and ("permit_fees"."voided_at" is null) = ("permit_fees"."voided_by" is null))
        and ("permit_fees"."void_reason" is null or char_length("permit_fees"."void_reason") between 5 and 500))
);
--> statement-breakpoint
CREATE TABLE "permit_files" (
	"id" text PRIMARY KEY NOT NULL,
	"item_id" text NOT NULL,
	"document_id" text,
	"media_id" text NOT NULL,
	"added_by_kind" text NOT NULL,
	"added_by" text NOT NULL,
	"added_at" timestamp with time zone NOT NULL,
	CONSTRAINT "permit_files_ck" CHECK ("permit_files"."added_by_kind" in ('business', 'customer'))
);
--> statement-breakpoint
CREATE TABLE "permit_item_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"item_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"required" boolean NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "permit_item_documents_ck" CHECK (char_length("permit_item_documents"."name") between 2 and 120 and "permit_item_documents"."position" >= 1)
);
--> statement-breakpoint
CREATE TABLE "permit_items" (
	"id" text PRIMARY KEY NOT NULL,
	"checklist_id" text NOT NULL,
	"project_id" text NOT NULL,
	"org_id" text NOT NULL,
	"code" text NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"stage" text NOT NULL,
	"authority" text NOT NULL,
	"filer_kinds" text[] NOT NULL,
	"after" text[] NOT NULL,
	"guidance" text,
	"fee_estimate_paise" bigint,
	"validity_days" integer,
	"status" text NOT NULL,
	"due_on" date,
	"filer_kind" text,
	"filer_org_id" text,
	"filer_name" text,
	"filer_registration" text,
	"filed_on" date,
	"application_ref" text,
	"approved_on" date,
	"permit_no" text,
	"valid_until" date,
	"status_note" text,
	"reminded_days" integer,
	"expiry_reminded_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "permit_items_ck" CHECK ("permit_items"."status" in ('not_started', 'preparing', 'filed', 'query_raised', 'approved', 'rejected', 'not_needed')
        and "permit_items"."stage" in ('sanction', 'commencement', 'construction', 'occupancy', 'utilities', 'other')
        and char_length("permit_items"."code") between 2 and 40 and char_length("permit_items"."name") between 3 and 120
        and char_length("permit_items"."authority") between 2 and 120 and cardinality("permit_items"."filer_kinds") between 1 and 3
        and cardinality("permit_items"."after") <= 10 and "permit_items"."position" >= 1 and "permit_items"."version" >= 1
        and ("permit_items"."guidance" is null or char_length("permit_items"."guidance") <= 500)
        and ("permit_items"."fee_estimate_paise" is null or "permit_items"."fee_estimate_paise" >= 0)
        and ("permit_items"."validity_days" is null or "permit_items"."validity_days" between 1 and 3650)
        and ("permit_items"."filer_kind" is null or "permit_items"."filer_kind" in ('owner', 'architect', 'liaison'))
        and (coalesce("permit_items"."filer_kind", '') in ('architect', 'liaison') or ("permit_items"."filer_org_id" is null and "permit_items"."filer_name" is null and "permit_items"."filer_registration" is null))
        and ("permit_items"."filer_org_id" is null or "permit_items"."filer_name" is null)
        and ("permit_items"."filer_org_id" is null or "permit_items"."filer_registration" is null)
        and ("permit_items"."filer_name" is null or char_length("permit_items"."filer_name") between 1 and 80)
        and ("permit_items"."filer_registration" is null or char_length("permit_items"."filer_registration") <= 60)
        and ("permit_items"."due_on" is null or "permit_items"."due_on" between '2000-01-01' and '2100-12-31')
        and ("permit_items"."filed_on" is null or "permit_items"."filed_on" between '2000-01-01' and '2100-12-31')
        and ("permit_items"."approved_on" is null or "permit_items"."filed_on" is not null and "permit_items"."approved_on" >= "permit_items"."filed_on")
        and ("permit_items"."valid_until" is null or "permit_items"."approved_on" is not null and "permit_items"."valid_until" > "permit_items"."approved_on")
        and ("permit_items"."status" not in ('filed', 'query_raised', 'approved') or "permit_items"."filed_on" is not null and "permit_items"."filer_kind" is not null)
        and ("permit_items"."status" <> 'approved' or "permit_items"."approved_on" is not null)
        and ("permit_items"."application_ref" is null or char_length("permit_items"."application_ref") <= 80)
        and ("permit_items"."permit_no" is null or char_length("permit_items"."permit_no") <= 80)
        and ("permit_items"."status_note" is null or char_length("permit_items"."status_note") <= 500)
        and ("permit_items"."reminded_days" is null or "permit_items"."reminded_days" between 0 and 90))
);
--> statement-breakpoint
ALTER TABLE "permit_fees" ADD CONSTRAINT "permit_fees_item_id_permit_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "permit_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permit_files" ADD CONSTRAINT "permit_files_item_id_permit_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "permit_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permit_files" ADD CONSTRAINT "permit_files_document_id_permit_item_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "permit_item_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permit_item_documents" ADD CONSTRAINT "permit_item_documents_item_id_permit_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "permit_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permit_items" ADD CONSTRAINT "permit_items_checklist_id_permit_checklists_id_fk" FOREIGN KEY ("checklist_id") REFERENCES "permit_checklists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "permit_checklists_project_uq" ON "permit_checklists" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "permit_checklists_customer_idx" ON "permit_checklists" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "permit_fees_item_idx" ON "permit_fees" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "permit_fees_receipt_uq" ON "permit_fees" USING btree ("receipt_media_id");--> statement-breakpoint
CREATE UNIQUE INDEX "permit_files_media_uq" ON "permit_files" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "permit_files_item_idx" ON "permit_files" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "permit_item_documents_code_uq" ON "permit_item_documents" USING btree ("item_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "permit_items_code_uq" ON "permit_items" USING btree ("checklist_id","code");--> statement-breakpoint
CREATE INDEX "permit_items_project_idx" ON "permit_items" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "permit_items_due_idx" ON "permit_items" USING btree ("due_on") WHERE "permit_items"."status" not in ('approved', 'not_needed') and "permit_items"."due_on" is not null;--> statement-breakpoint
CREATE INDEX "permit_items_expiry_idx" ON "permit_items" USING btree ("valid_until") WHERE "permit_items"."status" = 'approved' and "permit_items"."expiry_reminded_at" is null;
--> statement-breakpoint
-- PM7: a fee record is voided once, with its reason, and otherwise never changed or deleted.
CREATE FUNCTION permit_fee_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.voided_at IS NULL
    AND (to_jsonb(NEW) - 'voided_by' - 'voided_at' - 'void_reason') = (to_jsonb(OLD) - 'voided_by' - 'voided_at' - 'void_reason') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a permit fee is only voided, never changed (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER permit_fees_kept BEFORE UPDATE OR DELETE ON permit_fees
  FOR EACH ROW EXECUTE FUNCTION permit_fee_kept();
--> statement-breakpoint
-- §3: an approved permit is final; only its lapse reminder is stamped. No permit is deleted.
CREATE FUNCTION permit_item_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.status <> 'approved'
    OR (to_jsonb(NEW) - 'expiry_reminded_at') = (to_jsonb(OLD) - 'expiry_reminded_at')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'an approved permit is final and no permit is deleted (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER permit_items_kept BEFORE UPDATE OR DELETE ON permit_items
  FOR EACH ROW EXECUTE FUNCTION permit_item_kept();
