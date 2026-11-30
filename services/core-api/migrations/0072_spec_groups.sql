ALTER TABLE "catalogue_categories" ADD COLUMN "spec_keys" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalogue_variants" ADD COLUMN "spec_group" text;--> statement-breakpoint
CREATE INDEX "catalogue_variants_spec_group_idx" ON "catalogue_variants" USING btree ("spec_group");