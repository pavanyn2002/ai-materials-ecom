DROP INDEX "organisations_legacy_subject_uq";--> statement-breakpoint
DROP INDEX "users_legacy_subject_uq";--> statement-breakpoint
ALTER TABLE "organisations" DROP COLUMN "legacy_subject";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "legacy_subject";