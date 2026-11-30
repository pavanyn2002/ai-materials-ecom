CREATE TABLE "growth_cert_attempts" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"user_id" text NOT NULL,
	"course_code" text NOT NULL,
	"course_version" integer NOT NULL,
	"status" text NOT NULL,
	"answers" jsonb,
	"correct" integer,
	"total" integer NOT NULL,
	"score_bps" integer,
	"pass_mark_bps" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"submitted_at" timestamp with time zone,
	CONSTRAINT "growth_cert_attempts_ck" CHECK ("growth_cert_attempts"."status" in ('started', 'passed', 'failed', 'expired') and "growth_cert_attempts"."total" >= 1
        and "growth_cert_attempts"."pass_mark_bps" between 0 and 10000 and "growth_cert_attempts"."due_at" > "growth_cert_attempts"."started_at"
        and ("growth_cert_attempts"."status" in ('passed', 'failed')) = ("growth_cert_attempts"."score_bps" is not null and "growth_cert_attempts"."submitted_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "growth_cert_badges" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"course_code" text NOT NULL,
	"title" text NOT NULL,
	"trade" text,
	"attempt_id" text NOT NULL,
	"check_id" text NOT NULL,
	"earned_by" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "growth_cert_badges_ck" CHECK ("growth_cert_badges"."status" in ('active', 'expired') and "growth_cert_badges"."expires_at" > "growth_cert_badges"."issued_at")
);
--> statement-breakpoint
CREATE TABLE "growth_cert_checks" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"course_code" text NOT NULL,
	"attempt_id" text NOT NULL,
	"job_kind" text NOT NULL,
	"job_id" text NOT NULL,
	"status" text NOT NULL,
	"result" text,
	"note" text,
	"requested_by" text NOT NULL,
	"recorded_by" text,
	"recorded_at" timestamp with time zone,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "growth_cert_checks_ck" CHECK ("growth_cert_checks"."status" in ('requested', 'recorded', 'passed', 'failed')
        and "growth_cert_checks"."job_kind" in ('project', 'quick_job')
        and ("growth_cert_checks"."result" is null or "growth_cert_checks"."result" in ('pass', 'fail'))
        and ("growth_cert_checks"."status" = 'requested' or ("growth_cert_checks"."result" is not null and "growth_cert_checks"."recorded_by" is not null))
        and ("growth_cert_checks"."status" not in ('passed', 'failed') or ("growth_cert_checks"."decided_by" is not null and "growth_cert_checks"."decided_by" <> "growth_cert_checks"."recorded_by")))
);
--> statement-breakpoint
CREATE TABLE "growth_cert_course_versions" (
	"course_code" text NOT NULL,
	"version" integer NOT NULL,
	"lessons" jsonb NOT NULL,
	"questions" jsonb NOT NULL,
	"digest" text NOT NULL,
	"published_by" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	CONSTRAINT "growth_cert_course_versions_course_code_version_pk" PRIMARY KEY("course_code","version")
);
--> statement-breakpoint
CREATE TABLE "growth_cert_courses" (
	"code" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"trade" text,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "growth_cert_courses_ck" CHECK ("growth_cert_courses"."status" in ('active', 'withdrawn') and "growth_cert_courses"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "growth_cert_attempts" ADD CONSTRAINT "growth_cert_attempts_version_fk" FOREIGN KEY ("course_code","course_version") REFERENCES "growth_cert_course_versions"("course_code","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_cert_badges" ADD CONSTRAINT "growth_cert_badges_course_code_growth_cert_courses_code_fk" FOREIGN KEY ("course_code") REFERENCES "growth_cert_courses"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_cert_badges" ADD CONSTRAINT "growth_cert_badges_attempt_id_growth_cert_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "growth_cert_attempts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_cert_badges" ADD CONSTRAINT "growth_cert_badges_check_id_growth_cert_checks_id_fk" FOREIGN KEY ("check_id") REFERENCES "growth_cert_checks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_cert_checks" ADD CONSTRAINT "growth_cert_checks_course_code_growth_cert_courses_code_fk" FOREIGN KEY ("course_code") REFERENCES "growth_cert_courses"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_cert_checks" ADD CONSTRAINT "growth_cert_checks_attempt_id_growth_cert_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "growth_cert_attempts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "growth_cert_course_versions" ADD CONSTRAINT "growth_cert_course_versions_course_code_growth_cert_courses_code_fk" FOREIGN KEY ("course_code") REFERENCES "growth_cert_courses"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "growth_cert_attempts_org_idx" ON "growth_cert_attempts" USING btree ("org_id","course_code","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "growth_cert_attempts_open_uq" ON "growth_cert_attempts" USING btree ("org_id","course_code") WHERE "growth_cert_attempts"."status" = 'started';--> statement-breakpoint
CREATE UNIQUE INDEX "growth_cert_badges_check_uq" ON "growth_cert_badges" USING btree ("check_id");--> statement-breakpoint
CREATE UNIQUE INDEX "growth_cert_badges_active_uq" ON "growth_cert_badges" USING btree ("org_id","course_code") WHERE "growth_cert_badges"."status" = 'active';--> statement-breakpoint
CREATE INDEX "growth_cert_badges_expiry_idx" ON "growth_cert_badges" USING btree ("expires_at") WHERE "growth_cert_badges"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "growth_cert_checks_open_uq" ON "growth_cert_checks" USING btree ("org_id","course_code") WHERE "growth_cert_checks"."status" in ('requested', 'recorded');--> statement-breakpoint
CREATE INDEX "growth_cert_checks_queue_idx" ON "growth_cert_checks" USING btree ("status","created_at");