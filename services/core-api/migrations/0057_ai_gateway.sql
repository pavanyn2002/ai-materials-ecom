CREATE TABLE "ai_calls" (
	"id" text PRIMARY KEY NOT NULL,
	"purpose" text NOT NULL,
	"prompt_version" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"org_key" text NOT NULL,
	"actor_ref" text NOT NULL,
	"outcome" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"latency_ms" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ai_calls_ck" CHECK ("ai_calls"."outcome" in ('ok', 'invalid_output', 'refused', 'failed', 'quota', 'disabled')
        and "ai_calls"."input_tokens" >= 0 and "ai_calls"."output_tokens" >= 0 and "ai_calls"."latency_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ai_purpose_settings" (
	"purpose" text PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"daily_quota" integer NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "ai_purpose_settings_ck" CHECK ("ai_purpose_settings"."daily_quota" between 0 and 100000 and "ai_purpose_settings"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "ai_quota_usage" (
	"purpose" text NOT NULL,
	"org_key" text NOT NULL,
	"day" date NOT NULL,
	"used" integer NOT NULL,
	CONSTRAINT "ai_quota_usage_purpose_org_key_day_pk" PRIMARY KEY("purpose","org_key","day"),
	CONSTRAINT "ai_quota_usage_ck" CHECK ("ai_quota_usage"."used" >= 1)
);
--> statement-breakpoint
CREATE INDEX "ai_calls_purpose_idx" ON "ai_calls" USING btree ("purpose","created_at");--> statement-breakpoint
CREATE INDEX "ai_calls_created_idx" ON "ai_calls" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ai_quota_usage_day_idx" ON "ai_quota_usage" USING btree ("day");