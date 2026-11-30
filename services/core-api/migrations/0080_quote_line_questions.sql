CREATE TABLE "project_quote_questions" (
	"id" text PRIMARY KEY NOT NULL,
	"quote_id" text NOT NULL,
	"project_id" text NOT NULL,
	"vendor_org_id" text NOT NULL,
	"line_ref" text NOT NULL,
	"author_kind" text NOT NULL,
	"author_ref" text NOT NULL,
	"body" text NOT NULL,
	"client_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_quote_questions_ck" CHECK ("project_quote_questions"."author_kind" in ('customer', 'vendor')
        and "project_quote_questions"."line_ref" ~ '^[0-9]{1,2}[.][0-9]{1,3}$'
        and char_length("project_quote_questions"."body") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "project_quote_questions" ADD CONSTRAINT "project_quote_questions_quote_id_project_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "project_quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_quote_questions" ADD CONSTRAINT "project_quote_questions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_quote_questions_client_uq" ON "project_quote_questions" USING btree ("quote_id","client_id");--> statement-breakpoint
CREATE INDEX "project_quote_questions_thread_idx" ON "project_quote_questions" USING btree ("quote_id","line_ref","created_at");--> statement-breakpoint
CREATE INDEX "project_quote_questions_project_idx" ON "project_quote_questions" USING btree ("project_id","created_at");--> statement-breakpoint
-- L4 (quote-comparison.md §2): questions and answers are kept with the quote as written. Nothing
-- edits or deletes one; the inbox's retention purge does not reach this table. The one exception
-- is erasing personal data (data rights): with the session setting app.erasure = 'on', an UPDATE
-- may set body to the marker '[erased]' and/or author_ref to '[erased]', and change nothing else.
CREATE FUNCTION project_quote_question_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND current_setting('app.erasure', true) = 'on'
     AND (NEW.body = OLD.body OR NEW.body = '[erased]')
     AND (NEW.author_ref = OLD.author_ref OR NEW.author_ref = '[erased]')
     AND (NEW.id, NEW.quote_id, NEW.project_id, NEW.vendor_org_id, NEW.line_ref, NEW.author_kind,
          NEW.client_id, NEW.created_at)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.quote_id, OLD.project_id, OLD.vendor_org_id, OLD.line_ref, OLD.author_kind,
          OLD.client_id, OLD.created_at)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'questions on a quote are kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_quote_questions_kept BEFORE UPDATE OR DELETE ON project_quote_questions
  FOR EACH ROW EXECUTE FUNCTION project_quote_question_kept();
