CREATE TABLE "customer_ratings" (
	"id" text PRIMARY KEY NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"vendor_org_id" text NOT NULL,
	"rated_by" text NOT NULL,
	"rating" smallint NOT NULL,
	"tags" text[] NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "customer_ratings_ck" CHECK ("customer_ratings"."rating" between 1 and 5
        and "customer_ratings"."subject_kind" in ('project', 'quick_job')
        and cardinality("customer_ratings"."tags") <= 8
        and ("customer_ratings"."comment" is null or char_length("customer_ratings"."comment") between 1 and 500))
);
--> statement-breakpoint
CREATE TABLE "platform_ratings" (
	"id" text PRIMARY KEY NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"side" text NOT NULL,
	"rated_by" text NOT NULL,
	"org_id" text,
	"rating" smallint NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "platform_ratings_ck" CHECK ("platform_ratings"."rating" between 1 and 5
        and "platform_ratings"."subject_kind" in ('project', 'quick_job')
        and "platform_ratings"."side" in ('customer', 'vendor')
        and ("platform_ratings"."side" = 'vendor') = ("platform_ratings"."org_id" is not null)
        and ("platform_ratings"."comment" is null or char_length("platform_ratings"."comment") between 1 and 500))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "customer_ratings_subject_uq" ON "customer_ratings" USING btree ("subject_kind","subject_id");--> statement-breakpoint
CREATE INDEX "customer_ratings_customer_idx" ON "customer_ratings" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "customer_ratings_created_idx" ON "customer_ratings" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_ratings_subject_uq" ON "platform_ratings" USING btree ("subject_kind","subject_id","side");--> statement-breakpoint
CREATE INDEX "platform_ratings_side_idx" ON "platform_ratings" USING btree ("side","created_at");