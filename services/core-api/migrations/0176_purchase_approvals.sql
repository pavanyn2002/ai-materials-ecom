-- Purchase approvals (docs/design/purchasing.md §8, P10 to P13; plan TD-05). Written by
-- hand, as drizzle-kit would write it; its snapshot follows 0175's.
--
-- commerce_purchase_policies: a business's approval policy, one row a version, written once (the
-- highest version is in force): whether it asks for approval, from what amount, who approves
-- besides its owners and up to how much, self-approval, the price tolerance.
-- commerce_purchase_approvals: a request to approve a purchase before it is placed: its subject
-- (a saved purchase at one revision, or an RFQ's chosen bids), what exactly was asked for (the
-- placement and its digest), who asked and decided, and the one checkout it let through. One
-- request in play at a time for a subject. It holds no stock and no price.
--
-- A business with no row in commerce_purchase_policies buys exactly as before. Settings
-- commerce.approvals.* are code defaults (settings.ts); the permission org:purchases:approve is
-- Identity's code (roles.ts). No config row, no change to an existing table.
CREATE TABLE "commerce_purchase_approvals" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"subject_revision" integer,
	"stamp" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"amount_paise" bigint NOT NULL,
	"procurement_context_id" text,
	"policy_version" integer NOT NULL,
	"status" text NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"note" text,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decided_as" text,
	"decision_note" text,
	"used_checkout_id" text,
	"used_at" timestamp with time zone,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_purchase_approvals_ck" CHECK ("commerce_purchase_approvals"."status" in ('pending', 'approved', 'rejected', 'withdrawn', 'stale', 'expired', 'used') and "commerce_purchase_approvals"."subject_kind" in ('saved_purchase', 'rfq') and ("commerce_purchase_approvals"."subject_kind" = 'saved_purchase') = ("commerce_purchase_approvals"."subject_revision" is not null) and ("commerce_purchase_approvals"."subject_revision" is null or "commerce_purchase_approvals"."subject_revision" >= 1) and "commerce_purchase_approvals"."stamp" ~ '^[0-9a-f]{64}$' and jsonb_typeof("commerce_purchase_approvals"."snapshot") = 'object' and "commerce_purchase_approvals"."amount_paise" >= 0 and "commerce_purchase_approvals"."version" >= 1 and "commerce_purchase_approvals"."expires_at" > "commerce_purchase_approvals"."requested_at" and ("commerce_purchase_approvals"."note" is null or char_length("commerce_purchase_approvals"."note") between 1 and 300) and ("commerce_purchase_approvals"."decision_note" is null or char_length("commerce_purchase_approvals"."decision_note") between 1 and 300) and (("commerce_purchase_approvals"."decided_by" is null) = ("commerce_purchase_approvals"."decided_at" is null)) and (("commerce_purchase_approvals"."decided_by" is null) = ("commerce_purchase_approvals"."decided_as" is null)) and ("commerce_purchase_approvals"."decided_as" is null or "commerce_purchase_approvals"."decided_as" in ('owner', 'delegate')) and ("commerce_purchase_approvals"."status" not in ('approved', 'rejected', 'used') or "commerce_purchase_approvals"."decided_by" is not null) and ("commerce_purchase_approvals"."status" <> 'pending' or "commerce_purchase_approvals"."decided_by" is null) and (("commerce_purchase_approvals"."status" = 'used') = ("commerce_purchase_approvals"."used_checkout_id" is not null)) and (("commerce_purchase_approvals"."used_checkout_id" is null) = ("commerce_purchase_approvals"."used_at" is null)))
);
--> statement-breakpoint
CREATE TABLE "commerce_purchase_policies" (
	"buyer_org_id" text NOT NULL,
	"version" integer NOT NULL,
	"body" jsonb NOT NULL,
	"saved_by" text NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_purchase_policies_buyer_org_id_version_pk" PRIMARY KEY("buyer_org_id","version"),
	CONSTRAINT "commerce_purchase_policies_ck" CHECK ("commerce_purchase_policies"."version" >= 1 and jsonb_typeof("commerce_purchase_policies"."body") = 'object' and octet_length("commerce_purchase_policies"."body"::text) <= 32768)
);
--> statement-breakpoint
ALTER TABLE "commerce_purchase_approvals" ADD CONSTRAINT "commerce_purchase_approvals_policy_fk" FOREIGN KEY ("buyer_org_id","policy_version") REFERENCES "commerce_purchase_policies"("buyer_org_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_purchase_approvals_org_idx" ON "commerce_purchase_approvals" USING btree ("buyer_org_id","status","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_purchase_approvals_live_uq" ON "commerce_purchase_approvals" USING btree ("subject_kind","subject_id") WHERE "commerce_purchase_approvals"."status" in ('pending', 'approved');--> statement-breakpoint
CREATE INDEX "commerce_purchase_approvals_checkout_idx" ON "commerce_purchase_approvals" USING btree ("used_checkout_id") WHERE "commerce_purchase_approvals"."used_checkout_id" is not null;
