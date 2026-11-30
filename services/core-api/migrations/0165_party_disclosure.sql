-- What a vendor or seller discloses to customers (docs/design/consumer-protection-2026.md CP1, CP3,
-- §3; plan TC-01). Written by hand, as drizzle-kit would write it; its snapshot follows
-- 0164's.
--
-- network_parties.care_phone, care_email: the party's own customer-care contact, shown beside
-- {Brand}'s support desk wherever the customer sees who supplies (CP1). udyam_number: its Udyam
-- (MSME) registration number, shown before purchase when it has no GSTIN (CP3). Each nullable;
-- existing parties gave none. registered_address now holds an unregistered vendor's working
-- address too (CP2); its column is unchanged. The settings network.disclosure.* take their registry
-- defaults, so no row is seeded.
ALTER TABLE "network_parties" ADD COLUMN "care_phone" text;--> statement-breakpoint
ALTER TABLE "network_parties" ADD COLUMN "care_email" text;--> statement-breakpoint
ALTER TABLE "network_parties" ADD COLUMN "udyam_number" text;--> statement-breakpoint
ALTER TABLE "network_parties" ADD CONSTRAINT "network_parties_care_phone_ck" CHECK ("network_parties"."care_phone" is null or "network_parties"."care_phone" ~ '^\+?[0-9 -]{8,20}$');--> statement-breakpoint
ALTER TABLE "network_parties" ADD CONSTRAINT "network_parties_care_email_ck" CHECK ("network_parties"."care_email" is null or (char_length("network_parties"."care_email") <= 200 and "network_parties"."care_email" ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'));--> statement-breakpoint
ALTER TABLE "network_parties" ADD CONSTRAINT "network_parties_udyam_number_ck" CHECK ("network_parties"."udyam_number" is null or "network_parties"."udyam_number" ~ '^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$');
