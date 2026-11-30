CREATE TABLE "payment_links" (
	"id" text PRIMARY KEY NOT NULL,
	"payee_ref" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"purpose_ref" text NOT NULL,
	"description" text NOT NULL,
	"status" text NOT NULL,
	"provider" text NOT NULL,
	"provider_link_ref" text NOT NULL,
	"short_url" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"hold_id" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "payment_links_provider_link_ref_unique" UNIQUE("provider_link_ref"),
	CONSTRAINT "payment_links_hold_id_unique" UNIQUE("hold_id"),
	CONSTRAINT "payment_links_amount_ck" CHECK (amount_paise > 0)
);
--> statement-breakpoint
CREATE INDEX "payment_links_payee_idx" ON "payment_links" USING btree ("payee_ref","created_at");