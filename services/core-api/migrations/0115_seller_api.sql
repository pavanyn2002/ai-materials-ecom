CREATE TABLE "sellerapi_tally_imports" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"location_id" text NOT NULL,
	"format" text NOT NULL,
	"apply_prices" boolean NOT NULL,
	"rows" jsonb NOT NULL,
	"results" jsonb,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"applied_by" text,
	"applied_at" timestamp with time zone,
	CONSTRAINT "sellerapi_tally_imports_ck" CHECK ("sellerapi_tally_imports"."status" in ('previewed', 'applied') and "sellerapi_tally_imports"."format" in ('xml', 'csv') and ("sellerapi_tally_imports"."status" = 'applied') = ("sellerapi_tally_imports"."applied_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "sellerapi_tally_settings" (
	"seller_org_id" text PRIMARY KEY NOT NULL,
	"company_name" text,
	"ledgers" jsonb NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sellerapi_webhook_attempts" (
	"delivery_id" text NOT NULL,
	"attempt" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"status_code" integer,
	"duration_ms" integer NOT NULL,
	"error" text,
	"response_snippet" text,
	CONSTRAINT "sellerapi_webhook_attempts_delivery_id_attempt_at_pk" PRIMARY KEY("delivery_id","attempt","at")
);
--> statement-breakpoint
CREATE TABLE "sellerapi_webhook_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"endpoint_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"event_id" text NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_status_code" integer,
	"last_error" text,
	"delivered_at" timestamp with time zone,
	"dead_at" timestamp with time zone,
	"replays" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sellerapi_webhook_deliveries_ck" CHECK ("sellerapi_webhook_deliveries"."status" in ('pending', 'delivered', 'dead') and "sellerapi_webhook_deliveries"."attempts" >= 0 and ("sellerapi_webhook_deliveries"."status" = 'delivered') = ("sellerapi_webhook_deliveries"."delivered_at" is not null) and ("sellerapi_webhook_deliveries"."status" = 'dead') = ("sellerapi_webhook_deliveries"."dead_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "sellerapi_webhook_endpoints" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"url" text NOT NULL,
	"description" text,
	"events" text[] NOT NULL,
	"secret_sealed" text NOT NULL,
	"previous_secret_sealed" text,
	"previous_secret_until" timestamp with time zone,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sellerapi_webhook_endpoints_ck" CHECK ("sellerapi_webhook_endpoints"."status" in ('active', 'disabled') and char_length("sellerapi_webhook_endpoints"."url") between 9 and 500 and cardinality("sellerapi_webhook_endpoints"."events") >= 1)
);
--> statement-breakpoint
ALTER TABLE "sellerapi_webhook_attempts" ADD CONSTRAINT "sellerapi_webhook_attempts_delivery_id_sellerapi_webhook_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "sellerapi_webhook_deliveries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sellerapi_webhook_deliveries" ADD CONSTRAINT "sellerapi_webhook_deliveries_endpoint_id_sellerapi_webhook_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "sellerapi_webhook_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sellerapi_tally_imports_seller_idx" ON "sellerapi_tally_imports" USING btree ("seller_org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sellerapi_webhook_deliveries_event_uq" ON "sellerapi_webhook_deliveries" USING btree ("endpoint_id","event_id");--> statement-breakpoint
CREATE INDEX "sellerapi_webhook_deliveries_due_idx" ON "sellerapi_webhook_deliveries" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "sellerapi_webhook_deliveries_seller_idx" ON "sellerapi_webhook_deliveries" USING btree ("seller_org_id","created_at");--> statement-breakpoint
CREATE INDEX "sellerapi_webhook_endpoints_seller_idx" ON "sellerapi_webhook_endpoints" USING btree ("seller_org_id");