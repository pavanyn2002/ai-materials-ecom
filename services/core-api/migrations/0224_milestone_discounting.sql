-- Milestone invoice discounting (docs/design/milestone-discounting.md §2; TP-09): a request offers
-- a seller order's invoice or (new) a contractor's completed, funded milestone; exactly one subject
-- is set, one open request per milestone; a consent's purpose and subject go together.
ALTER TABLE "financing_consents" DROP CONSTRAINT "financing_consents_ck";--> statement-breakpoint
ALTER TABLE "financing_invoice_requests" ALTER COLUMN "order_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "financing_invoice_requests" ADD COLUMN "subject_kind" text DEFAULT 'order' NOT NULL;--> statement-breakpoint
ALTER TABLE "financing_invoice_requests" ADD COLUMN "milestone_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "financing_invoice_requests_open_milestone_uq" ON "financing_invoice_requests" USING btree ("milestone_id") WHERE "financing_invoice_requests"."status" in ('submitted', 'approved', 'accepted', 'disbursed');--> statement-breakpoint
ALTER TABLE "financing_consents" ADD CONSTRAINT "financing_consents_ck" CHECK ((("financing_consents"."purpose" = 'invoice_discounting' and "financing_consents"."subject_kind" = 'order')
          or ("financing_consents"."purpose" = 'milestone_discounting' and "financing_consents"."subject_kind" = 'milestone'))
        and "financing_consents"."expires_at" > "financing_consents"."given_at" and cardinality("financing_consents"."fields") between 1 and 10
        and ("financing_consents"."revoked_at" is null) = ("financing_consents"."revoked_by" is null)
        and ("financing_consents"."revoked_at" is null or "financing_consents"."revoked_at" >= "financing_consents"."given_at") and "financing_consents"."version" >= 1);--> statement-breakpoint
ALTER TABLE "financing_invoice_requests" ADD CONSTRAINT "financing_invoice_requests_subject_ck" CHECK (("financing_invoice_requests"."subject_kind" = 'order' and "financing_invoice_requests"."order_id" is not null and "financing_invoice_requests"."milestone_id" is null)
        or ("financing_invoice_requests"."subject_kind" = 'milestone' and "financing_invoice_requests"."milestone_id" is not null and "financing_invoice_requests"."order_id" is null));