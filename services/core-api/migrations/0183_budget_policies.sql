-- A business's budget policy (docs/design/purchasing.md §10.8; plan TD-14, the owner's
-- answers to Q20 to Q25, 2026-11-13). Written by hand, as drizzle-kit would write it; its
-- snapshot follows 0182's.
--
-- commerce_budget_policies: one row a version, written once, the highest in force: what its
-- budgets count, whether waiting requests hold budget, what an overspend covers, who sets budgets,
-- refuse or warn over a budget, and whether receivers decide overspends. A business with no row
-- has the platform's settings commerce.budgets.* (code defaults, budget-settings.ts).
-- commerce_budget_commitments.tax_paise: GST and levies on a line's goods (0 for lines written
-- before; there is no live business purchase for a site yet, so nothing is backfilled).
-- commerce_budget_overspends.approval_id: the one request for approval an overspend covers; null
-- covers the budget's version, as every overspend did before.
CREATE TABLE "commerce_budget_policies" (
	"buyer_org_id" text NOT NULL,
	"version" integer NOT NULL,
	"body" jsonb NOT NULL,
	"saved_by" text NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_budget_policies_buyer_org_id_version_pk" PRIMARY KEY("buyer_org_id","version"),
	CONSTRAINT "commerce_budget_policies_ck" CHECK ("commerce_budget_policies"."version" >= 1 and jsonb_typeof("commerce_budget_policies"."body") = 'object' and octet_length("commerce_budget_policies"."body"::text) <= 4096)
);
--> statement-breakpoint
ALTER TABLE "commerce_budget_commitments" ADD COLUMN "tax_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_budget_overspends" ADD COLUMN "approval_id" text;--> statement-breakpoint
ALTER TABLE "commerce_budget_overspends" ADD CONSTRAINT "commerce_budget_overspends_approval_id_commerce_purchase_approvals_id_fk" FOREIGN KEY ("approval_id") REFERENCES "commerce_purchase_approvals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_budget_overspends_approval_idx" ON "commerce_budget_overspends" USING btree ("approval_id");--> statement-breakpoint
ALTER TABLE "commerce_budget_commitments" ADD CONSTRAINT "commerce_budget_commitments_tax_ck" CHECK ("commerce_budget_commitments"."tax_paise" >= 0);
