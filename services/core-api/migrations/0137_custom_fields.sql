-- Custom fields (docs/design/adaptability.md §6.1, D-ADAPT-9, CD-1; R3-24): a `custom` jsonb column
-- on each table that takes them (projects, quick jobs, CRM leads, support tickets, network parties,
-- materials orders; R3-22 adds enquiries and offerings in their own migration), keyed by field
-- name, with a GIN index for containment filters and a CHECK that it is an object of at most
-- 128 KB of text (the service's limit is 64 KB of JSON; this is the safety ceiling, D-ADAPT-13).
-- Each filterable field's expression index (`cfx_<table>_<field>_<t|n>`) is built and dropped
-- by core-api's activation job, not here, so a definition never needs a migration. Money and tax
-- tables never get the column (A4). Adding a column with a constant default rewrites nothing.
ALTER TABLE "projects" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_leads" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "network_parties" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "custom" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "projects_custom_gin" ON "projects" USING gin ("custom");--> statement-breakpoint
CREATE INDEX "quick_jobs_custom_gin" ON "quick_jobs" USING gin ("custom");--> statement-breakpoint
CREATE INDEX "crm_leads_custom_gin" ON "crm_leads" USING gin ("custom");--> statement-breakpoint
CREATE INDEX "support_tickets_custom_gin" ON "support_tickets" USING gin ("custom");--> statement-breakpoint
CREATE INDEX "network_parties_custom_gin" ON "network_parties" USING gin ("custom");--> statement-breakpoint
CREATE INDEX "materials_orders_custom_gin" ON "materials_orders" USING gin ("custom");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_custom_ck" CHECK (jsonb_typeof("projects"."custom") = 'object' and octet_length("projects"."custom"::text) <= 131072);--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD CONSTRAINT "quick_jobs_custom_ck" CHECK (jsonb_typeof("quick_jobs"."custom") = 'object' and octet_length("quick_jobs"."custom"::text) <= 131072);--> statement-breakpoint
ALTER TABLE "crm_leads" ADD CONSTRAINT "crm_leads_custom_ck" CHECK (jsonb_typeof("crm_leads"."custom") = 'object' and octet_length("crm_leads"."custom"::text) <= 131072);--> statement-breakpoint
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_custom_ck" CHECK (jsonb_typeof("support_tickets"."custom") = 'object' and octet_length("support_tickets"."custom"::text) <= 131072);--> statement-breakpoint
ALTER TABLE "network_parties" ADD CONSTRAINT "network_parties_custom_ck" CHECK (jsonb_typeof("network_parties"."custom") = 'object' and octet_length("network_parties"."custom"::text) <= 131072);--> statement-breakpoint
ALTER TABLE "materials_orders" ADD CONSTRAINT "materials_orders_custom_ck" CHECK (jsonb_typeof("materials_orders"."custom") = 'object' and octet_length("materials_orders"."custom"::text) <= 131072);
