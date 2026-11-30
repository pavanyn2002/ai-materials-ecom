-- A business's own suppliers, private quotations, negotiated rate agreements and call-off orders
-- (docs/design/rate-agreements.md; plan TD-27). Written by hand, as drizzle-kit would
-- write it; its snapshot follows 0180's (rechained in batch 10).
--
-- commerce_supplier_links: a business and a supplier it already buys from, joined by a one-time
-- code the business hands over itself; the supplier joins with its own organisation.
-- commerce_rate_agreements and commerce_rate_agreement_versions: the rates agreed between them,
-- each version's terms written once and confirmed by the supplier.
-- commerce_call_offs: an order against the version in force, priced at its rates, and the
-- checkout placing it. commerce_checkouts.call_off_id names it from the checkout.
-- commerce_rfqs.private_seller_org_id: a private quotation's one supplier.
-- commerce_purchase_approvals: a call-off is a subject approval is asked for (TD-05).
--
-- Settings commerce.suppliers.* and commerce.rate_agreements.* are code defaults
-- (rate-agreement-settings.ts). No data is changed.
CREATE TABLE "commerce_supplier_links" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"seller_org_id" text,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"status" text NOT NULL,
	"invited_by" text NOT NULL,
	"invited_at" timestamp with time zone NOT NULL,
	"accepted_by" text,
	"accepted_at" timestamp with time zone,
	"ended_by" text,
	"ended_at" timestamp with time zone,
	"ended_side" text,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_supplier_links_ck" CHECK ("commerce_supplier_links"."status" in ('invited', 'active', 'withdrawn', 'ended') and ("commerce_supplier_links"."status" in ('active', 'ended')) = ("commerce_supplier_links"."seller_org_id" is not null) and ("commerce_supplier_links"."seller_org_id" is null or "commerce_supplier_links"."seller_org_id" <> "commerce_supplier_links"."buyer_org_id") and "commerce_supplier_links"."code" ~ '^[ABCDEFGHJKMNPQRSTVWXYZ2-9]{12}$' and char_length("commerce_supplier_links"."label") between 1 and 80 and ("commerce_supplier_links"."accepted_by" is null) = ("commerce_supplier_links"."accepted_at" is null) and ("commerce_supplier_links"."status" in ('active', 'ended')) = ("commerce_supplier_links"."accepted_at" is not null) and ("commerce_supplier_links"."status" in ('withdrawn', 'ended')) = ("commerce_supplier_links"."ended_at" is not null) and ("commerce_supplier_links"."ended_at" is null) = ("commerce_supplier_links"."ended_side" is null) and ("commerce_supplier_links"."ended_side" is null or "commerce_supplier_links"."ended_side" in ('buyer', 'supplier')) and "commerce_supplier_links"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_rate_agreements" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"supplier_link_id" text NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"version_in_force" integer,
	"latest_version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"ended_by" text,
	"ended_at" timestamp with time zone,
	"ended_side" text,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_rate_agreements_ck" CHECK ("commerce_rate_agreements"."status" in ('proposed', 'active', 'ended') and ("commerce_rate_agreements"."status" <> 'active' or "commerce_rate_agreements"."version_in_force" is not null) and ("commerce_rate_agreements"."status" <> 'proposed' or "commerce_rate_agreements"."version_in_force" is null) and ("commerce_rate_agreements"."version_in_force" is null or "commerce_rate_agreements"."version_in_force" between 1 and "commerce_rate_agreements"."latest_version") and "commerce_rate_agreements"."latest_version" >= 1 and char_length("commerce_rate_agreements"."name") between 1 and 80 and "commerce_rate_agreements"."seller_org_id" <> "commerce_rate_agreements"."buyer_org_id" and ("commerce_rate_agreements"."status" = 'ended') = ("commerce_rate_agreements"."ended_at" is not null) and ("commerce_rate_agreements"."ended_at" is null) = ("commerce_rate_agreements"."ended_side" is null) and ("commerce_rate_agreements"."ended_side" is null or "commerce_rate_agreements"."ended_side" in ('buyer', 'supplier')) and "commerce_rate_agreements"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_rate_agreement_versions" (
	"agreement_id" text NOT NULL,
	"version" integer NOT NULL,
	"status" text NOT NULL,
	"terms" jsonb NOT NULL,
	"proposed_by" text NOT NULL,
	"proposed_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	CONSTRAINT "commerce_rate_agreement_versions_agreement_id_version_pk" PRIMARY KEY("agreement_id","version"),
	CONSTRAINT "commerce_rate_agreement_versions_ck" CHECK ("commerce_rate_agreement_versions"."status" in ('proposed', 'confirmed', 'rejected', 'withdrawn', 'superseded') and "commerce_rate_agreement_versions"."version" >= 1 and jsonb_typeof("commerce_rate_agreement_versions"."terms") = 'object' and octet_length("commerce_rate_agreement_versions"."terms"::text) <= 131072 and ("commerce_rate_agreement_versions"."decided_by" is null) = ("commerce_rate_agreement_versions"."decided_at" is null) and ("commerce_rate_agreement_versions"."status" not in ('confirmed', 'rejected', 'superseded') or "commerce_rate_agreement_versions"."decided_by" is not null) and ("commerce_rate_agreement_versions"."decision_note" is null or char_length("commerce_rate_agreement_versions"."decision_note") between 1 and 500))
);
--> statement-breakpoint
CREATE TABLE "commerce_call_offs" (
	"id" text PRIMARY KEY NOT NULL,
	"agreement_id" text NOT NULL,
	"agreement_version" integer NOT NULL,
	"buyer_org_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"procurement_context_id" text NOT NULL,
	"status" text NOT NULL,
	"lines" jsonb NOT NULL,
	"amount_paise" bigint NOT NULL,
	"wanted_by" date,
	"note" text,
	"checkout_id" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"placed_by" text,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_call_offs_ck" CHECK ("commerce_call_offs"."status" in ('draft', 'placing', 'placed', 'cancelled') and ("commerce_call_offs"."status" in ('placing', 'placed')) = ("commerce_call_offs"."checkout_id" is not null) and jsonb_typeof("commerce_call_offs"."lines") = 'array' and jsonb_array_length("commerce_call_offs"."lines") between 1 and 200 and "commerce_call_offs"."amount_paise" > 0 and "commerce_call_offs"."agreement_version" >= 1 and ("commerce_call_offs"."note" is null or char_length("commerce_call_offs"."note") between 1 and 500) and "commerce_call_offs"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "call_off_id" text;--> statement-breakpoint
ALTER TABLE "commerce_rfqs" ADD COLUMN "private_seller_org_id" text;--> statement-breakpoint
ALTER TABLE "commerce_rfqs" ADD CONSTRAINT "commerce_rfqs_private_ck" CHECK ("commerce_rfqs"."private_seller_org_id" is null or "commerce_rfqs"."buyer_org_id" is not null);--> statement-breakpoint
ALTER TABLE "commerce_purchase_approvals" DROP CONSTRAINT "commerce_purchase_approvals_ck";--> statement-breakpoint
ALTER TABLE "commerce_purchase_approvals" ADD CONSTRAINT "commerce_purchase_approvals_ck" CHECK ("commerce_purchase_approvals"."status" in ('pending', 'approved', 'rejected', 'withdrawn', 'stale', 'expired', 'used') and "commerce_purchase_approvals"."subject_kind" in ('saved_purchase', 'rfq', 'call_off') and ("commerce_purchase_approvals"."subject_kind" = 'saved_purchase') = ("commerce_purchase_approvals"."subject_revision" is not null) and ("commerce_purchase_approvals"."subject_revision" is null or "commerce_purchase_approvals"."subject_revision" >= 1) and "commerce_purchase_approvals"."stamp" ~ '^[0-9a-f]{64}$' and jsonb_typeof("commerce_purchase_approvals"."snapshot") = 'object' and "commerce_purchase_approvals"."amount_paise" >= 0 and "commerce_purchase_approvals"."version" >= 1 and "commerce_purchase_approvals"."expires_at" > "commerce_purchase_approvals"."requested_at" and ("commerce_purchase_approvals"."note" is null or char_length("commerce_purchase_approvals"."note") between 1 and 300) and ("commerce_purchase_approvals"."decision_note" is null or char_length("commerce_purchase_approvals"."decision_note") between 1 and 300) and (("commerce_purchase_approvals"."decided_by" is null) = ("commerce_purchase_approvals"."decided_at" is null)) and (("commerce_purchase_approvals"."decided_by" is null) = ("commerce_purchase_approvals"."decided_as" is null)) and ("commerce_purchase_approvals"."decided_as" is null or "commerce_purchase_approvals"."decided_as" in ('owner', 'delegate')) and ("commerce_purchase_approvals"."status" not in ('approved', 'rejected', 'used') or "commerce_purchase_approvals"."decided_by" is not null) and ("commerce_purchase_approvals"."status" <> 'pending' or "commerce_purchase_approvals"."decided_by" is null) and (("commerce_purchase_approvals"."status" = 'used') = ("commerce_purchase_approvals"."used_checkout_id" is not null)) and (("commerce_purchase_approvals"."used_checkout_id" is null) = ("commerce_purchase_approvals"."used_at" is null)));--> statement-breakpoint
ALTER TABLE "commerce_rate_agreements" ADD CONSTRAINT "commerce_rate_agreements_supplier_link_id_commerce_supplier_links_id_fk" FOREIGN KEY ("supplier_link_id") REFERENCES "commerce_supplier_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_rate_agreement_versions" ADD CONSTRAINT "commerce_rate_agreement_versions_agreement_id_commerce_rate_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "commerce_rate_agreements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_call_offs" ADD CONSTRAINT "commerce_call_offs_agreement_id_commerce_rate_agreements_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "commerce_rate_agreements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_call_offs" ADD CONSTRAINT "commerce_call_offs_context_fk" FOREIGN KEY ("procurement_context_id") REFERENCES "commerce_procurement_contexts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_supplier_links_code_uq" ON "commerce_supplier_links" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_supplier_links_active_uq" ON "commerce_supplier_links" USING btree ("buyer_org_id","seller_org_id") WHERE "commerce_supplier_links"."status" = 'active';--> statement-breakpoint
CREATE INDEX "commerce_supplier_links_buyer_idx" ON "commerce_supplier_links" USING btree ("buyer_org_id","status");--> statement-breakpoint
CREATE INDEX "commerce_supplier_links_seller_idx" ON "commerce_supplier_links" USING btree ("seller_org_id","status") WHERE "commerce_supplier_links"."seller_org_id" is not null;--> statement-breakpoint
CREATE INDEX "commerce_rate_agreements_buyer_idx" ON "commerce_rate_agreements" USING btree ("buyer_org_id","status");--> statement-breakpoint
CREATE INDEX "commerce_rate_agreements_seller_idx" ON "commerce_rate_agreements" USING btree ("seller_org_id","status");--> statement-breakpoint
CREATE INDEX "commerce_rate_agreements_link_idx" ON "commerce_rate_agreements" USING btree ("supplier_link_id");--> statement-breakpoint
CREATE INDEX "commerce_call_offs_agreement_idx" ON "commerce_call_offs" USING btree ("agreement_id","status");--> statement-breakpoint
CREATE INDEX "commerce_call_offs_buyer_idx" ON "commerce_call_offs" USING btree ("buyer_org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_call_offs_checkout_uq" ON "commerce_call_offs" USING btree ("checkout_id") WHERE "commerce_call_offs"."checkout_id" is not null;--> statement-breakpoint
CREATE INDEX "commerce_rfqs_private_idx" ON "commerce_rfqs" USING btree ("private_seller_org_id","status") WHERE "commerce_rfqs"."private_seller_org_id" is not null;--> statement-breakpoint
-- A3: a version's terms are kept as written; only its status and the supplier's decision move,
-- and no version is deleted (0177's pattern).
CREATE FUNCTION commerce_rate_agreement_version_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.agreement_id IS DISTINCT FROM OLD.agreement_id
     OR NEW.version IS DISTINCT FROM OLD.version OR NEW.terms IS DISTINCT FROM OLD.terms
     OR NEW.proposed_by IS DISTINCT FROM OLD.proposed_by
     OR NEW.proposed_at IS DISTINCT FROM OLD.proposed_at THEN
    RAISE EXCEPTION 'a rate agreement''s version is kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_rate_agreement_versions_kept BEFORE UPDATE OR DELETE ON commerce_rate_agreement_versions
  FOR EACH ROW EXECUTE FUNCTION commerce_rate_agreement_version_kept();
