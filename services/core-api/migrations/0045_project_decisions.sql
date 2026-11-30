CREATE TABLE "project_decisions" (
	"subject_id" text NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"project_id" text,
	"note" text NOT NULL,
	"stamp" text NOT NULL,
	"status" text NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decline_note" text,
	CONSTRAINT "project_decisions_subject_id_seq_pk" PRIMARY KEY("subject_id","seq")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "project_decisions_pending_uq" ON "project_decisions" USING btree ("subject_id") WHERE "project_decisions"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "project_decisions_status_idx" ON "project_decisions" USING btree ("status","kind");--> statement-breakpoint
CREATE INDEX "project_decisions_project_idx" ON "project_decisions" USING btree ("project_id");