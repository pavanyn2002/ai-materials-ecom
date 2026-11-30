CREATE TABLE "staff_cities" (
	"user_id" text NOT NULL,
	"city" text NOT NULL,
	"granted_by" text NOT NULL,
	"granted_at" timestamp with time zone NOT NULL,
	CONSTRAINT "staff_cities_pk" PRIMARY KEY("user_id","city"),
	CONSTRAINT "staff_cities_city_ck" CHECK ("staff_cities"."city" ~ '^[a-z]+(-[a-z]+)*$' and char_length("staff_cities"."city") between 2 and 40)
);
--> statement-breakpoint
CREATE TABLE "staff_city_widenings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "staff_cities" ADD CONSTRAINT "staff_cities_user_id_staff_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "staff"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_city_widenings" ADD CONSTRAINT "staff_city_widenings_user_id_staff_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "staff"("user_id") ON DELETE no action ON UPDATE no action;