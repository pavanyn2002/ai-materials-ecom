CREATE TABLE "scheduling_bookings" (
	"id" text PRIMARY KEY NOT NULL,
	"resource_id" text NOT NULL,
	"type" text NOT NULL,
	"status" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"blocked_from" timestamp with time zone NOT NULL,
	"blocked_until" timestamp with time zone NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_ref" text NOT NULL,
	"context_ref" text,
	"location_ref" text,
	"join_url" text,
	"rescheduled_from" text,
	"cancel_reason" text,
	"changed_by" text,
	"reminded_24h_at" timestamp with time zone,
	"reminded_1h_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scheduling_hours" (
	"resource_id" text NOT NULL,
	"weekday" integer NOT NULL,
	"start_minute" integer NOT NULL,
	"end_minute" integer NOT NULL,
	CONSTRAINT "scheduling_hours_resource_id_weekday_start_minute_pk" PRIMARY KEY("resource_id","weekday","start_minute")
);
--> statement-breakpoint
CREATE TABLE "scheduling_resources" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"ref" text NOT NULL,
	"name" text NOT NULL,
	"skills" text[] NOT NULL,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scheduling_time_off" (
	"id" text PRIMARY KEY NOT NULL,
	"resource_id" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "scheduling_bookings" ADD CONSTRAINT "scheduling_bookings_resource_id_scheduling_resources_id_fk" FOREIGN KEY ("resource_id") REFERENCES "scheduling_resources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling_hours" ADD CONSTRAINT "scheduling_hours_resource_id_scheduling_resources_id_fk" FOREIGN KEY ("resource_id") REFERENCES "scheduling_resources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling_time_off" ADD CONSTRAINT "scheduling_time_off_resource_id_scheduling_resources_id_fk" FOREIGN KEY ("resource_id") REFERENCES "scheduling_resources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "scheduling_bookings_resource_idx" ON "scheduling_bookings" USING btree ("resource_id","blocked_from");--> statement-breakpoint
CREATE INDEX "scheduling_bookings_due_idx" ON "scheduling_bookings" USING btree ("status","starts_at");--> statement-breakpoint
CREATE INDEX "scheduling_bookings_subject_idx" ON "scheduling_bookings" USING btree ("subject_ref","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "scheduling_resources_ref_uq" ON "scheduling_resources" USING btree ("kind","ref");--> statement-breakpoint
CREATE INDEX "scheduling_time_off_resource_idx" ON "scheduling_time_off" USING btree ("resource_id","starts_at");