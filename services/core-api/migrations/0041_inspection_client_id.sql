ALTER TABLE "project_inspections" ADD COLUMN "client_id" text;--> statement-breakpoint
ALTER TABLE "project_inspections" ADD COLUMN "request_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "project_inspections_client_uq" ON "project_inspections" USING btree ("project_id","client_id");