-- FG-04 (bis-rera-listings.md): a seller proposal's BIS number under a Quality Control Order, and
-- a property-sale offering's RERA project registration or exemption. Written by drizzle-kit,
-- chained on 0225's snapshot.
ALTER TABLE "catalogue_proposals" ADD COLUMN "bis_number" text;--> statement-breakpoint
ALTER TABLE "catalogue_proposals" ADD COLUMN "bis_valid_until" date;--> statement-breakpoint
ALTER TABLE "enquiry_offerings" ADD COLUMN "rera_project_number" text;--> statement-breakpoint
ALTER TABLE "enquiry_offerings" ADD COLUMN "rera_exemption" text;--> statement-breakpoint
ALTER TABLE "enquiry_offerings" ADD CONSTRAINT "enquiry_offerings_rera_ck" CHECK (("enquiry_offerings"."rera_project_number" is null or char_length("enquiry_offerings"."rera_project_number") between 5 and 80)
        and ("enquiry_offerings"."rera_exemption" is null or "enquiry_offerings"."rera_exemption" in ('resale', 'small_project'))
        and ("enquiry_offerings"."rera_project_number" is null or "enquiry_offerings"."rera_exemption" is null));