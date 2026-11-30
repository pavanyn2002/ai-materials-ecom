ALTER TABLE "organisations" ADD COLUMN "legacy_subject" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "organisations_legacy_subject_uq" ON "organisations" USING btree (("legacy_subject"->>'source'),("legacy_subject"->>'id'));--> statement-breakpoint
CREATE UNIQUE INDEX "users_legacy_subject_uq" ON "users" USING btree (("legacy_subject"->>'source'),("legacy_subject"->>'id'));