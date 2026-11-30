CREATE TABLE "whatsapp_flows" (
	"id" text PRIMARY KEY NOT NULL,
	"conversation_id" text NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"step" text NOT NULL,
	"answers" jsonb NOT NULL,
	"secrets_enc" text,
	"draft_ref" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_error" text,
	"last_input_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatsapp_flows" ADD CONSTRAINT "whatsapp_flows_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_flows_open_uq" ON "whatsapp_flows" USING btree ("conversation_id") WHERE "whatsapp_flows"."status" in ('active', 'handing_over');--> statement-breakpoint
CREATE INDEX "whatsapp_flows_due_idx" ON "whatsapp_flows" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "whatsapp_flows_idle_idx" ON "whatsapp_flows" USING btree ("status","last_input_at");--> statement-breakpoint
-- The WhatsApp flows write their own messages in the thread (docs/design/whatsapp-onboarding.md §2.1).
ALTER TABLE conversation_messages DROP CONSTRAINT conversation_messages_author_ck;--> statement-breakpoint
-- NOT VALID, then validated: the check of existing rows takes no lock that stops writes.
ALTER TABLE conversation_messages ADD CONSTRAINT conversation_messages_author_ck CHECK (
  author_kind IN ('contact', 'customer', 'vendor', 'staff', 'bot')
) NOT VALID;--> statement-breakpoint
ALTER TABLE conversation_messages VALIDATE CONSTRAINT conversation_messages_author_ck;
