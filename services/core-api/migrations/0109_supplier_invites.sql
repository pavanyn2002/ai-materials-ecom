CREATE TABLE "growth_supplier_attributions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"invite_id" text NOT NULL,
	"trade_org_id" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "growth_supplier_invites" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"kind" text NOT NULL,
	"code" text NOT NULL,
	"phone_hash" text,
	"phone_last4" text,
	"label" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "growth_supplier_invites_ck" CHECK ("growth_supplier_invites"."kind" in ('link', 'phone')
        and ("growth_supplier_invites"."kind" = 'phone') = ("growth_supplier_invites"."phone_hash" is not null and "growth_supplier_invites"."phone_last4" is not null)
        and ("growth_supplier_invites"."label" is null or char_length("growth_supplier_invites"."label") between 1 and 60))
);
--> statement-breakpoint
ALTER TABLE "growth_supplier_attributions" ADD CONSTRAINT "growth_supplier_attributions_invite_id_growth_supplier_invites_id_fk" FOREIGN KEY ("invite_id") REFERENCES "growth_supplier_invites"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "growth_supplier_attributions_user_uq" ON "growth_supplier_attributions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "growth_supplier_attributions_seller_idx" ON "growth_supplier_attributions" USING btree ("seller_org_id","created_at");--> statement-breakpoint
CREATE INDEX "growth_supplier_attributions_trade_idx" ON "growth_supplier_attributions" USING btree ("trade_org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "growth_supplier_invites_code_uq" ON "growth_supplier_invites" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "growth_supplier_invites_link_uq" ON "growth_supplier_invites" USING btree ("seller_org_id") WHERE "growth_supplier_invites"."kind" = 'link';--> statement-breakpoint
CREATE UNIQUE INDEX "growth_supplier_invites_phone_uq" ON "growth_supplier_invites" USING btree ("seller_org_id","phone_hash");