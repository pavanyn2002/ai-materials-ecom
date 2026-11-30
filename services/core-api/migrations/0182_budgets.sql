-- Budgets (docs/design/purchasing.md §10, B1 to B6; plan TD-14). Written by hand, as
-- drizzle-kit would write it; its snapshot follows 0181's (rechained in batch 10).
--
-- commerce_budgets: a business's budget for one of its sites (a procurement context), the whole
-- site or one catalogue category under it; the version in force and its amount. One open budget
-- for a site's category, one for the whole site.
-- commerce_budget_versions: each version's amount, who saved it and why, written once.
-- commerce_budget_commitments: every line a purchase for a site commits, written once when an
-- approval is asked for it or its seller order is placed; its state is read from that source, so
-- a cancellation or an approval running out frees it without a write.
-- commerce_budget_overspends: requests to spend over a budget's version, decided under the
-- business's approval policy (0176).
--
-- Purchases placed before this migration are not counted (no backfill: there is no live
-- business purchase for a site yet). Settings commerce.budgets.* are code defaults
-- (budget-settings.ts); no new permission, no config row, no change to an existing table.
CREATE TABLE "commerce_budget_commitments" (
	"source_kind" text NOT NULL,
	"source_id" text NOT NULL,
	"line_no" integer NOT NULL,
	"buyer_org_id" text NOT NULL,
	"procurement_context_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"category_path" text[] NOT NULL,
	"quantity" integer NOT NULL,
	"amount_paise" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_budget_commitments_source_kind_source_id_line_no_pk" PRIMARY KEY("source_kind","source_id","line_no"),
	CONSTRAINT "commerce_budget_commitments_ck" CHECK ("commerce_budget_commitments"."source_kind" in ('approval', 'order') and "commerce_budget_commitments"."line_no" >= 1 and "commerce_budget_commitments"."quantity" >= 1 and "commerce_budget_commitments"."amount_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "commerce_budget_overspends" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"budget_id" text NOT NULL,
	"budget_version" integer NOT NULL,
	"amount_paise" bigint NOT NULL,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decided_as" text,
	"decision_note" text,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_budget_overspends_ck" CHECK ("commerce_budget_overspends"."status" in ('pending', 'approved', 'rejected', 'withdrawn', 'stale') and "commerce_budget_overspends"."amount_paise" > 0 and "commerce_budget_overspends"."budget_version" >= 1 and "commerce_budget_overspends"."version" >= 1 and char_length("commerce_budget_overspends"."reason") between 3 and 300 and ("commerce_budget_overspends"."decision_note" is null or char_length("commerce_budget_overspends"."decision_note") between 1 and 300) and (("commerce_budget_overspends"."decided_by" is null) = ("commerce_budget_overspends"."decided_at" is null)) and (("commerce_budget_overspends"."decided_by" is null) = ("commerce_budget_overspends"."decided_as" is null)) and ("commerce_budget_overspends"."decided_as" is null or "commerce_budget_overspends"."decided_as" in ('owner', 'delegate')) and (("commerce_budget_overspends"."status" in ('approved', 'rejected')) = ("commerce_budget_overspends"."decided_by" is not null)))
);
--> statement-breakpoint
CREATE TABLE "commerce_budget_versions" (
	"budget_id" text NOT NULL,
	"version" integer NOT NULL,
	"amount_paise" bigint NOT NULL,
	"note" text,
	"saved_by" text NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_budget_versions_budget_id_version_pk" PRIMARY KEY("budget_id","version"),
	CONSTRAINT "commerce_budget_versions_ck" CHECK ("commerce_budget_versions"."version" >= 1 and "commerce_budget_versions"."amount_paise" >= 0 and ("commerce_budget_versions"."note" is null or char_length("commerce_budget_versions"."note") between 1 and 300))
);
--> statement-breakpoint
CREATE TABLE "commerce_budgets" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"procurement_context_id" text NOT NULL,
	"category_id" text,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"amount_paise" bigint NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_budgets_ck" CHECK ("commerce_budgets"."status" in ('open', 'closed') and "commerce_budgets"."version" >= 1 and "commerce_budgets"."amount_paise" >= 0 and ("commerce_budgets"."status" = 'closed') = ("commerce_budgets"."closed_at" is not null) and (("commerce_budgets"."closed_by" is null) = ("commerce_budgets"."closed_at" is null)))
);
--> statement-breakpoint
ALTER TABLE "commerce_budget_overspends" ADD CONSTRAINT "commerce_budget_overspends_budget_id_commerce_budgets_id_fk" FOREIGN KEY ("budget_id") REFERENCES "commerce_budgets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_budget_versions" ADD CONSTRAINT "commerce_budget_versions_budget_id_commerce_budgets_id_fk" FOREIGN KEY ("budget_id") REFERENCES "commerce_budgets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_budgets" ADD CONSTRAINT "commerce_budgets_context_fk" FOREIGN KEY ("procurement_context_id") REFERENCES "commerce_procurement_contexts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_budget_commitments_site_idx" ON "commerce_budget_commitments" USING btree ("buyer_org_id","procurement_context_id");--> statement-breakpoint
CREATE INDEX "commerce_budget_overspends_budget_idx" ON "commerce_budget_overspends" USING btree ("budget_id","status");--> statement-breakpoint
CREATE INDEX "commerce_budget_overspends_org_idx" ON "commerce_budget_overspends" USING btree ("buyer_org_id","status","requested_at");--> statement-breakpoint
CREATE INDEX "commerce_budgets_org_idx" ON "commerce_budgets" USING btree ("buyer_org_id","procurement_context_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_budgets_category_uq" ON "commerce_budgets" USING btree ("procurement_context_id","category_id") WHERE "commerce_budgets"."status" = 'open' and "commerce_budgets"."category_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_budgets_site_uq" ON "commerce_budgets" USING btree ("procurement_context_id") WHERE "commerce_budgets"."status" = 'open' and "commerce_budgets"."category_id" is null;
