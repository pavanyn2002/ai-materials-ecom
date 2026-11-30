ALTER TABLE "conversations" ALTER COLUMN "phone_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "phone_enc" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD COLUMN "author_ref" text;--> statement-breakpoint
-- Existing messages: inbound ones came from the phone contact, outbound ones from staff.
ALTER TABLE "conversation_messages" ADD COLUMN "author_kind" text;--> statement-breakpoint
UPDATE "conversation_messages" SET "author_kind" = CASE WHEN "direction" = 'in' THEN 'contact' ELSE 'staff' END, "author_ref" = "sent_by";--> statement-breakpoint
ALTER TABLE "conversation_messages" ALTER COLUMN "author_kind" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD COLUMN "client_id" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "context_ref" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "participants" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_messages_client_uq" ON "conversation_messages" USING btree ("conversation_id","client_id") WHERE "conversation_messages"."client_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_context_uq" ON "conversations" USING btree ("context_ref") WHERE "conversations"."context_ref" is not null;--> statement-breakpoint
-- A phone thread has its number; an in-app thread has its context and participants instead
-- (docs/design/project-home.md H5).
ALTER TABLE conversations ADD CONSTRAINT conversations_kind_ck CHECK (
  (channel IN ('sms', 'whatsapp') AND phone_hash IS NOT NULL AND phone_enc IS NOT NULL AND context_ref IS NULL)
  OR (channel = 'in_app' AND phone_hash IS NULL AND phone_enc IS NULL AND context_ref IS NOT NULL AND participants IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE conversation_messages ADD CONSTRAINT conversation_messages_author_ck CHECK (
  author_kind IN ('contact', 'customer', 'vendor', 'staff')
);
