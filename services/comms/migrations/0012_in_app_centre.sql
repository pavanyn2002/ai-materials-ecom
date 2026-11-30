-- The in-app notification centre (docs/design/communications.md §7.1, TP-17): the app each
-- notification's link opens, so each app's inbox lists its own, and the unread lookup each app's
-- frame makes on every page. Rows from before this migration keep no app and show in every inbox.
ALTER TABLE "notifications" ADD COLUMN "app" text;--> statement-breakpoint
CREATE INDEX "notifications_user_unread_idx" ON "notifications" USING btree ("recipient_user_id") WHERE "notifications"."read_at" is null;
