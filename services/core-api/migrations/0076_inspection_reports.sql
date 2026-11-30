CREATE TABLE "project_inspection_reports" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"inspection_id" text NOT NULL,
	"status" text NOT NULL,
	"content" jsonb NOT NULL,
	"ai_call_id" text,
	"ai_model" text,
	"ai_prompt_version" text,
	"pdf_media_id" text,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	CONSTRAINT "project_inspection_reports_ck" CHECK ("project_inspection_reports"."status" in ('draft', 'approved') and "project_inspection_reports"."version" >= 1
        and jsonb_typeof("project_inspection_reports"."content") = 'object'
        and ("project_inspection_reports"."status" = 'approved') = ("project_inspection_reports"."approved_at" is not null and "project_inspection_reports"."approved_by" is not null)
        and ("project_inspection_reports"."ai_call_id" is null) = ("project_inspection_reports"."ai_model" is null)
        and ("project_inspection_reports"."ai_call_id" is null) = ("project_inspection_reports"."ai_prompt_version" is null)
        and ("project_inspection_reports"."pdf_media_id" is null or "project_inspection_reports"."status" = 'approved'))
);
--> statement-breakpoint
ALTER TABLE "project_inspections" ADD COLUMN "survey" jsonb;--> statement-breakpoint
ALTER TABLE "project_inspection_reports" ADD CONSTRAINT "project_inspection_reports_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_inspection_reports" ADD CONSTRAINT "project_inspection_reports_inspection_id_project_inspections_id_fk" FOREIGN KEY ("inspection_id") REFERENCES "project_inspections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_inspection_reports_inspection_uq" ON "project_inspection_reports" USING btree ("inspection_id");--> statement-breakpoint
CREATE INDEX "project_inspection_reports_project_idx" ON "project_inspection_reports" USING btree ("project_id","approved_at");--> statement-breakpoint
CREATE UNIQUE INDEX "project_inspection_reports_ai_call_uq" ON "project_inspection_reports" USING btree ("ai_call_id") WHERE "project_inspection_reports"."ai_call_id" is not null;--> statement-breakpoint
-- A room survey is an object with 1-20 rooms (inspection-reports.md §2); the server checks the rest.
ALTER TABLE "project_inspections" ADD CONSTRAINT "project_inspections_survey_ck" CHECK ("survey" is null or (jsonb_typeof("survey") = 'object' and case when jsonb_typeof("survey"->'rooms') = 'array' then jsonb_array_length("survey"->'rooms') between 1 and 20 and "survey"->>'unit' in ('ft', 'm') else false end));--> statement-breakpoint
-- R1: an approved inspection report is frozen; only its PDF's id may be set, and replaced by
-- another (a PDF that failed to render is requested again, §7; Projects checks it failed, as the
-- media table is another module's). It is never cleared, and nothing else changes with it.
CREATE FUNCTION project_inspection_report_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'approved' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.pdf_media_id IS NOT NULL
    AND NEW.pdf_media_id IS DISTINCT FROM OLD.pdf_media_id
    AND to_jsonb(NEW) - 'pdf_media_id' = to_jsonb(OLD) - 'pdf_media_id' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'approved inspection reports are kept as approved (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_inspection_reports_frozen BEFORE UPDATE OR DELETE ON project_inspection_reports
  FOR EACH ROW EXECUTE FUNCTION project_inspection_report_frozen();
