ALTER TABLE "push_subscriptions" ADD COLUMN "app" text DEFAULT 'web' NOT NULL;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD COLUMN "label" text;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD COLUMN "session_id" text;--> statement-breakpoint
CREATE INDEX "push_subscriptions_session_idx" ON "push_subscriptions" USING btree ("session_id");--> statement-breakpoint
-- Each browser belongs to one installable app (docs/design/pwa.md A1).
ALTER TABLE push_subscriptions ADD CONSTRAINT push_subscriptions_app_ck CHECK (
  app IN ('web', 'pro', 'seller')
);
