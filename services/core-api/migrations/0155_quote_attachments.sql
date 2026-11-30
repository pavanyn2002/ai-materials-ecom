-- Quote attachments and customer request attachments (docs/design/projects.md §15; TP-11).
--
-- `project_quote_attachments`: the files a vendor sends with one quote version (drawings, a BOQ,
-- reference images, spec sheets, its own quote PDF), each its organisation's `quote_attachment`
-- upload, in the vendor's order, with the hash the contract's Annexure C prints. Written in the
-- transaction that writes the version and never changed after: a new version carries its own rows
-- (the same file may be attached again). At most 20 per version (positions 1 to 20, unique).
--
-- `projects.attachment_ids` and `project_revision_requests.attachment_ids`: the customer's own
-- documents (PDF `attachment` uploads) or photos sent with the request, as media ids; the database
-- ceiling is 20, the setting `projects.request.max_attachments` the limit in force.
CREATE TABLE "project_quote_attachments" (
	"quote_id" text NOT NULL,
	"media_id" text NOT NULL,
	"project_id" text NOT NULL,
	"vendor_org_id" text NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_quote_attachments_quote_id_media_id_pk" PRIMARY KEY("quote_id","media_id"),
	CONSTRAINT "project_quote_attachments_ck" CHECK ("project_quote_attachments"."kind" in ('drawing', 'boq', 'reference_image', 'spec_sheet', 'quote_pdf', 'other')
        and "project_quote_attachments"."position" between 1 and 20
        and char_length("project_quote_attachments"."title") between 1 and 120
        and "project_quote_attachments"."size_bytes" > 0
        and "project_quote_attachments"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "attachment_ids" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_revision_requests" ADD COLUMN "attachment_ids" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_quote_attachments" ADD CONSTRAINT "project_quote_attachments_quote_id_project_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "project_quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_quote_attachments" ADD CONSTRAINT "project_quote_attachments_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_quote_attachments_position_uq" ON "project_quote_attachments" USING btree ("quote_id","position");--> statement-breakpoint
CREATE INDEX "project_quote_attachments_project_idx" ON "project_quote_attachments" USING btree ("project_id","quote_id");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_attachments_ck" CHECK (cardinality("projects"."attachment_ids") <= 20);--> statement-breakpoint
ALTER TABLE "project_revision_requests" ADD CONSTRAINT "project_revision_requests_attachments_ck" CHECK (cardinality("project_revision_requests"."attachment_ids") <= 20);--> statement-breakpoint
-- A version's files are fixed with it: added only while the version is new (with Ops, or a change
-- put to the customer), as the same project's and vendor's, and never changed or removed.
CREATE FUNCTION project_quote_attachment_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (
      SELECT 1 FROM project_quotes q
       WHERE q.id = NEW.quote_id
         AND q.project_id = NEW.project_id
         AND q.vendor_org_id = NEW.vendor_org_id
         AND q.status IN ('in_review', 'proposed')
    ) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'files are added only to a new quote version of the same project and vendor' USING ERRCODE = 'P0001';
  END IF;
  RAISE EXCEPTION 'a quote version''s files are kept as sent (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_quote_attachments_kept BEFORE INSERT OR UPDATE OR DELETE ON project_quote_attachments
  FOR EACH ROW EXECUTE FUNCTION project_quote_attachment_kept();
--> statement-breakpoint
-- A revision request's attachments are part of what was asked (TP-08 R7): kept with the rest.
CREATE OR REPLACE FUNCTION project_revision_request_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.message = OLD.message
          OR (current_setting('app.erasure', true) = 'on' AND NEW.message = '[erased]'))
     AND (NEW.id, NEW.project_id, NEW.vendor_org_id, NEW.phase, NEW.source_quote_id,
          NEW.contract_id, NEW.reason_code, NEW.client_id, NEW.created_by, NEW.created_at,
          NEW.attachment_ids)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.project_id, OLD.vendor_org_id, OLD.phase, OLD.source_quote_id,
          OLD.contract_id, OLD.reason_code, OLD.client_id, OLD.created_by, OLD.created_at,
          OLD.attachment_ids)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a revision request is kept as asked (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
