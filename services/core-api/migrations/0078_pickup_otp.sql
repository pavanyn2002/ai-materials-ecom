CREATE TABLE "logistics_vehicle_bands" (
	"id" text PRIMARY KEY NOT NULL,
	"two_wheeler_max_grams" integer NOT NULL,
	"three_wheeler_max_grams" integer NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "logistics_vehicle_bands_id_ck" CHECK ("logistics_vehicle_bands"."id" = 'default'),
	CONSTRAINT "logistics_vehicle_bands_ck" CHECK ("logistics_vehicle_bands"."two_wheeler_max_grams" >= 1 and "logistics_vehicle_bands"."three_wheeler_max_grams" > "logistics_vehicle_bands"."two_wheeler_max_grams" and "logistics_vehicle_bands"."three_wheeler_max_grams" <= 2000000)
);
--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD COLUMN "vehicle_class" text;--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD COLUMN "pickup_code_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD COLUMN "pickup_code_digest" text;--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD COLUMN "pickup_code_issue" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD COLUMN "pickup_code_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD COLUMN "pickup_code_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD COLUMN "pickup_code_locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD COLUMN "pickup_confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD COLUMN "pickup_confirmed_by" text;--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD CONSTRAINT "logistics_shipments_vehicle_ck" CHECK ("logistics_shipments"."vehicle_class" is null or "logistics_shipments"."vehicle_class" in ('two_wheeler', 'three_wheeler', 'mini_truck'));--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD CONSTRAINT "logistics_shipments_pickup_ck" CHECK (not "logistics_shipments"."pickup_code_required" or "logistics_shipments"."status" in ('quoted', 'booked', 'cancelled') or "logistics_shipments"."pickup_confirmed_at" is not null);--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD CONSTRAINT "logistics_shipments_pickup_code_ck" CHECK ((not "logistics_shipments"."pickup_code_required" or ("logistics_shipments"."pickup_code_digest" is not null and "logistics_shipments"."pickup_code_expires_at" is not null and "logistics_shipments"."pickup_code_issue" between 1 and 5)) and "logistics_shipments"."pickup_code_attempts" between 0 and 5 and ("logistics_shipments"."pickup_code_locked_at" is not null) = ("logistics_shipments"."pickup_code_attempts" = 5));