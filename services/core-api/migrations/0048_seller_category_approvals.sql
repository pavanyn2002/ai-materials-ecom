CREATE TABLE "network_seller_categories" (
	"org_id" text NOT NULL,
	"category_id" text NOT NULL,
	"status" text NOT NULL,
	"note" text,
	"decision_note" text,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "network_seller_categories_pk" PRIMARY KEY("org_id","category_id"),
	CONSTRAINT "network_seller_categories_ck" CHECK ("network_seller_categories"."status" in ('requested', 'approved', 'rejected', 'withdrawn', 'revoked') and ("network_seller_categories"."note" is null or char_length("network_seller_categories"."note") <= 500) and ("network_seller_categories"."decision_note" is null or char_length("network_seller_categories"."decision_note") <= 1000))
);
--> statement-breakpoint
ALTER TABLE "network_seller_categories" ADD CONSTRAINT "network_seller_categories_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "network_seller_categories_queue_idx" ON "network_seller_categories" USING btree ("status","requested_at");