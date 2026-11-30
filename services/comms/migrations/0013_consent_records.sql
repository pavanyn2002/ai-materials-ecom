-- Consent on SMS and WhatsApp (docs/design/messaging-consent.md MC1-MC5; plan TC-05).
-- Written by hand, as drizzle-kit would write it; its snapshot follows 0012's.
--
-- consent_records: the proof of each opt-in and opt-out on SMS and WhatsApp, per category: a
-- person's own choice on the preferences page (with the request and the notice's version),
-- Identity's marketing consent (its event; Identity keeps the notice), or a STOP or START a number
-- sent (its message; by the number's keyed hash, for both phone channels). The latest row decides.
-- Never changed: a trigger refuses any update. A person's own rows are deleted with their
-- preferences on erasure; a number's keyword rows are the number's and stay. Nothing is seeded:
-- no opt-in from before has its proof, so marketing on SMS and WhatsApp waits for a new one.
CREATE TABLE "consent_records" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"phone_hash" text,
	"channel" text NOT NULL,
	"category" text NOT NULL,
	"action" text NOT NULL,
	"source" text NOT NULL,
	"notice_version" text,
	"evidence" jsonb NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "consent_records_ck" CHECK (("consent_records"."user_id" is not null or "consent_records"."phone_hash" is not null) and "consent_records"."channel" in ('sms', 'whatsapp') and "consent_records"."action" in ('opt_in', 'opt_out') and "consent_records"."source" in ('preferences', 'identity_consent', 'keyword'))
);
--> statement-breakpoint
CREATE INDEX "consent_records_user_idx" ON "consent_records" USING btree ("user_id","channel","category","occurred_at");--> statement-breakpoint
CREATE INDEX "consent_records_phone_idx" ON "consent_records" USING btree ("phone_hash","channel","category","occurred_at");--> statement-breakpoint
CREATE FUNCTION consent_record_unchanged() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a consent record is never changed' USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER consent_records_unchanged BEFORE UPDATE ON consent_records
  FOR EACH ROW EXECUTE FUNCTION consent_record_unchanged();
