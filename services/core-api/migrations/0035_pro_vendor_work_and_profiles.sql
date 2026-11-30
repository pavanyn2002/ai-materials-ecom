-- Pro's jobs (docs/design/pro-app.md §2): when a vendor was first invited (the lead trial counts
-- invitations, V6) and when it accepted. Rows invited or declined so far were invited at their
-- last change; a removed row may never have been invited, so it is left null.
ALTER TABLE "project_shortlist" ADD COLUMN "invited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_shortlist" ADD COLUMN "accepted_at" timestamp with time zone;--> statement-breakpoint
UPDATE "project_shortlist" SET "invited_at" = "updated_at" WHERE "status" IN ('invited', 'declined');--> statement-breakpoint
CREATE INDEX "project_shortlist_invited_idx" ON "project_shortlist" USING btree ("vendor_org_id","invited_at");
--> statement-breakpoint
-- Pro: a vendor's public profile and portfolio photos (docs/design/pro-app.md §2, V7).
CREATE TABLE "network_portfolio_items" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"media_id" text NOT NULL,
	"caption" text NOT NULL,
	"trade" text,
	"position" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "network_portfolio_caption_ck" CHECK (char_length("network_portfolio_items"."caption") <= 140)
);
--> statement-breakpoint
CREATE TABLE "network_profiles" (
	"org_id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"display_name" text NOT NULL,
	"about" text NOT NULL,
	"since_year" integer,
	"published" boolean DEFAULT false NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "network_profiles_ck" CHECK (char_length("network_profiles"."about") <= 1000 and "network_profiles"."slug" ~ '^[a-z0-9](-?[a-z0-9]){2,40}$')
);
--> statement-breakpoint
ALTER TABLE "network_portfolio_items" ADD CONSTRAINT "network_portfolio_items_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "network_profiles" ADD CONSTRAINT "network_profiles_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "network_portfolio_media_uq" ON "network_portfolio_items" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "network_portfolio_org_idx" ON "network_portfolio_items" USING btree ("org_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "network_profiles_slug_uq" ON "network_profiles" USING btree ("slug");
