CREATE TABLE "labour_profiles" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"kind" text NOT NULL,
	"crew_id" text,
	"level" text,
	"trades" text[] NOT NULL,
	"skills" text[] NOT NULL,
	"cities" text[] NOT NULL,
	"rates" jsonb NOT NULL,
	"capacity" integer,
	"away" jsonb NOT NULL,
	"doc_type" text,
	"doc_last4" text,
	"identity_checked_by" text,
	"identity_checked_at" timestamp with time zone,
	"published" boolean NOT NULL,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "labour_profiles_ck" CHECK ("labour_profiles"."kind" in ('worker', 'contractor') and "labour_profiles"."status" in ('active', 'archived') and ("labour_profiles"."kind" = 'worker') = ("labour_profiles"."crew_id" is not null) and ("labour_profiles"."kind" = 'worker') = ("labour_profiles"."level" is not null) and ("labour_profiles"."level" is null or "labour_profiles"."level" in ('unskilled', 'semi_skilled', 'skilled', 'highly_skilled')) and ("labour_profiles"."kind" = 'contractor' or ("labour_profiles"."capacity" is null and not "labour_profiles"."published")) and ("labour_profiles"."capacity" is null or "labour_profiles"."capacity" between 1 and 10000) and cardinality("labour_profiles"."trades") between 1 and 20 and cardinality("labour_profiles"."skills") <= 100 and cardinality("labour_profiles"."cities") <= 100 and jsonb_typeof("labour_profiles"."rates") = 'object' and jsonb_typeof("labour_profiles"."away") = 'array' and jsonb_array_length("labour_profiles"."away") <= 24 and "labour_profiles"."version" >= 1),
	CONSTRAINT "labour_profiles_identity_ck" CHECK (("labour_profiles"."doc_type" is null) = ("labour_profiles"."doc_last4" is null) and ("labour_profiles"."doc_type" is null) = ("labour_profiles"."identity_checked_at" is null) and ("labour_profiles"."identity_checked_at" is null) = ("labour_profiles"."identity_checked_by" is null) and ("labour_profiles"."doc_type" is null or "labour_profiles"."doc_type" in ('aadhaar', 'pan', 'voter_id', 'driving_licence', 'passport')) and ("labour_profiles"."doc_last4" is null or "labour_profiles"."doc_last4" ~ '^[A-Z0-9]{4}$') and ("labour_profiles"."status" = 'active' or "labour_profiles"."doc_type" is null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "labour_profiles_crew_uq" ON "labour_profiles" USING btree ("org_id","crew_id") WHERE "labour_profiles"."crew_id" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "labour_profiles_contractor_uq" ON "labour_profiles" USING btree ("org_id") WHERE "labour_profiles"."kind" = 'contractor';
--> statement-breakpoint
CREATE INDEX "labour_profiles_org_idx" ON "labour_profiles" USING btree ("org_id","kind","status");
--> statement-breakpoint
CREATE INDEX "labour_profiles_market_idx" ON "labour_profiles" USING btree ("published","status") WHERE "labour_profiles"."published";
--> statement-breakpoint
CREATE TABLE "labour_needs" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"trade" text NOT NULL,
	"min_level" text,
	"headcount" integer NOT NULL,
	"city" text NOT NULL,
	"project_id" text,
	"site_label" text NOT NULL,
	"from_date" text NOT NULL,
	"to_date" text NOT NULL,
	"offered_rate_paise" bigint,
	"note" text,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	CONSTRAINT "labour_needs_ck" CHECK ("labour_needs"."status" in ('open', 'filled', 'cancelled') and "labour_needs"."headcount" between 1 and 5000 and "labour_needs"."from_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and "labour_needs"."to_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and "labour_needs"."from_date" <= "labour_needs"."to_date" and char_length("labour_needs"."site_label") between 2 and 160 and ("labour_needs"."note" is null or char_length("labour_needs"."note") <= 500) and ("labour_needs"."min_level" is null or "labour_needs"."min_level" in ('unskilled', 'semi_skilled', 'skilled', 'highly_skilled')) and ("labour_needs"."offered_rate_paise" is null or "labour_needs"."offered_rate_paise" > 0) and ("labour_needs"."closed_at" is null) = ("labour_needs"."closed_by" is null) and ("labour_needs"."status" = 'cancelled') = ("labour_needs"."closed_at" is not null) and "labour_needs"."version" >= 1)
);
--> statement-breakpoint
CREATE INDEX "labour_needs_org_idx" ON "labour_needs" USING btree ("org_id","status","from_date");
--> statement-breakpoint
CREATE TABLE "labour_hires" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"need_id" text NOT NULL,
	"profile_id" text NOT NULL,
	"crew_id" text NOT NULL,
	"city" text NOT NULL,
	"from_date" text NOT NULL,
	"to_date" text NOT NULL,
	"ended_on" text,
	"day_rate_paise" bigint NOT NULL,
	"rate_source" text NOT NULL,
	"status" text NOT NULL,
	"warnings" text[] NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"ended_by" text,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	CONSTRAINT "labour_hires_ck" CHECK ("labour_hires"."status" in ('active', 'ended') and "labour_hires"."rate_source" in ('agreed', 'need', 'profile') and "labour_hires"."day_rate_paise" > 0 and "labour_hires"."from_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and "labour_hires"."to_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and "labour_hires"."from_date" <= "labour_hires"."to_date" and ("labour_hires"."ended_on" is null or ("labour_hires"."ended_on" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and "labour_hires"."ended_on" <= "labour_hires"."to_date")) and ("labour_hires"."status" = 'ended') = ("labour_hires"."ended_at" is not null) and ("labour_hires"."ended_at" is null) = ("labour_hires"."ended_by" is null) and ("labour_hires"."end_reason" is null or char_length("labour_hires"."end_reason") <= 500))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "labour_hires_active_uq" ON "labour_hires" USING btree ("need_id","profile_id") WHERE "labour_hires"."status" = 'active';
--> statement-breakpoint
CREATE INDEX "labour_hires_profile_idx" ON "labour_hires" USING btree ("org_id","profile_id","status");
--> statement-breakpoint
CREATE INDEX "labour_hires_crew_idx" ON "labour_hires" USING btree ("org_id","crew_id");
