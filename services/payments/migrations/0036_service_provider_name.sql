-- The service provider's name on a s.9(5) invoice (docs/design/consumer-protection-2026.md CP4;
-- plan TC-01). Hand-written, as drizzle-kit would write it.
--
-- invoices.provider_name: on a `service_9_5` invoice {Brand} issues as the deemed supplier for an
-- unregistered vendor's service, that vendor's legal name, from the release's breakdown, printed
-- "Service provided by" at the size of {Brand}'s own name. Null on every other invoice, and on a
-- s.9(5) invoice released from a breakdown that did not carry it (before TC-01). Invoices stay
-- immutable (invoices_guard): the column is set once, at issue.
ALTER TABLE "invoices" ADD COLUMN "provider_name" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_provider_name_ck" CHECK (provider_name IS NULL OR (kind = 'service_9_5' AND char_length(provider_name) BETWEEN 1 AND 200));
