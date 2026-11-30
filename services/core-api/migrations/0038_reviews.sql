CREATE TABLE "customer_reviews" (
	"id" text PRIMARY KEY NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"reviewer_id" text NOT NULL,
	"org_id" text NOT NULL,
	"rating" smallint NOT NULL,
	"body" text,
	"display_name" text NOT NULL,
	"photo_ids" text[] NOT NULL,
	"status" text NOT NULL,
	"reject_reason" text,
	"reject_note" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "customer_reviews_ck" CHECK ("customer_reviews"."rating" between 1 and 5
        and "customer_reviews"."subject_kind" in ('quick_job', 'project', 'materials_order')
        and "customer_reviews"."status" in ('pending', 'published', 'rejected')
        and ("customer_reviews"."status" = 'rejected') = ("customer_reviews"."reject_reason" is not null)
        and ("customer_reviews"."status" = 'published') = ("customer_reviews"."published_at" is not null)
        and cardinality("customer_reviews"."photo_ids") <= 6)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "customer_reviews_subject_uq" ON "customer_reviews" USING btree ("subject_kind","subject_id");--> statement-breakpoint
CREATE INDEX "customer_reviews_queue_idx" ON "customer_reviews" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "customer_reviews_org_idx" ON "customer_reviews" USING btree ("org_id","status","published_at");