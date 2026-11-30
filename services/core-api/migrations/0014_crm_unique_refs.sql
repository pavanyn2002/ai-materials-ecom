DROP INDEX "crm_activities_ref_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "crm_activities_ref_uq" ON "crm_activities" USING btree ("ref");